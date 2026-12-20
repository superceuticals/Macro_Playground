/**
 * Doctor sign-in against the backend's own clinic login, the one SAASPanel uses.
 *
 *   GET  /staff/enc/checkPass?contactNumber=           the number's clinics (no token)
 *   POST /staff/enc/login           { contactNumber, password, ClinicID }
 *        -> { token, user: { role, DoctorID, ClinicID, contactVerified, mfaEnabled, ... }, otpSent }
 *   POST /staff/enc/contactValidate { DoctorID, otp }    (phone not yet verified: otpSent)
 *   POST /mfa/enc/mfaLogin/:DoctorID { code }            (user.mfaEnabled; returns a new token)
 *
 * The backend issues the token before the OTP and MFA checks and leaves enforcing them to
 * the client, as SAASPanel does. So this page runs both steps before it keeps the token,
 * and only a `doctor` account is accepted: a staff login is refused and its token dropped.
 *
 * ClinicID is required in practice: the login filters on it, and the database driver sends
 * a missing one as null, so a login without it matches nobody ("User not found", 404).
 * Like SAASPanel, the page looks the number up first and sends the doctor's clinic: picked
 * automatically when there is one, chosen by the doctor when there are several.
 */
import API, { type DoctorSession } from "./api";
import { decryptIfEncrypted, encryptData } from "./crypto";
import { failure } from "./clinicalMacros.service";

export const STAFF_LOGIN = "/staff/enc/login";
export const STAFF_CHECK_PASS = "/staff/enc/checkPass";
export const STAFF_CONTACT_VALIDATE = "/staff/enc/contactValidate";
export const MFA_LOGIN = "/mfa/enc/mfaLogin";

export type LoginUser = {
  fullName?: string;
  contactNumber?: string | null;
  role?: string;
  DoctorID?: string | null;
  EmployeeID?: string | null;
  ClinicID?: string | null;
  contactVerified?: boolean;
  mfaEnabled?: boolean;
};

type LoginBody = {
  error?: boolean;
  msg?: string;
  message?: string;
  token?: string;
  user?: LoginUser;
  clinic?: { Name?: string; name?: string; clinicName?: string } | null;
  otpSent?: boolean;
};

/** A login the backend accepted but that still needs the OTP and/or MFA step. */
export type PendingLogin = {
  token: string;
  user: LoginUser;
  clinicName: string | null;
  /** The phone verification code was sent; the next step is the OTP. */
  needsOtp: boolean;
  needsMfa: boolean;
};

/** One clinic where this mobile number has a doctor account. */
export type ClinicOption = { ClinicID: string; clinicName: string | null; DoctorID: string | null };

export type LoginStep =
  | { kind: "error"; msg: string }
  | { kind: "pick_clinic"; options: ClinicOption[] }
  | { kind: "otp"; pending: PendingLogin }
  | { kind: "mfa"; pending: PendingLogin }
  | { kind: "done"; session: DoctorSession };

export const ONLY_DOCTORS = "Only doctor accounts can sign in here. This is a staff account.";

export const NO_PASSWORD =
  "No password is set for this doctor account yet. Set one in SAASPanel with “Forgot password”, then sign in here.";

/** "+91 98765-43210" -> "9876543210" (the last 10 digits). */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

type CheckPassBody = {
  error?: boolean;
  msg?: string;
  memberships?: { clinic?: string; clinicName?: string; role?: string; DoctorID?: string | null; password?: boolean }[];
};

/**
 * The clinics where this number has a doctor account with a password. An error step when
 * there is none: unknown number, staff only, or no password set yet.
 */
export async function findDoctorClinics(phone: string): Promise<{ ok: true; options: ClinicOption[] } | { ok: false; msg: string }> {
  let body: CheckPassBody;
  try {
    const res = await API.get<unknown>(STAFF_CHECK_PASS, { params: { contactNumber: phone }, timeout: 20_000 });
    body = await decryptIfEncrypted<CheckPassBody>(res.data);
  } catch (err) {
    const f = await failure(err, "Could not look up this number");
    return { ok: false, msg: f.status === 404 ? "No account is registered with this mobile number." : f.msg };
  }
  if (body?.error) return { ok: false, msg: body.msg || "Could not look up this number" };
  const all = Array.isArray(body.memberships) ? body.memberships : [];
  const doctors = all.filter((m) => m.role === "doctor" && m.clinic && m.clinic !== "Unknown Clinic");
  if (!doctors.length) return { ok: false, msg: all.length ? ONLY_DOCTORS : "No account is registered with this mobile number." };
  const withPassword = doctors.filter((m) => m.password === true);
  if (!withPassword.length) return { ok: false, msg: NO_PASSWORD };
  return {
    ok: true,
    options: withPassword.map((m) => ({
      ClinicID: m.clinic as string,
      clinicName: m.clinicName && m.clinicName !== "Unknown Clinic" ? m.clinicName : null,
      DoctorID: m.DoctorID ?? null,
    })),
  };
}

const toSession = (p: PendingLogin, token = p.token): DoctorSession => ({
  token,
  fullName: p.user.fullName || "",
  contactNumber: p.user.contactNumber ?? null,
  DoctorID: p.user.DoctorID ?? null,
  ClinicID: p.user.ClinicID ?? null,
  clinicName: p.clinicName,
});

/** The step after a successful login or OTP: MFA if the account has it, else done. */
const next = (p: PendingLogin): LoginStep =>
  p.needsMfa ? { kind: "mfa", pending: { ...p, needsOtp: false } } : { kind: "done", session: toSession(p) };

async function post<T>(path: string, body: unknown, token?: string): Promise<{ ok: true; body: T } | { ok: false; msg: string }> {
  try {
    const res = await API.post<unknown>(path, await encryptData(body), {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      timeout: 20_000,
    });
    const decoded = await decryptIfEncrypted<T & { error?: boolean; msg?: string; message?: string }>(res.data);
    if (decoded?.error) return { ok: false, msg: decoded.msg || decoded.message || "Request failed" };
    return { ok: true, body: decoded };
  } catch (err) {
    return { ok: false, msg: (await failure(err, "Could not reach the server")).msg };
  }
}

/**
 * Signs in with a mobile number and password. Without `clinicId` it looks the number up
 * first: one doctor clinic is used as is, several come back as a pick_clinic step.
 */
export async function loginDoctor(input: { phone: string; password: string; clinicId?: string }): Promise<LoginStep> {
  const phone = normalizePhone(input.phone);
  if (!/^\d{10}$/.test(phone)) return { kind: "error", msg: "Enter your 10-digit mobile number." };
  if (!input.password) return { kind: "error", msg: "Enter your password." };

  let clinicId = input.clinicId?.trim();
  if (!clinicId) {
    const found = await findDoctorClinics(phone);
    if (!found.ok) return { kind: "error", msg: found.msg };
    if (found.options.length > 1) return { kind: "pick_clinic", options: found.options };
    clinicId = found.options[0].ClinicID;
  }

  const res = await post<LoginBody>(STAFF_LOGIN, { contactNumber: phone, password: input.password, ClinicID: clinicId });
  if (!res.ok) return { kind: "error", msg: res.msg };

  const { token, user, clinic, otpSent } = res.body;
  if (!token || !user) return { kind: "error", msg: "The server did not return a session." };
  if (user.role !== "doctor") return { kind: "error", msg: ONLY_DOCTORS };
  if (!user.DoctorID) return { kind: "error", msg: "The server did not return a Doctor ID for this account." };

  const pending: PendingLogin = {
    token,
    user,
    clinicName: clinic?.Name || clinic?.name || clinic?.clinicName || null,
    needsOtp: otpSent === true,
    needsMfa: user.mfaEnabled === true,
  };
  return pending.needsOtp ? { kind: "otp", pending } : next(pending);
}

/** The phone verification code sent at login (unverified number). */
export async function verifyLoginOtp(pending: PendingLogin, otp: string): Promise<LoginStep> {
  const code = otp.trim();
  if (!/^\d{4,8}$/.test(code)) return { kind: "error", msg: "Enter the code sent to your phone." };
  const res = await post<{ contactVerified?: boolean }>(STAFF_CONTACT_VALIDATE, { DoctorID: pending.user.DoctorID, otp: code });
  if (!res.ok) return { kind: "error", msg: res.msg };
  return next(pending);
}

/** A code from the authenticator app, or a backup code. The backend answers with a new token. */
export async function verifyLoginMfa(pending: PendingLogin, code: string): Promise<LoginStep> {
  const c = code.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9]{6,8}$/.test(c)) return { kind: "error", msg: "Enter the 6-digit code from your authenticator app, or a backup code." };
  const res = await post<{ token?: string }>(
    `${MFA_LOGIN}/${encodeURIComponent(pending.user.DoctorID || "")}`,
    { code: c },
    pending.token
  );
  if (!res.ok) return { kind: "error", msg: res.msg };
  if (!res.body.token) return { kind: "error", msg: "The server did not return a session after MFA." };
  return { kind: "done", session: toSession(pending, res.body.token) };
}

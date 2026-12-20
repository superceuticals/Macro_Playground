import { beforeEach, describe, expect, it, vi } from "vitest";

import API, { readSession, saveSession, SESSION_KEY } from "./api";
import { decryptData, encryptData, type EncryptedObject } from "./crypto";
import {
  MFA_LOGIN,
  NO_PASSWORD,
  ONLY_DOCTORS,
  STAFF_CHECK_PASS,
  STAFF_CONTACT_VALIDATE,
  STAFF_LOGIN,
  loginDoctor,
  normalizePhone,
  verifyLoginMfa,
  verifyLoginOtp,
  type PendingLogin,
} from "./auth";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  default: { get: vi.fn(), post: vi.fn() },
}));

const post = vi.mocked(API.post);
const get = vi.mocked(API.get);
const encrypted = async (body: unknown) => (await encryptData(body)).encryptedPayload;
const sentBody = async (call = 0) =>
  decryptData((post.mock.calls[call][1] as { encryptedPayload: EncryptedObject }).encryptedPayload);
const axiosError = (status: number, data: unknown) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, statusText: "", data, headers: {}, config: {} },
  });

const doctor = { fullName: "Dr A", contactNumber: "9876543210", role: "doctor", DoctorID: "DOC1", ClinicID: "CL1", mfaEnabled: false };
const loginReply = (over: Record<string, unknown> = {}, user: Record<string, unknown> = {}) =>
  encrypted({ error: false, token: "jwt-1", user: { ...doctor, ...user }, clinic: { Name: "City Clinic" }, otpSent: false, ...over });

/** GET /staff/enc/checkPass's reply: the number's memberships. */
const memberships = async (list: Record<string, unknown>[]) => ({
  status: 200,
  data: await encrypted({ error: false, hasPassword: true, memberships: list }),
});
const docAt = (clinic: string, over: Record<string, unknown> = {}) => ({ clinic, clinicName: `Clinic ${clinic}`, DoctorID: "DOC1", role: "doctor", password: true, ...over });

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  localStorage.clear();
});

describe("normalizePhone", () => {
  it("keeps the last 10 digits", () => {
    expect(normalizePhone("+91 98765-43210")).toBe("9876543210");
  });
});

describe("loginDoctor", () => {
  it("looks up the clinic, then posts the encrypted credentials with its ClinicID", async () => {
    get.mockResolvedValue(await memberships([docAt("CL1")]));
    post.mockResolvedValue({ status: 200, data: await loginReply() });
    const step = await loginDoctor({ phone: "+91 9876543210", password: "pw" });
    expect(get.mock.calls[0][0]).toBe(STAFF_CHECK_PASS);
    expect(get.mock.calls[0][1]).toMatchObject({ params: { contactNumber: "9876543210" } });
    expect(post.mock.calls[0][0]).toBe(STAFF_LOGIN);
    // Without ClinicID the backend matches nobody (it filters on ClinicID: null).
    expect(await sentBody()).toEqual({ contactNumber: "9876543210", password: "pw", ClinicID: "CL1" });
    expect(step).toEqual({
      kind: "done",
      session: { token: "jwt-1", fullName: "Dr A", contactNumber: "9876543210", DoctorID: "DOC1", ClinicID: "CL1", clinicName: "City Clinic" },
    });
  });

  it("asks which clinic when the number has several doctor accounts", async () => {
    get.mockResolvedValue(await memberships([docAt("CL1"), docAt("CL2"), { clinic: "CL3", role: "Nurse", EmployeeID: "E1", password: true }]));
    const step = await loginDoctor({ phone: "9876543210", password: "pw" });
    expect(step).toEqual({
      kind: "pick_clinic",
      options: [
        { ClinicID: "CL1", clinicName: "Clinic CL1", DoctorID: "DOC1" },
        { ClinicID: "CL2", clinicName: "Clinic CL2", DoctorID: "DOC1" },
      ],
    });
    expect(post).not.toHaveBeenCalled();
  });

  it("with a clinic chosen, signs in to it without a second lookup", async () => {
    post.mockResolvedValue({ status: 200, data: await loginReply() });
    await loginDoctor({ phone: "9876543210", password: "pw", clinicId: "CL2" });
    expect(get).not.toHaveBeenCalled();
    expect(await sentBody()).toMatchObject({ ClinicID: "CL2" });
  });

  it("refuses a number with only staff accounts, before sending the password", async () => {
    get.mockResolvedValue(await memberships([{ clinic: "CL1", role: "Receptionist", EmployeeID: "E1", password: true }]));
    expect(await loginDoctor({ phone: "9876543210", password: "pw" })).toEqual({ kind: "error", msg: ONLY_DOCTORS });
    expect(post).not.toHaveBeenCalled();
  });

  it("refuses a staff token even if the login returns one", async () => {
    post.mockResolvedValue({ status: 200, data: await loginReply({}, { role: "staff", DoctorID: null, EmployeeID: "E1" }) });
    expect(await loginDoctor({ phone: "9876543210", password: "pw", clinicId: "CL1" })).toEqual({ kind: "error", msg: ONLY_DOCTORS });
  });

  it("says so when the number is unknown or has no password yet", async () => {
    get.mockRejectedValueOnce(axiosError(404, await encrypted({ error: true, msg: "User not found" })));
    expect(await loginDoctor({ phone: "9876543210", password: "pw" })).toEqual({
      kind: "error",
      msg: "No account is registered with this mobile number.",
    });
    get.mockResolvedValueOnce(await memberships([docAt("CL1", { password: false })]));
    expect(await loginDoctor({ phone: "9876543210", password: "pw" })).toEqual({ kind: "error", msg: NO_PASSWORD });
  });

  it("shows the server's message for a wrong password", async () => {
    get.mockResolvedValue(await memberships([docAt("CL1")]));
    post.mockRejectedValue(axiosError(401, await encrypted({ error: true, msg: "Invalid credentials" })));
    expect(await loginDoctor({ phone: "9876543210", password: "bad" })).toEqual({ kind: "error", msg: "Invalid credentials" });
  });

  it("checks the fields before calling the server", async () => {
    expect(await loginDoctor({ phone: "12345", password: "pw" })).toMatchObject({ kind: "error" });
    expect(await loginDoctor({ phone: "9876543210", password: "" })).toMatchObject({ kind: "error" });
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("asks for the phone OTP, then MFA, when the backend says so", async () => {
    post.mockResolvedValue({ status: 200, data: await loginReply({ otpSent: true }, { mfaEnabled: true }) });
    const step = await loginDoctor({ phone: "9876543210", password: "pw", clinicId: "CL1" });
    expect(step).toMatchObject({ kind: "otp", pending: { needsOtp: true, needsMfa: true } });
  });
});

describe("OTP and MFA", () => {
  const pending: PendingLogin = { token: "jwt-1", user: doctor, clinicName: null, needsOtp: true, needsMfa: false };

  it("validates the phone OTP with the Doctor ID and then signs in", async () => {
    post.mockResolvedValue({ status: 200, data: await encrypted({ error: false, contactVerified: true }) });
    const step = await verifyLoginOtp(pending, "123456");
    expect(post.mock.calls[0][0]).toBe(STAFF_CONTACT_VALIDATE);
    expect(await sentBody()).toEqual({ DoctorID: "DOC1", otp: "123456" });
    expect(step).toMatchObject({ kind: "done", session: { token: "jwt-1" } });
  });

  it("goes on to MFA after the OTP when the account has it", async () => {
    post.mockResolvedValue({ status: 200, data: await encrypted({ error: false }) });
    expect(await verifyLoginOtp({ ...pending, needsMfa: true }, "123456")).toMatchObject({ kind: "mfa" });
  });

  it("keeps the token MFA returns, sent with the pending token", async () => {
    post.mockResolvedValue({ status: 200, data: await encrypted({ error: false, token: "jwt-mfa" }) });
    const step = await verifyLoginMfa({ ...pending, needsMfa: true }, "654 321");
    expect(post.mock.calls[0][0]).toBe(`${MFA_LOGIN}/DOC1`);
    expect(post.mock.calls[0][2]).toMatchObject({ headers: { Authorization: "Bearer jwt-1" } });
    expect(await sentBody()).toEqual({ code: "654321" });
    expect(step).toMatchObject({ kind: "done", session: { token: "jwt-mfa" } });
  });

  it("shows a wrong-code message", async () => {
    post.mockRejectedValue(axiosError(401, await encrypted({ error: true, msg: "Invalid OTP" })));
    expect(await verifyLoginOtp(pending, "000000")).toEqual({ kind: "error", msg: "Invalid OTP" });
  });
});

describe("session", () => {
  const jwt = (exp: number) => `h.${btoa(JSON.stringify({ role: "doctor", exp })).replace(/=+$/, "")}.s`;
  const base = { fullName: "", contactNumber: null, DoctorID: "DOC1", ClinicID: null, clinicName: null };

  it("drops a stored session whose token has expired", () => {
    saveSession({ ...base, token: jwt(Math.floor(Date.now() / 1000) - 60) });
    expect(readSession()).toBeNull();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it("keeps one that has not", () => {
    saveSession({ ...base, token: jwt(Math.floor(Date.now() / 1000) + 3600) });
    expect(readSession()?.DoctorID).toBe("DOC1");
  });
});

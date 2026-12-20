import axios from "axios";

/** Backend host, from .env.local. The macro routes live under /api/v1 on it. */
export const API_BASE = process.env.NEXT_PUBLIC_API_ENDPOINT || "https://qa.sc.superceuticals.in";

const API = axios.create({
  baseURL: API_BASE,
  timeout: 20_000,
  headers: { "Content-Type": "application/json" },
});

export default API;

/**
 * The signed-in doctor, kept in this browser only. The token is the backend's own
 * doctor JWT from POST /staff/enc/login (after any OTP / MFA step it asks for).
 */
export const SESSION_KEY = "macroPlayground.session";
/** Where the page used to keep a pasted token; cleared on sign-in and sign-out. */
const LEGACY_TOKEN_KEY = "macroPlayground.token";
/** Fired when an authenticated call gets a 401, so the page can sign out. */
export const UNAUTHORIZED_EVENT = "macroPlayground:unauthorized";

export type DoctorSession = {
  token: string;
  fullName: string;
  contactNumber: string | null;
  DoctorID: string | null;
  ClinicID: string | null;
  clinicName: string | null;
};

/** The `exp` claim of a JWT, in ms, or null when it has none or is not a JWT. */
export function tokenExpiry(token: string): number | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=")));
    return typeof json.exp === "number" ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** The stored session, or null when there is none or its token has expired. */
export function readSession(): DoctorSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as DoctorSession;
    if (!s || typeof s.token !== "string" || !s.token) return null;
    const exp = tokenExpiry(s.token);
    if (exp !== null && exp <= Date.now()) {
      window.localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

export function saveSession(session: DoctorSession) {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  window.localStorage.removeItem(LEGACY_TOKEN_KEY);
}

export function clearSession() {
  window.localStorage.removeItem(SESSION_KEY);
  window.localStorage.removeItem(LEGACY_TOKEN_KEY);
}

export function notifyUnauthorized() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
}

export const getAuthHeader = (): { Authorization: string } | null => {
  const s = readSession();
  return s ? { Authorization: `Bearer ${s.token}` } : null;
};

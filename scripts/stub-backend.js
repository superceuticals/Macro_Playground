#!/usr/bin/env node
/**
 * Local stand-in for the backend's macro routes, for testing this page before
 * /api/v1/enc/macros/* is deployed to QA.
 *
 * It mounts the REAL controller (controllers/micros/clinicalMacros.js) and the
 * REAL Encrypt middleware from a backend checkout, behind a fake auth that
 * accepts only tokens this stub issued ("patient-token" gets a 403, anything
 * else a 401). No database, no other routes.
 *
 * Fake sign-in, same routes and shapes as the backend (all passwords below):
 *   9000000001 / doctor123   doctor, phone verified           -> signed in
 *   9000000002 / staff123    staff account                    -> the page refuses it
 *   9000000003 / doctor123   doctor, phone not verified       -> OTP 123456
 *   9000000004 / doctor123   doctor with MFA                  -> code 654321
 *   9000000005 / doctor123   doctor at two clinics            -> clinic picker
 * Like the backend, the login matches nobody without a ClinicID (it filters on
 * ClinicID: null), so the page has to look the number up first (checkPass).
 *
 *   BACKEND_DIR=../Backend-service-sessions npm run stub      # listens on :2101
 *   then set NEXT_PUBLIC_API_ENDPOINT=http://localhost:2101 in .env.local
 *
 * The AES key is ENCRYPTION_KEY, or NEXT_PUBLIC_SECRET_KEY from .env.local.
 */
const fs = require("fs");
const path = require("path");

const BACKEND_DIR = path.resolve(process.env.BACKEND_DIR || path.join(__dirname, "../../Backend-service-sessions"));
const PORT = Number(process.env.STUB_PORT || 2101);

if (!process.env.ENCRYPTION_KEY) {
  const envFile = path.join(__dirname, "../.env.local");
  const line = fs.existsSync(envFile)
    ? fs.readFileSync(envFile, "utf8").split("\n").find((l) => /^\s*NEXT_PUBLIC_SECRET_KEY\s*=/.test(l))
    : null;
  const key = line ? line.split("=").slice(1).join("=").trim() : "";
  if (!/^[0-9a-fA-F]{64}$/.test(key)) {
    console.error("Set ENCRYPTION_KEY, or NEXT_PUBLIC_SECRET_KEY in .env.local (64 hex chars).");
    process.exit(1);
  }
  process.env.ENCRYPTION_KEY = key;
}

const need = (rel) => require(path.join(BACKEND_DIR, rel));
const express = need("node_modules/express");
const cors = need("node_modules/cors");
const { Encrypt } = need("middleware/encryption");
const { suggestMacros, getMacro, autocompleteConcepts } = need("controllers/micros/clinicalMacros");

const ACCOUNTS = [
  { contactNumber: "9000000001", password: "doctor123", role: "doctor", DoctorID: "DOC_STUB1", ClinicID: "CL_STUB", Name: "Dr Stub Verified", contactVerified: true, mfaEnabled: false },
  { contactNumber: "9000000002", password: "staff123", role: "staff", EmployeeID: "EMP_STUB2", ClinicID: "CL_STUB", Name: "Stub Staff", contactVerified: true, mfaEnabled: false },
  { contactNumber: "9000000003", password: "doctor123", role: "doctor", DoctorID: "DOC_STUB3", ClinicID: "CL_STUB", Name: "Dr Stub Unverified", contactVerified: false, mfaEnabled: false },
  { contactNumber: "9000000004", password: "doctor123", role: "doctor", DoctorID: "DOC_STUB4", ClinicID: "CL_STUB", Name: "Dr Stub MFA", contactVerified: true, mfaEnabled: true },
  { contactNumber: "9000000005", password: "doctor123", role: "doctor", DoctorID: "DOC_STUB5A", ClinicID: "CL_STUB", Name: "Dr Stub Two Clinics", contactVerified: true, mfaEnabled: false },
  { contactNumber: "9000000005", password: "doctor123", role: "doctor", DoctorID: "DOC_STUB5B", ClinicID: "CL_STUB_2", Name: "Dr Stub Two Clinics", contactVerified: true, mfaEnabled: false },
];
const CLINIC_NAMES = { CL_STUB: "Stub Clinic", CL_STUB_2: "Second Stub Clinic" };
const STUB_OTP = "123456";
const STUB_MFA = "654321";
const issued = new Set();
const issue = (a, step) => {
  const token = `stub-${step}-${a.DoctorID || a.EmployeeID}-${Date.now()}`;
  issued.add(token);
  return token;
};

const fakeAuth = (req, res, next) => {
  const h = req.headers.authorization || "";
  if (h === "Bearer patient-token") return res.status(403).json({ message: "Access denied" });
  if (!h.startsWith("Bearer ") || !issued.has(h.slice(7))) {
    return res.status(401).json({ error: true, message: "Access Denied / Unauthorized request" });
  }
  req.body = req.body || {};
  next();
};

const checkPass = (req, res) => {
  const contactNumber = String(req.query.contactNumber || "");
  if (!/^[0-9]{10}$/.test(contactNumber)) return res.status(400).json({ error: true, msg: "Invalid contact number format. Must be 10 digits." });
  const found = ACCOUNTS.filter((x) => x.contactNumber === contactNumber);
  if (!found.length) return res.status(404).json({ error: true, msg: "User not found" });
  return res.json({
    error: false,
    hasPassword: true,
    contactVerified: found.some((x) => x.contactVerified),
    role: new Set(found.map((x) => x.role)).size === 1 ? found[0].role : "multi-role",
    memberships: found.map((x) => ({
      clinic: x.ClinicID,
      clinicName: CLINIC_NAMES[x.ClinicID],
      role: x.role === "doctor" ? "doctor" : "Receptionist",
      DoctorID: x.DoctorID || undefined,
      EmployeeID: x.EmployeeID || undefined,
      password: true,
    })),
  });
};

const login = (req, res) => {
  const { contactNumber, DoctorID, EmployeeID, password, ClinicID } = req.body || {};
  const id = String(contactNumber ?? DoctorID ?? EmployeeID ?? "").trim();
  if (!id || !password) return res.status(400).json({ error: true, msg: "password and one of (contactNumber | DoctorID | EmployeeID) are required" });
  // The backend filters on ClinicID too; a missing one reaches Mongo as null and matches nobody.
  const a = ACCOUNTS.find((x) => x.ClinicID === (ClinicID ?? null) && (x.contactNumber === id || x.DoctorID === id || x.EmployeeID === id));
  if (!a) return res.status(404).json({ error: true, msg: "User not found" });
  if (a.password !== password) return res.status(401).json({ error: true, msg: "Invalid credentials" });
  const otpSent = !a.contactVerified;
  if (otpSent) console.log(`[stub] OTP for ${a.contactNumber}: ${STUB_OTP}`);
  return res.json({
    error: false,
    token: issue(a, "login"),
    user: {
      fullName: a.Name, contactNumber: a.contactNumber, role: a.role, ClinicID: a.ClinicID,
      EmployeeID: a.EmployeeID || null, DoctorID: a.DoctorID || null,
      contactVerified: a.contactVerified, mfaEnabled: a.mfaEnabled,
    },
    clinic: { ClinicID: a.ClinicID, Name: CLINIC_NAMES[a.ClinicID] },
    otpSent,
  });
};

const contactValidate = (req, res) => {
  const { DoctorID, EmployeeID, otp } = req.body || {};
  if (!otp || (!DoctorID && !EmployeeID)) return res.status(400).json({ error: true, msg: "otp and one of (DoctorID | EmployeeID) are required" });
  const a = ACCOUNTS.find((x) => (DoctorID && x.DoctorID === DoctorID) || (EmployeeID && x.EmployeeID === EmployeeID));
  if (!a) return res.status(404).json({ error: true, msg: "User not found" });
  if (otp !== STUB_OTP) return res.status(401).json({ error: true, msg: "Invalid OTP" });
  return res.json({ error: false, msg: "OTP validated", contactVerified: true });
};

const mfaLogin = (req, res) => {
  const a = ACCOUNTS.find((x) => x.DoctorID === req.params.id || x.EmployeeID === req.params.id);
  if (!a) return res.status(404).json({ error: true, msg: "Doctor not found" });
  if (!a.mfaEnabled) return res.status(400).json({ error: true, msg: "MFA not enabled for this account/scope" });
  if (String((req.body || {}).code || "") !== STUB_MFA) return res.status(400).json({ error: true, msg: "Invalid code" });
  return res.json({ error: false, token: issue(a, "mfa"), via: "totp" });
};

const app = express();
app.use(cors());
app.use(express.json());
const router = express.Router();
router.post("/enc/macros/suggest", fakeAuth, Encrypt, suggestMacros);
router.get("/enc/macros/:macro_id", fakeAuth, Encrypt, getMacro);
router.get("/enc/concepts/autocomplete", fakeAuth, Encrypt, autocompleteConcepts);
app.use("/api/v1", router);
app.get("/staff/enc/checkPass", Encrypt, checkPass);
app.post("/staff/enc/login", Encrypt, login);
app.post("/staff/enc/contactValidate", Encrypt, contactValidate);
app.post("/mfa/enc/mfaLogin/:id", fakeAuth, Encrypt, mfaLogin);
app.use((req, res) => res.status(404).json({ message: `stub: ${req.path} is not served here` }));

app.listen(PORT, () => console.log(`Macro stub backend on http://localhost:${PORT} (engine from ${BACKEND_DIR})`));

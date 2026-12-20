"use client";

import { useState, type FormEvent } from "react";
import { Eye, EyeOff, Loader2, LogIn } from "lucide-react";
import { Button, Input, Label, Select } from "./ui";
import { API_BASE, type DoctorSession } from "@/lib/api";
import {
  loginDoctor,
  verifyLoginMfa,
  verifyLoginOtp,
  type ClinicOption,
  type LoginStep,
  type PendingLogin,
} from "@/lib/auth";

type Stage =
  | { kind: "credentials" }
  | { kind: "pick_clinic"; options: ClinicOption[] }
  | { kind: "otp"; pending: PendingLogin }
  | { kind: "mfa"; pending: PendingLogin };

const maskPhone = (p: string | null | undefined) => {
  const d = String(p ?? "").replace(/\D/g, "");
  return d.length >= 4 ? `••••••${d.slice(-4)}` : "your phone";
};

/** Doctor sign-in. Calls onSignedIn once the backend's login, OTP and MFA steps are all done. */
export function LoginScreen({ notice, onSignedIn }: { notice?: string | null; onSignedIn: (s: DoctorSession) => void }) {
  const [stage, setStage] = useState<Stage>({ kind: "credentials" });
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  /** The clinic picked on the pick_clinic step; kept so "Send a new code" signs in to the same one. */
  const [clinicId, setClinicId] = useState("");
  const [reveal, setReveal] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const apply = (step: LoginStep) => {
    if (step.kind === "error") return setError(step.msg);
    setError(null);
    setCode("");
    if (step.kind === "done") return onSignedIn(step.session);
    if (step.kind === "pick_clinic") setClinicId(step.options[0].ClinicID);
    setStage(step);
  };

  const run = async (fn: () => Promise<LoginStep>) => {
    setBusy(true);
    setInfo(null);
    try {
      apply(await fn());
    } finally {
      setBusy(false);
    }
  };

  const submitCredentials = (e: FormEvent) => {
    e.preventDefault();
    setClinicId("");
    void run(() => loginDoctor({ phone, password }));
  };

  const submitClinic = (e: FormEvent) => {
    e.preventDefault();
    void run(() => loginDoctor({ phone, password, clinicId }));
  };

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (stage.kind === "otp") void run(() => verifyLoginOtp(stage.pending, code));
    if (stage.kind === "mfa") void run(() => verifyLoginMfa(stage.pending, code));
  };

  // The backend has no resend route for this OTP: signing in again sends a new one.
  const resendOtp = () =>
    void run(async () => {
      const step = await loginDoctor({ phone, password, clinicId: clinicId || undefined });
      if (step.kind === "otp") setInfo(`A new code was sent to ${maskPhone(step.pending.user.contactNumber)}.`);
      return step;
    });

  const back = () => {
    setStage({ kind: "credentials" });
    setClinicId("");
    setCode("");
    setError(null);
    setInfo(null);
  };

  return (
    <div className="min-h-screen">
      <div className="border-b border-amber-300 bg-amber-50 px-6 py-2 text-sm font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
        Internal test tool — suggestions come from the macro workbook and are not clinical advice.
      </div>
      <div className="mx-auto mt-16 w-full max-w-sm px-4">
        <h1 className="text-xl font-semibold">Clinical macro tester</h1>
        <p className="mt-1 text-sm text-muted-foreground">Sign in with your doctor account.</p>

        <div className="mt-6 rounded-lg border bg-card p-5 shadow-sm">
          {notice && stage.kind === "credentials" && (
            <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
              {notice}
            </div>
          )}

          {stage.kind === "credentials" ? (
            <form className="space-y-4" onSubmit={submitCredentials}>
              <div className="space-y-1">
                <Label htmlFor="login-id">Mobile number</Label>
                <Input
                  id="login-id"
                  autoComplete="username"
                  inputMode="tel"
                  placeholder="10-digit mobile number"
                  autoFocus
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="login-password">Password</Label>
                <div className="relative">
                  <Input
                    id="login-password"
                    type={reveal ? "text" : "password"}
                    autoComplete="current-password"
                    className="pr-9"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={reveal ? "Hide password" : "Show password"}
                    className="absolute right-2 top-2.5 text-muted-foreground hover:text-foreground"
                    onClick={() => setReveal((r) => !r)}
                  >
                    {reveal ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <LogIn />} Sign in
              </Button>
            </form>
          ) : stage.kind === "pick_clinic" ? (
            <form className="space-y-4" onSubmit={submitClinic}>
              <div className="space-y-1">
                <Label htmlFor="login-clinic">Clinic</Label>
                <p className="text-xs text-muted-foreground">This number has a doctor account at more than one clinic. Choose one.</p>
                <Select id="login-clinic" value={clinicId} onChange={(e) => setClinicId(e.target.value)}>
                  {stage.options.map((o) => (
                    <option key={o.ClinicID} value={o.ClinicID}>
                      {o.clinicName ? `${o.clinicName} (${o.ClinicID})` : o.ClinicID}
                    </option>
                  ))}
                </Select>
              </div>
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <LogIn />} Sign in
              </Button>
              <div className="text-xs">
                <button type="button" className="text-muted-foreground hover:underline" onClick={back} disabled={busy}>
                  Back
                </button>
              </div>
            </form>
          ) : (
            <form className="space-y-4" onSubmit={submitCode}>
              <div className="space-y-1">
                <Label htmlFor="login-code">
                  {stage.kind === "otp" ? "Verification code" : "Authenticator code"}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {stage.kind === "otp"
                    ? `Your phone number is not verified yet. Enter the code sent to ${maskPhone(stage.pending.user.contactNumber)} by SMS / WhatsApp.`
                    : "This account has two-factor sign-in. Enter the 6-digit code from your authenticator app, or a backup code."}
                </p>
                <Input
                  id="login-code"
                  autoComplete="one-time-code"
                  inputMode={stage.kind === "otp" ? "numeric" : "text"}
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" disabled={busy}>
                {busy && <Loader2 className="animate-spin" />} Verify
              </Button>
              <div className="flex justify-between text-xs">
                <button type="button" className="text-muted-foreground hover:underline" onClick={back} disabled={busy}>
                  Back
                </button>
                {stage.kind === "otp" && (
                  <button type="button" className="text-primary hover:underline" onClick={resendOtp} disabled={busy}>
                    Send a new code
                  </button>
                )}
              </div>
            </form>
          )}

          {info && <p className="mt-3 text-xs text-muted-foreground">{info}</p>}
          {error && (
            <div
              role="alert"
              className="mt-4 rounded-md border border-red-300 bg-red-50 p-2 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-100"
            >
              {error}
            </div>
          )}
        </div>

        <p className="mt-3 text-center font-mono text-[11px] text-muted-foreground">{API_BASE}</p>
      </div>
    </div>
  );
}

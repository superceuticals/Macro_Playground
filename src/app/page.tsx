"use client";

/**
 * Internal test page for the clinical macro suggestion engine.
 *
 * Doctors sign in with their clinic account (LoginScreen, lib/auth.ts); the
 * backend's doctor token is kept in this browser and sent on every call. A 401
 * from any call signs out and returns to the login screen.
 *
 * The page shows what the engine returns and nothing more: no default doses, no
 * renamed drugs, no re-sorting. Red flags and suggestions render in the order
 * the server sent them.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Loader2, LogOut, Play, X } from "lucide-react";
import { Button, Input, Label, Select, Textarea } from "@/components/ui";
import {
  API_BASE,
  clearSession,
  readSession,
  saveSession,
  UNAUTHORIZED_EVENT,
  type DoctorSession,
} from "@/lib/api";
import { LoginScreen } from "@/components/LoginScreen";
import {
  suggestMacros,
  type Assertion,
  type ConceptOption,
  type MacroSuggestRequest,
  type MacroSuggestResponse,
  type Temporality,
} from "@/lib/clinicalMacros.service";
import {
  buildPayload,
  EMPTY_FORM,
  parseDurationDays,
  planDurations,
  PRESETS,
  type MacroForm,
  type Preset,
} from "@/lib/form";
import { ConceptAutocomplete } from "@/components/ConceptAutocomplete";
import { MacroCardSheet } from "@/components/MacroCardSheet";
import { MacroResults, type DurationPass } from "@/components/MacroResults";

type RunState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; status?: number; msg: string }
  | {
      kind: "done";
      request: MacroSuggestRequest;
      response: MacroSuggestResponse;
      /** Set when a symptoms / disease duration was typed (it may have made a second call). */
      durationPass?: DurationPass;
    };

const SMALL_SELECT_CLASS =
  "h-8 rounded-md border border-input bg-background px-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={htmlFor} className="text-xs">
        {label}
      </Label>
      {children}
    </div>
  );
}

/** API host (from .env.local), who is signed in, and sign-out. */
function SessionBar({ session, onSignOut }: { session: DoctorSession; onSignOut: () => void }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border bg-card p-3 text-sm">
      <div className="space-y-0.5">
        <div className="text-xs font-medium text-muted-foreground">API</div>
        <div className="font-mono text-xs">{API_BASE}</div>
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="text-xs font-medium text-muted-foreground">Signed in as</div>
        <div className="truncate text-xs">
          <span className="font-semibold">{session.fullName || "Doctor"}</span>
          {session.DoctorID && <span className="font-mono text-muted-foreground"> · {session.DoctorID}</span>}
          {(session.clinicName || session.ClinicID) && (
            <span className="text-muted-foreground">
              {" "}
              · {session.clinicName || ""}
              {session.ClinicID ? <span className="font-mono"> ({session.ClinicID})</span> : null}
            </span>
          )}
        </div>
      </div>
      <Button size="sm" variant="secondary" onClick={onSignOut}>
        <LogOut /> Sign out
      </Button>
    </div>
  );
}

/** Login gate: the tester only renders for a signed-in doctor. */
export default function Page() {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<DoctorSession | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setSession(readSession());
    setReady(true);
    const onUnauthorized = () => {
      clearSession();
      setSession(null);
      setNotice("Your session has expired. Sign in again.");
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, []);

  if (!ready) return null;
  if (!session) {
    return (
      <LoginScreen
        notice={notice}
        onSignedIn={(s) => {
          saveSession(s);
          setNotice(null);
          setSession(s);
        }}
      />
    );
  }
  return (
    <MacroTester
      session={session}
      onSignOut={() => {
        clearSession();
        setNotice(null);
        setSession(null);
      }}
    />
  );
}

function MacroTester({ session, onSignOut }: { session: DoctorSession; onSignOut: () => void }) {
  const [form, setForm] = useState<MacroForm>(EMPTY_FORM);
  const [run, setRun] = useState<RunState>({ kind: "idle" });
  const [activePreset, setActivePreset] = useState<Preset | null>(null);
  const [macroId, setMacroId] = useState<string | null>(null);

  const set = <K extends keyof MacroForm>(key: K, value: MacroForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  /** Runs the given form, not the state: a preset sets and runs in one click. */
  const execute = async (f: MacroForm) => {
    let symptomsDays: number | null;
    let diagnosisDays: number | null;
    try {
      symptomsDays = parseDurationDays(f.symptoms_duration_days, "Symptoms");
      diagnosisDays = parseDurationDays(f.diagnosis_duration_days, "Disease");
    } catch (e) {
      setRun({ kind: "error", msg: (e as Error).message });
      return;
    }

    const fail = (status: number | undefined, msg: string, prefix = "") => {
      // A 401 has already signed out (UNAUTHORIZED_EVENT); a 403 means this account may not use the routes.
      setRun({
        kind: "error",
        status,
        msg: prefix + (status === 403 ? `This account is not allowed to use the macro routes. (${msg})` : msg),
      });
    };

    const request = buildPayload(f);
    setRun({ kind: "loading" });
    const res = await suggestMacros(request);
    if (res.error) return fail(res.status, res.msg);
    if (symptomsDays === null && diagnosisDays === null) {
      setRun({ kind: "done", request, response: res.data });
      return;
    }

    // A typed duration needs a second call: see planDurations.
    const plan = planDurations(request, res.data, symptomsDays, diagnosisDays);
    const durationPass: DurationPass = {
      firstRequest: request,
      firstResponse: res.data,
      outcomes: plan.outcomes,
      secondCall: plan.request !== null,
    };
    if (!plan.request) {
      setRun({ kind: "done", request, response: res.data, durationPass });
      return;
    }
    const res2 = await suggestMacros(plan.request);
    if (res2.error) return fail(res2.status, res2.msg, "Second call (with durations) failed: ");
    setRun({ kind: "done", request: plan.request, response: res2.data, durationPass });
  };

  const runPreset = (p: Preset) => {
    setForm(p.form);
    setActivePreset(p);
    void execute(p.form);
  };

  const clear = () => {
    setForm(EMPTY_FORM);
    setActivePreset(null);
    setRun({ kind: "idle" });
  };

  const addConcept = (c: ConceptOption) =>
    setForm((f) =>
      f.concepts.some((r) => r.concept_id === c.concept_id)
        ? f
        : {
            ...f,
            concepts: [
              ...f.concepts,
              {
                concept_id: c.concept_id,
                canonical_name: c.canonical_name,
                duration_days: "",
                assertion: "PRESENT",
                temporality: "CURRENT",
              },
            ],
          }
    );

  const updateConcept = (i: number, patch: Partial<MacroForm["concepts"][number]>) =>
    setForm((f) => ({
      ...f,
      concepts: f.concepts.map((r, j) => (j === i ? { ...r, ...patch } : r)),
    }));

  const removeConcept = (i: number) =>
    setForm((f) => ({ ...f, concepts: f.concepts.filter((_, j) => j !== i) }));

  const loading = run.kind === "loading";
  const closeMacro = useCallback(() => setMacroId(null), []);

  return (
    <div className="min-h-screen">
      <div className="sticky top-0 z-20 border-b border-amber-300 bg-amber-50 px-6 py-2 text-sm font-medium text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
        Internal test tool — suggestions come from the macro workbook and are not clinical advice.
      </div>

      <div className="mx-auto max-w-[1600px] p-6">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-xl font-semibold">Clinical macro tester</h1>
          {run.kind === "done" && (
            <span className="text-xs text-muted-foreground" title={`sha256 ${run.response.data_version.sha256}`}>
              Macro data v{run.response.data_version.version}
            </span>
          )}
        </div>

        <SessionBar session={session} onSignOut={onSignOut} />

        <div className="grid gap-6 lg:grid-cols-[minmax(320px,400px)_minmax(0,1fr)]">
          {/* ------------------------------ Input ------------------------------ */}
          <form
            className="space-y-4 self-start rounded-lg border bg-card p-4"
            onSubmit={(e) => {
              e.preventDefault();
              setActivePreset(null);
              void execute(form);
            }}
          >
            <div>
              <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Preset scenarios
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PRESETS.map((p) => (
                  <Button
                    key={p.key}
                    type="button"
                    size="sm"
                    variant={activePreset?.key === p.key ? "default" : "secondary"}
                    className="h-8 px-2.5 text-xs"
                    disabled={loading}
                    onClick={() => runPreset(p)}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
              {activePreset && (
                <p className="mt-2 rounded-md bg-muted/60 p-2 text-xs">
                  <span className="font-semibold">Expect: </span>
                  {activePreset.expect}
                </p>
              )}
            </div>

            <div className="grid grid-cols-[1fr_120px] gap-2">
              <Field label="Diagnosis" htmlFor="mt-diagnosis">
                <Input
                  id="mt-diagnosis"
                  value={form.diagnosis_text}
                  placeholder="e.g. viral fever"
                  onChange={(e) => set("diagnosis_text", e.target.value)}
                />
              </Field>
              <Field label="Duration (days)" htmlFor="mt-diagnosis-days">
                <Input
                  id="mt-diagnosis-days"
                  inputMode="decimal"
                  placeholder="days"
                  value={form.diagnosis_duration_days}
                  onChange={(e) => set("diagnosis_duration_days", e.target.value)}
                />
              </Field>
            </div>

            <div className="grid grid-cols-[1fr_120px] gap-2">
              <Field label="Symptoms" htmlFor="mt-symptoms">
                <Textarea
                  id="mt-symptoms"
                  value={form.symptoms_text}
                  rows={3}
                  placeholder="e.g. high fever x 3 days, no cough, h/o seizures"
                  onChange={(e) => set("symptoms_text", e.target.value)}
                />
              </Field>
              <Field label="Duration (days)" htmlFor="mt-symptoms-days">
                <Input
                  id="mt-symptoms-days"
                  inputMode="decimal"
                  placeholder="days"
                  value={form.symptoms_duration_days}
                  onChange={(e) => set("symptoms_duration_days", e.target.value)}
                />
              </Field>
            </div>
            <p className="-mt-2 text-[11px] leading-4 text-muted-foreground">
              A duration applies to every concept found in that field that has no duration of its own. A
              duration written in the text (&ldquo;fever x 3 days&rdquo;) wins; absent and past-history
              concepts are left alone. It takes a second API call, shown above the results.
            </p>

            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Patient (optional)
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Age (years)" htmlFor="mt-age">
                  <Input id="mt-age" inputMode="decimal" value={form.age_years} onChange={(e) => set("age_years", e.target.value)} />
                </Field>
                <Field label="Sex" htmlFor="mt-sex">
                  <Select
                    id="mt-sex"
                    value={form.sex}
                    onChange={(e) => set("sex", e.target.value as MacroForm["sex"])}
                  >
                    <option value="">—</option>
                    <option value="male">male</option>
                    <option value="female">female</option>
                    <option value="other">other</option>
                  </Select>
                </Field>
                <Field label="Temp (°C)" htmlFor="mt-temp">
                  <Input id="mt-temp" inputMode="decimal" value={form.temp_c} onChange={(e) => set("temp_c", e.target.value)} />
                </Field>
                <Field label="SpO2 (%)" htmlFor="mt-spo2">
                  <Input id="mt-spo2" inputMode="decimal" value={form.spo2} onChange={(e) => set("spo2", e.target.value)} />
                </Field>
                <Field label="HR (/min)" htmlFor="mt-hr">
                  <Input id="mt-hr" inputMode="decimal" value={form.hr} onChange={(e) => set("hr", e.target.value)} />
                </Field>
                <Field label="RR (/min)" htmlFor="mt-rr">
                  <Input id="mt-rr" inputMode="decimal" value={form.rr} onChange={(e) => set("rr", e.target.value)} />
                </Field>
                <Field label="BP" htmlFor="mt-bp">
                  <Input id="mt-bp" placeholder="120/80" value={form.bp} onChange={(e) => set("bp", e.target.value)} />
                </Field>
              </div>
            </fieldset>

            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Structured concepts
              </div>
              <ConceptAutocomplete onPick={addConcept} />
              {form.concepts.length > 0 && (
                <ul className="space-y-2">
                  {form.concepts.map((c, i) => (
                    <li key={c.concept_id} className="rounded-md border p-2">
                      <div className="mb-1.5 flex items-start justify-between gap-2">
                        <div className="text-sm">
                          <span className="font-medium">{c.canonical_name}</span>
                          <span className="ml-1 font-mono text-[10px] text-muted-foreground">{c.concept_id}</span>
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove ${c.canonical_name}`}
                          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          onClick={() => removeConcept(i)}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          aria-label="Duration (days)"
                          placeholder="days"
                          inputMode="decimal"
                          className="h-8 w-20 text-xs"
                          value={c.duration_days}
                          onChange={(e) => updateConcept(i, { duration_days: e.target.value })}
                        />
                        <select
                          aria-label="Assertion"
                          className={SMALL_SELECT_CLASS}
                          value={c.assertion}
                          onChange={(e) => updateConcept(i, { assertion: e.target.value as Assertion })}
                        >
                          <option value="PRESENT">PRESENT</option>
                          <option value="ABSENT">ABSENT</option>
                          <option value="POSSIBLE">POSSIBLE</option>
                        </select>
                        <select
                          aria-label="Temporality"
                          className={SMALL_SELECT_CLASS}
                          value={c.temporality}
                          onChange={(e) => updateConcept(i, { temporality: e.target.value as Temporality })}
                        >
                          <option value="CURRENT">CURRENT</option>
                          <option value="PAST">PAST</option>
                        </select>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <Field label="top_k (1–41)" htmlFor="mt-topk">
              <Input
                id="mt-topk"
                type="number"
                min={1}
                max={41}
                className="w-24"
                value={form.top_k}
                onChange={(e) => set("top_k", e.target.value)}
              />
            </Field>

            <div className="flex gap-2">
              <Button type="submit" disabled={loading}>
                {loading ? <Loader2 className="animate-spin" /> : <Play />} Run
              </Button>
              <Button type="button" variant="secondary" onClick={clear} disabled={loading}>
                Clear
              </Button>
            </div>
          </form>

          {/* ----------------------------- Results ----------------------------- */}
          <div className="min-w-0">
            {run.kind === "idle" && (
              <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                Fill the form and press Run, or pick a preset scenario.
              </div>
            )}
            {run.kind === "loading" && (
              <div className="flex items-center gap-2 rounded-lg border p-8 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Asking the engine…
              </div>
            )}
            {run.kind === "error" && (
              <div
                role="alert"
                className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-100"
              >
                <div className="font-semibold">
                  Request failed{run.status ? ` (HTTP ${run.status})` : ""}
                </div>
                <div className="mt-1">{run.msg}</div>
              </div>
            )}
            {run.kind === "done" && (
              <MacroResults
                request={run.request}
                response={run.response}
                durationPass={run.durationPass}
                onViewMacro={setMacroId}
              />
            )}
          </div>
        </div>

      </div>

      <MacroCardSheet macroId={macroId} onClose={closeMacro} />
    </div>
  );
}

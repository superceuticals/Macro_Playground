"use client";

import { useState } from "react";
import { AlertTriangle, Check, Copy } from "lucide-react";
import { Button } from "./ui";
import { cn } from "@/lib/cn";
import type {
  ExtractedConcept,
  MacroSuggestRequest,
  MacroSuggestResponse,
  MacroSuggestion,
  RedFlagGroup,
  VitalFinding,
} from "@/lib/clinicalMacros.service";
import type { DurationOutcome } from "@/lib/form";
import { DataTable, Pill, SEVERITY_STYLES, SectionTitle, severityTone, show } from "./display";
import { MedicationsTable } from "./MedicationsTable";
import { AdviceList } from "./AdviceList";

/** The first call and what the typed symptoms / disease durations did to its concepts. */
export type DurationPass = {
  firstRequest: MacroSuggestRequest;
  firstResponse: MacroSuggestResponse;
  outcomes: DurationOutcome[];
  /** False when no concept took a typed duration, so the first call is the result. */
  secondCall: boolean;
};

/** "Bleeding", "Fever > 7 Days" or "TEMP_C > 40 (observed 40.5)". */
function flagLabel(g: { trigger_type: string; canonical_name?: string; condition?: string; vital?: string; observed?: number }) {
  if (g.trigger_type === "VITAL") {
    return `${show(g.vital)}${g.observed !== undefined ? ` (observed ${g.observed})` : ""}`;
  }
  const cond = g.condition && g.condition !== "Any" ? ` ${g.condition}` : "";
  return `${show(g.canonical_name)}${cond}`;
}

// ---------------------------------------------------------------------------
// 1. Red flags
// ---------------------------------------------------------------------------

function RedFlagCard({ group }: { group: RedFlagGroup }) {
  return (
    <div className={cn("rounded-md border p-3", SEVERITY_STYLES[group.severity])}>
      <div className="flex flex-wrap items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span className="font-semibold">{flagLabel(group)}</span>
        <Pill tone={severityTone(group.severity)}>{group.severity}</Pill>
        <Pill>{group.trigger_type}</Pill>
      </div>
      <ul className="mt-2 space-y-1 text-sm">
        {group.actions.map((a, i) => (
          <li key={i} className="flex flex-wrap items-start gap-2">
            {a.action_type === "REFER" ? (
              <Pill tone="red">REFER{a.refer_to ? ` → ${a.refer_to}` : ""}</Pill>
            ) : (
              <Pill>{a.action_type}</Pill>
            )}
            {a.severity !== group.severity && <Pill tone={severityTone(a.severity)}>{a.severity}</Pill>}
            <span>{a.action_text}</span>
            <span className="font-mono text-[10px] opacity-60">{a.redflag_ids.join(", ")}</span>
          </li>
        ))}
      </ul>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer select-none opacity-80">
          From {group.macros.length} macro{group.macros.length === 1 ? "" : "s"}
        </summary>
        <ul className="mt-1 space-y-0.5 pl-4">
          {group.macros.map((m) => (
            <li key={m.macro_id + m.redflag_id}>
              {m.macro_name} <span className="font-mono opacity-60">{m.macro_id} · {m.redflag_id}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. Extracted concepts
// ---------------------------------------------------------------------------

function ConceptChip({ c }: { c: ExtractedConcept }) {
  const tooltip = [
    c.concept_id,
    `match: ${c.match_type} (confidence ${c.confidence})`,
    c.matched_text.length ? `text: ${c.matched_text.map((t) => `"${t}"`).join(", ")}` : null,
    `from: ${c.sources.join(", ")}`,
    `${c.assertion} · ${c.temporality}`,
  ]
    .filter(Boolean)
    .join("\n");
  const absent = c.assertion === "ABSENT";
  return (
    <span
      title={tooltip}
      className={cn(
        "inline-flex cursor-help items-center gap-1 rounded-full border px-2.5 py-1 text-xs",
        absent ? "border-dashed bg-muted/40 text-muted-foreground" : "bg-background",
        c.assertion === "POSSIBLE" && "border-amber-400"
      )}
    >
      {c.temporality === "PAST" && (
        <span className="rounded bg-muted px-1 text-[10px] font-semibold text-muted-foreground">h/o</span>
      )}
      <span className={cn("font-medium", absent && "line-through")}>{c.canonical_name}</span>
      {c.assertion === "POSSIBLE" && <span className="font-bold text-amber-600">?</span>}
      {c.duration_days !== null && <span className="text-muted-foreground">· {c.duration_days}d</span>}
      {c.match_type !== "exact" && (
        <span className="text-[10px] uppercase text-muted-foreground">{c.match_type}</span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Durations (symptoms / disease fields)
// ---------------------------------------------------------------------------

const OUTCOME_TEXT: Record<DurationOutcome["result"], string> = {
  applied: "duration applied",
  text_duration: "kept the duration from the text",
  absent: "absent: no duration",
  past: "past history: no duration",
  structured_row: "kept your structured row",
};

function DurationPanel({ pass }: { pass: DurationPass }) {
  return (
    <section className="rounded-md border border-blue-200 bg-blue-50/60 p-3 text-xs dark:border-blue-900 dark:bg-blue-950/30">
      <div className="mb-1 font-semibold uppercase tracking-wide text-muted-foreground">
        Durations {pass.secondCall ? "· 2 API calls" : "· 1 API call"}
      </div>
      {pass.outcomes.length === 0 ? (
        <div>No concept was found in the field(s) with a duration, so nothing was applied.</div>
      ) : (
        <>
          <ul className="space-y-0.5">
            {pass.outcomes.map((o) => (
              <li key={o.concept_id} className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{o.canonical_name}</span>
                {o.matched_text.length > 0 && (
                  <span className="text-muted-foreground">({o.matched_text.map((t) => `"${t}"`).join(", ")})</span>
                )}
                <span className="text-muted-foreground">from {o.from.join(" + ")}</span>
                <Pill tone={o.result === "applied" ? "blue" : "grey"}>
                  {OUTCOME_TEXT[o.result]}
                  {o.duration_days !== null ? `: ${o.duration_days}d` : ""}
                </Pill>
              </li>
            ))}
          </ul>
          {pass.secondCall && (
            <div className="mt-1.5 text-muted-foreground">
              The results below are from the second call, which sent these concepts as structured concepts, so
              their chips read &ldquo;structured&rdquo;. The first call&rsquo;s text parsing is in the raw JSON.
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Vitals: what each entered value crosses in the workbook
// ---------------------------------------------------------------------------

const VITAL_ROLE_TONE = { RED_FLAG: "red", EXCLUDE: "amber", REQUIRED: "blue", SUPPORT: "green" } as const;

function VitalsPanel({ findings }: { findings: VitalFinding[] | undefined }) {
  if (findings === undefined) return null; // backend predates vital_findings
  if (findings.length === 0) return null; // no vitals entered
  return (
    <section>
      <SectionTitle>Vitals ({findings.length})</SectionTitle>
      <ul className="space-y-2 text-xs">
        {findings.map((f) => (
          <li key={f.vital_name} className="rounded-md border p-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-mono font-semibold">{f.vital_name}</span>
              <span className="text-sm font-semibold">{f.observed}</span>
              {f.rule_count === 0 ? (
                <span className="text-muted-foreground">The workbook has no rules for this vital, so it cannot flag it.</span>
              ) : f.crossed.length === 0 ? (
                <span className="text-muted-foreground">Crosses none of the workbook&apos;s {f.rule_count} rules for it.</span>
              ) : null}
            </div>
            {f.crossed.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {f.crossed.map((c) => (
                  <li key={`${c.role}|${c.text}`} className="flex flex-wrap items-center gap-2">
                    <Pill tone={VITAL_ROLE_TONE[c.role as keyof typeof VITAL_ROLE_TONE] ?? "grey"}>{c.role}</Pill>
                    <span className="font-medium">{c.text}</span>
                    <span className="text-muted-foreground" title={c.macros.map((m) => `${m.macro_id} ${m.macro_name} (${m.vital_rule_id})`).join("\n")}>
                      {c.macros.length} macro{c.macros.length === 1 ? "" : "s"}:{" "}
                      {c.macros.slice(0, 6).map((m) => m.macro_name).join(", ")}
                      {c.macros.length > 6 ? `, +${c.macros.length - 6} more` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Workbook V1.1 defines vital red flags only for TEMP_C &gt; 40. HR, RR and BP rows only support or exclude macros, and SpO2 has none.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 4. Suggestion cards
// ---------------------------------------------------------------------------

function SuggestionCard({
  s,
  rank,
  onViewMacro,
}: {
  s: MacroSuggestion;
  rank: number;
  onViewMacro: (id: string) => void;
}) {
  const reqShort = s.required.matched < s.required.total;
  return (
    <div className="rounded-lg border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-lg font-bold text-muted-foreground">#{rank}</span>
            <span className="text-base font-semibold">{s.macro_name}</span>
            <span className="font-mono text-xs text-muted-foreground">{s.macro_id}</span>
            <Pill>{s.specialty}</Pill>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
            <span>
              Score <span className="font-semibold">{s.match_score}</span>
              <span className="text-muted-foreground">
                {" "}
                = evidence {s.score_breakdown.evidence}
                {s.score_breakdown.vital_evidence !== undefined && ` + vitals ${s.score_breakdown.vital_evidence}`} + diagnosis{" "}
                {s.score_breakdown.diagnosis_boost}
              </span>
            </span>
            <Pill tone={reqShort ? "amber" : "green"}>
              Required {s.required.matched}/{s.required.total}
            </Pill>
            {s.diagnosis_match && (
              <Pill
                tone="blue"
                title={`"${s.diagnosis_match.diagnosis_text}" matched "${s.diagnosis_match.matched_name}"`}
              >
                Diagnosis {s.diagnosis_match.type}: {s.diagnosis_match.matched_name} (+{s.diagnosis_match.boost})
              </Pill>
            )}
          </div>
        </div>
        <Button size="sm" variant="secondary" onClick={() => onViewMacro(s.macro_id)}>
          View full macro
        </Button>
      </div>

      <div className="mt-3 space-y-3">
        <div>
          <div className="mb-1 text-xs font-semibold">Matched rules ({s.matched_rules.length})</div>
          {s.matched_rules.length === 0 ? (
            <div className="text-xs text-muted-foreground">None (listed on its diagnosis match).</div>
          ) : (
            <DataTable head={["Rule", "Role", "Concept", "Condition", "Weight", "Duration", "Counted"]}>
              {s.matched_rules.map((r) => (
                <tr key={r.rule_id} className={r.duration_check === "UNVERIFIED" ? "bg-amber-50/60 dark:bg-amber-950/30" : undefined}>
                  <td className="px-2 py-1 font-mono">{r.rule_id}</td>
                  <td className="px-2 py-1">{r.role}</td>
                  <td className="px-2 py-1" title={r.concept_id}>
                    {r.canonical_name}
                  </td>
                  <td className="px-2 py-1">{show(r.condition)}</td>
                  <td className="px-2 py-1">{r.weight}</td>
                  <td className="px-2 py-1">
                    {r.duration_check === "UNVERIFIED" ? (
                      <Pill tone="amber" title="Rule has a duration condition; no duration was given">
                        UNVERIFIED
                      </Pill>
                    ) : r.duration_check === "MET" ? (
                      <Pill tone="green">MET</Pill>
                    ) : (
                      <span className="text-muted-foreground">{r.duration_check}</span>
                    )}
                  </td>
                  <td className="px-2 py-1">{r.counted_weight}</td>
                </tr>
              ))}
            </DataTable>
          )}
        </div>

        {s.missing_required.length > 0 && (
          <div className="text-xs">
            <span className="font-semibold">Missing required: </span>
            {s.missing_required.map((r, i) => (
              <span key={r.rule_id}>
                {i > 0 && ", "}
                {r.canonical_name} {r.condition && r.condition !== "Any" ? r.condition : ""}{" "}
                <span className="font-mono text-muted-foreground">{r.rule_id}</span>
              </span>
            ))}
          </div>
        )}

        <VitalRulesResult s={s} />

        {s.unverified_exclusions.length > 0 && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
            <span className="font-semibold">Would be excluded if the duration matched: </span>
            {s.unverified_exclusions.map((r, i) => (
              <span key={r.rule_id}>
                {i > 0 && "; "}
                {r.canonical_name} {r.condition} <span className="font-mono opacity-70">{r.rule_id}</span>
              </span>
            ))}
          </div>
        )}

        {s.red_flags.length > 0 && (
          <div>
            <div className="mb-1 text-xs font-semibold">Red flags for this macro ({s.red_flags.length})</div>
            <ul className="space-y-1 text-xs">
              {s.red_flags.map((f) => (
                <li key={f.redflag_id} className="flex flex-wrap items-center gap-2">
                  <Pill tone={severityTone(f.severity)}>{f.severity}</Pill>
                  {f.action_type === "REFER" && <Pill tone="red">REFER</Pill>}
                  <span className="font-medium">{flagLabel(f)}</span>
                  <span>{f.action_text}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">{f.redflag_id}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <div className="mb-1 text-xs font-semibold">Medications</div>
          <MedicationsTable medications={s.medications} />
        </div>

        <div>
          <div className="mb-1 text-xs font-semibold">Advice &amp; follow-up</div>
          <AdviceList advice={s.advice} />
        </div>
      </div>
    </div>
  );
}

/**
 * The macro's Vital_Rules against the patient's vitals: rows met (weight added
 * to the score) and REQUIRED rows not met or not given. Exclusions show under
 * Disqualified; vital red flags under the red flags.
 */
function VitalRulesResult({ s }: { s: MacroSuggestion }) {
  if (s.matched_vital_rules === undefined) {
    return (
      <div className="text-xs">
        <span className="font-semibold">Vital rules: </span>
        <span className="text-muted-foreground">not in this response (the backend predates vital scoring).</span>
      </div>
    );
  }
  const missing = s.missing_required_vitals ?? [];
  const rows = [
    ...s.matched_vital_rules.map((v) => ({ v, status: "MET" as const })),
    ...missing.map((v) => ({ v, status: v.vital_check ?? ("NOT_MET" as const) })),
  ];
  return (
    <div>
      <div className="mb-1 text-xs font-semibold">
        Vital rules ({s.matched_vital_rules.length} met{missing.length ? `, ${missing.length} required not met` : ""})
      </div>
      {rows.length === 0 ? (
        <div className="text-xs text-muted-foreground">No REQUIRED or SUPPORT vital row met for this macro.</div>
      ) : (
        <DataTable head={["Rule", "Role", "Vital rule", "Observed", "Weight", "Result"]}>
          {rows.map(({ v, status }) => (
            <tr key={v.vital_rule_id}>
              <td className="px-2 py-1 font-mono">{v.vital_rule_id}</td>
              <td className="px-2 py-1">{v.role}</td>
              <td className="px-2 py-1">{v.text}</td>
              <td className="px-2 py-1">{show(v.observed)}</td>
              <td className="px-2 py-1">{v.weight}</td>
              <td className="px-2 py-1">
                <Pill tone={status === "MET" ? "green" : status === "NOT_MET" ? "red" : "amber"}>
                  {status === "NOT_PROVIDED" ? "NOT GIVEN" : status.replace("_", " ")}
                </Pill>
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 6. Raw JSON
// ---------------------------------------------------------------------------

function RawJson({
  request,
  response,
  durationPass,
}: {
  request: MacroSuggestRequest;
  response: MacroSuggestResponse;
  durationPass?: DurationPass;
}) {
  const two = durationPass?.secondCall;
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = JSON.stringify(response, null, 2);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => setOpen((o) => !o)}>
          {open ? "Hide raw JSON" : "Show raw JSON"}
        </Button>
        <Button size="sm" variant="ghost" onClick={copy}>
          {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy response JSON"}
        </Button>
      </div>
      {open && (
        <div className="mt-2 space-y-2">
          {two && durationPass && (
            <>
              <div className="text-xs font-semibold text-muted-foreground">1st call: request (before encryption)</div>
              <pre className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 text-[11px] leading-4">
                {JSON.stringify(durationPass.firstRequest, null, 2)}
              </pre>
              <div className="text-xs font-semibold text-muted-foreground">1st call: response (decrypted)</div>
              <pre className="max-h-[40vh] overflow-auto rounded-md border bg-muted/40 p-3 text-[11px] leading-4">
                {JSON.stringify(durationPass.firstResponse, null, 2)}
              </pre>
            </>
          )}
          <div className="text-xs font-semibold text-muted-foreground">
            {two ? "2nd call: request" : "Request"} (before encryption)
          </div>
          <pre className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 text-[11px] leading-4">
            {JSON.stringify(request, null, 2)}
          </pre>
          <div className="text-xs font-semibold text-muted-foreground">
            {two ? "2nd call: response" : "Response"} (decrypted)
          </div>
          <pre className="max-h-[60vh] overflow-auto rounded-md border bg-muted/40 p-3 text-[11px] leading-4">
            {text}
          </pre>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

/** Everything the engine returned, in the order the server sent it. */
export function MacroResults({
  request,
  response,
  durationPass,
  onViewMacro,
}: {
  request: MacroSuggestRequest;
  response: MacroSuggestResponse;
  durationPass?: DurationPass;
  onViewMacro: (id: string) => void;
}) {
  const { red_flags, pending_red_flags, extracted_concepts, suggestions, disqualified } = response;
  return (
    <div className="space-y-6">
      <section>
        <SectionTitle>Red flags ({red_flags.length})</SectionTitle>
        {red_flags.length === 0 ? (
          <div className="text-sm text-muted-foreground">None fired.</div>
        ) : (
          <div className="space-y-2">
            {red_flags.map((g, i) => (
              <RedFlagCard key={i} group={g} />
            ))}
          </div>
        )}
      </section>

      {pending_red_flags.length > 0 && (
        <section className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide">
            Would fire if duration is known
          </div>
          <ul className="space-y-0.5">
            {pending_red_flags.map((g, i) => (
              <li key={i}>
                <span className="font-medium text-foreground">{flagLabel(g)}</span> (
                {g.macros.map((m) => m.macro_name).join(", ")}) · {g.severity}
                {g.actions.some((a) => a.action_type === "REFER") && " · REFER"}
                {" · "}
                {g.actions.map((a) => a.action_text).join(" / ")}
              </li>
            ))}
          </ul>
        </section>
      )}

      {durationPass && <DurationPanel pass={durationPass} />}

      <VitalsPanel findings={response.vital_findings} />

      <section>
        <SectionTitle aside={<span className="text-[11px] text-muted-foreground">hover a chip for match details</span>}>
          Extracted concepts ({extracted_concepts.length})
        </SectionTitle>
        {extracted_concepts.length === 0 ? (
          <div className="text-sm text-muted-foreground">Nothing recognised in the input.</div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {extracted_concepts.map((c) => (
              <ConceptChip key={`${c.concept_id}-${c.assertion}-${c.temporality}`} c={c} />
            ))}
          </div>
        )}
      </section>

      <section>
        <SectionTitle>Suggestions ({suggestions.length})</SectionTitle>
        {response.vitals_only && suggestions.length > 0 && (
          <div className="mb-2 rounded-md border border-blue-300 bg-blue-50 p-2 text-xs text-blue-900 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-100">
            No symptom or diagnosis matched, so these are ranked on vital rules alone.
          </div>
        )}
        {suggestions.length === 0 ? (
          <div className="text-sm text-muted-foreground">No macro matched.</div>
        ) : (
          <div className="space-y-3">
            {suggestions.map((s, i) => (
              <SuggestionCard key={s.macro_id} s={s} rank={i + 1} onViewMacro={onViewMacro} />
            ))}
          </div>
        )}
      </section>

      <section>
        <details>
          <summary className="cursor-pointer select-none text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Disqualified ({disqualified.length})
          </summary>
          {disqualified.length === 0 ? (
            <div className="mt-2 text-sm text-muted-foreground">None.</div>
          ) : (
            <ul className="mt-2 space-y-2 text-sm">
              {disqualified.map((d) => (
                <li key={d.macro_id} className="rounded-md border p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{d.macro_name}</span>
                    <span className="font-mono text-xs text-muted-foreground">{d.macro_id}</span>
                    <button
                      type="button"
                      className="text-xs text-primary underline-offset-2 hover:underline"
                      onClick={() => onViewMacro(d.macro_id)}
                    >
                      view
                    </button>
                  </div>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {d.reasons.map((r, i) => (
                      <li key={i} className="flex flex-wrap items-center gap-2">
                        <Pill tone={r.type === "EXCLUDE" || r.type === "VITAL_EXCLUDE" ? "red" : "amber"}>{r.type}</Pill>
                        {r.rule_id && <span className="font-mono">{r.rule_id}</span>}
                        {r.vital_rule_id && <span className="font-mono">{r.vital_rule_id}</span>}
                        {r.text && (
                          <span>
                            {r.text}
                            {r.observed !== undefined && r.observed !== null ? ` (observed ${r.observed})` : ""}
                          </span>
                        )}
                        {r.canonical_name && (
                          <span>
                            {r.canonical_name}
                            {r.condition ? ` (${r.condition})` : ""}
                          </span>
                        )}
                        {r.detail && <span className="text-muted-foreground">{r.detail}</span>}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </details>
      </section>

      <section>
        <RawJson request={request} response={response} durationPass={durationPass} />
      </section>
    </div>
  );
}

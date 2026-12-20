"use client";

import { useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";
import {
  fetchMacroCard,
  type EvidenceRule,
  type MacroCardResponse,
} from "@/lib/clinicalMacros.service";
import { DataTable, Pill, SectionTitle, severityTone, show } from "./display";
import { AdviceList } from "./AdviceList";
import { MedicationsTable } from "./MedicationsTable";

type State =
  | { kind: "loading" }
  | { kind: "error"; msg: string }
  | { kind: "ready"; card: MacroCardResponse };

const ROLES = ["REQUIRED", "SUPPORT", "EXCLUDE", "RED_FLAG"] as const;

function ageSex(r: EvidenceRule) {
  const parts: string[] = [];
  if (r.min_age_years !== null || r.max_age_years !== null) {
    parts.push(`age ${show(r.min_age_years)}–${show(r.max_age_years)}`);
  }
  if (r.sex_allowed && r.sex_allowed !== "ANY") parts.push(`sex ${r.sex_allowed}`);
  return parts.join(", ") || "—";
}

function CardBody({ card }: { card: MacroCardResponse }) {
  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Pill>{card.macro.specialty}</Pill>
        <Pill tone={card.macro.enabled ? "green" : "grey"}>
          {card.macro.enabled ? "enabled" : "disabled"}
        </Pill>
        <span className="text-muted-foreground" title={card.data_version.sha256}>
          Macro data v{card.data_version.version}
        </span>
      </div>

      <div>
        <SectionTitle>Aliases</SectionTitle>
        {card.macro.aliases.length ? (
          <div className="flex flex-wrap gap-1">
            {card.macro.aliases.map((a) => (
              <Pill key={a}>{a}</Pill>
            ))}
          </div>
        ) : (
          <div className="text-xs text-muted-foreground">None.</div>
        )}
      </div>

      {ROLES.map((role) => {
        const rules = card.evidence_rules[role] ?? [];
        return (
          <div key={role}>
            <SectionTitle>
              {role} rules ({rules.length})
            </SectionTitle>
            {rules.length === 0 ? (
              <div className="text-xs text-muted-foreground">None.</div>
            ) : (
              <DataTable
                head={["Rule", "Concept", "Condition", "Weight", "Source", "Assertion", "Temporality", "Gate"]}
              >
                {rules.map((r) => (
                  <tr key={r.rule_id}>
                    <td className="px-2 py-1 font-mono">{r.rule_id}</td>
                    <td className="px-2 py-1" title={r.concept_id}>
                      {r.canonical_name}
                    </td>
                    <td className="px-2 py-1">{show(r.condition)}</td>
                    <td className="px-2 py-1">{show(r.weight)}</td>
                    <td className="px-2 py-1">{show(r.source_field)}</td>
                    <td className="px-2 py-1">{show(r.assertion_required)}</td>
                    <td className="px-2 py-1">{show(r.temporality_required)}</td>
                    <td className="px-2 py-1">{ageSex(r)}</td>
                  </tr>
                ))}
              </DataTable>
            )}
          </div>
        );
      })}

      <div>
        <SectionTitle>Vital rules ({card.vital_rules.length})</SectionTitle>
        {card.vital_rules.length === 0 ? (
          <div className="text-xs text-muted-foreground">None.</div>
        ) : (
          <DataTable head={["Rule", "Vital", "Role", "Weight"]}>
            {card.vital_rules.map((v) => (
              <tr key={v.vital_rule_id}>
                <td className="px-2 py-1 font-mono">{v.vital_rule_id}</td>
                <td className="px-2 py-1">{v.text}</td>
                <td className="px-2 py-1">{show(v.role)}</td>
                <td className="px-2 py-1">{show(v.weight)}</td>
              </tr>
            ))}
          </DataTable>
        )}
      </div>

      <div>
        <SectionTitle>Red flags ({card.red_flags.length})</SectionTitle>
        {card.red_flags.length === 0 ? (
          <div className="text-xs text-muted-foreground">None.</div>
        ) : (
          <DataTable head={["Id", "Trigger", "Severity", "Action"]}>
            {card.red_flags.map((f) => (
              <tr key={f.redflag_id}>
                <td className="px-2 py-1 font-mono">{f.redflag_id}</td>
                <td className="px-2 py-1">
                  {f.trigger_type === "VITAL"
                    ? f.vital
                    : `${show(f.canonical_name)}${f.condition && f.condition !== "Any" ? ` ${f.condition}` : ""}`}
                </td>
                <td className="px-2 py-1">
                  <Pill tone={severityTone(f.severity)}>{f.severity}</Pill>
                </td>
                <td className="px-2 py-1">
                  {f.action_type === "REFER" && (
                    <Pill tone="red" className="mr-1">
                      REFER
                    </Pill>
                  )}
                  {f.action_text}
                </td>
              </tr>
            ))}
          </DataTable>
        )}
      </div>

      <div>
        <SectionTitle>Medications</SectionTitle>
        <MedicationsTable medications={card.medications} />
      </div>

      <div>
        <SectionTitle>Advice &amp; follow-up</SectionTitle>
        <AdviceList advice={card.advice_followup} />
      </div>
    </div>
  );
}

/** Drawer with GET /api/v1/enc/macros/:macro_id. Loads each time it opens on a macro; Escape or the backdrop closes it. */
export function MacroCardSheet({
  macroId,
  onClose,
}: {
  macroId: string | null;
  onClose: () => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    if (!macroId) return;
    let live = true;
    setState({ kind: "loading" });
    fetchMacroCard(macroId).then((res) => {
      if (!live) return;
      setState(res.error ? { kind: "error", msg: res.msg } : { kind: "ready", card: res.data });
    });
    return () => {
      live = false;
    };
  }, [macroId]);

  useEffect(() => {
    if (!macroId) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [macroId, onClose]);

  if (!macroId) return null;

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="macro-card-title"
        className="absolute inset-y-0 right-0 w-full overflow-y-auto border-l bg-background p-6 shadow-xl sm:max-w-4xl"
      >
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="mb-4 space-y-1 pr-8">
          <h2 id="macro-card-title" className="text-lg font-semibold">
            {state.kind === "ready" ? state.card.macro.macro_name : "Macro"}{" "}
            <span className="font-mono text-sm font-normal text-muted-foreground">{macroId}</span>
          </h2>
          <p className="text-sm text-muted-foreground">Full macro card from the workbook.</p>
        </div>
        {state.kind === "loading" && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        )}
        {state.kind === "error" && (
          <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-100">
            {state.msg}
          </div>
        )}
        {state.kind === "ready" && <CardBody card={state.card} />}
      </div>
    </div>
  );
}

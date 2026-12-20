import { cn } from "@/lib/cn";
import type { Med, MedicationsByLine } from "@/lib/clinicalMacros.service";
import { DataTable, Pill, show } from "./display";

const LINES: { key: keyof MedicationsByLine; label: string }[] = [
  { key: "FIRST_LINE", label: "First line" },
  { key: "SECOND_LINE", label: "Second line" },
  { key: "OPTIONAL", label: "Optional" },
  { key: "UNSPECIFIED", label: "Unspecified line" },
];

/** The variable a condition reads, e.g. "temp_c" from "temp_c>=38". Display only. */
const conditionVariable = (condition: string | null) =>
  /^\s*([a-z_][a-z0-9_]*)/i.exec(condition ?? "")?.[1] ?? condition ?? "";

function ConditionBadge({ med }: { med: Med }) {
  const detail = [med.condition_for_use, med.condition_detail].filter(Boolean).join(" · ");
  switch (med.condition_status) {
    case "MET":
      return (
        <Pill tone="green" title={detail}>
          MET: {med.condition_for_use}
        </Pill>
      );
    case "NOT_MET":
      return (
        <Pill tone="grey" className="line-through" title={detail}>
          NOT MET: {med.condition_for_use}
        </Pill>
      );
    case "UNKNOWN":
      return (
        <Pill tone="amber" title={detail}>
          needs {conditionVariable(med.condition_for_use)}
        </Pill>
      );
    case "UNEVALUATED":
      return (
        <Pill tone="blue" title={detail}>
          review: {med.condition_for_use}
        </Pill>
      );
    default:
      // NONE, or the macro card (no patient, so no status): show the raw condition if any.
      return med.condition_for_use ? (
        <span className="text-muted-foreground">{med.condition_for_use}</span>
      ) : (
        <span className="text-muted-foreground">—</span>
      );
  }
}

function AttachedConcept({ med }: { med: Med }) {
  const c = med.attached_concept;
  if (!c) return <span className="text-muted-foreground">—</span>;
  return (
    <span title={c.concept_id} className={c.present === false ? "text-muted-foreground" : undefined}>
      {c.canonical_name}
      {c.present === true && <span className="ml-1 font-bold text-green-600 dark:text-green-400">✓</span>}
    </span>
  );
}

function MedRow({ med }: { med: Med }) {
  const notMet = med.condition_status === "NOT_MET";
  return (
    <tr className={cn("align-top", notMet && "bg-muted/40 text-muted-foreground")}>
      <td className="px-2 py-1.5">
        <div className={cn("space-y-0.5", notMet && "line-through")}>
          {med.drugs.length === 0 && <span className="text-muted-foreground">—</span>}
          {med.drugs.map((d) => (
            <div key={d.drug_id} title={d.drug_id}>
              <span className="font-medium">{d.label}</span>
              {d.label_derived && (
                <span
                  className="ml-1 text-[10px] italic text-amber-700 dark:text-amber-400"
                  title={`No generic name in the workbook; label derived from ${d.drug_id}`}
                >
                  derived name
                </span>
              )}
            </div>
          ))}
        </div>
        {med.notes && <div className="mt-0.5 text-[11px] text-muted-foreground">{med.notes}</div>}
        <div className="mt-0.5 font-mono text-[10px] text-muted-foreground" title={med.row_ref}>
          {med.plan_med_id}
          {med.plan_med_id_synthesized && " (synth)"}
          {med.safety_rule_id && ` · ${med.safety_rule_id}`}
        </div>
      </td>
      <td className="px-2 py-1.5">{show(med.dose_value)}</td>
      <td className="px-2 py-1.5">{show(med.dosage_form)}</td>
      <td className="px-2 py-1.5">{show(med.dose_unit)}</td>
      <td className="px-2 py-1.5">{show(med.strength_per_volume)}</td>
      <td className="px-2 py-1.5">{show(med.route)}</td>
      <td className="px-2 py-1.5">{show(med.frequency)}</td>
      <td className="px-2 py-1.5">{show(med.duration_days)}</td>
      <td className="px-2 py-1.5">
        <AttachedConcept med={med} />
      </td>
      <td className="px-2 py-1.5">
        <ConditionBadge med={med} />
      </td>
    </tr>
  );
}

const HEAD = [
  "Drug(s)",
  "Dose",
  "Form",
  "Unit",
  "Strength/vol",
  "Route",
  "Frequency",
  "Duration (days)",
  "For",
  "Condition",
];

/** Medications grouped by line, in workbook order. Blank fields stay "—". */
export function MedicationsTable({ medications }: { medications: MedicationsByLine }) {
  const lines = LINES.filter(({ key }) => (medications[key]?.length ?? 0) > 0 || key !== "UNSPECIFIED");
  return (
    <div className="space-y-3">
      {lines.map(({ key, label }) => {
        const meds = medications[key] ?? [];
        return (
          <div key={key}>
            <div className="mb-1 text-xs font-semibold">
              {label} <span className="font-normal text-muted-foreground">({meds.length})</span>
            </div>
            {meds.length === 0 ? (
              <div className="text-xs text-muted-foreground">None in the workbook.</div>
            ) : (
              <DataTable head={HEAD}>
                {meds.map((m, i) => (
                  <MedRow key={`${m.plan_med_id}-${i}`} med={m} />
                ))}
              </DataTable>
            )}
          </div>
        );
      })}
    </div>
  );
}

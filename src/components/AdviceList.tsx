import type { MacroAdvice } from "@/lib/clinicalMacros.service";
import { show } from "./display";

/**
 * Plan_Advice_Followup for one macro, exactly as the server sent it: the lines in
 * workbook order, follow-up days ("—" when the workbook has none) and the
 * return-early text. `undefined` means the backend predates advice.
 */
export function AdviceList({ advice }: { advice: MacroAdvice | undefined }) {
  if (advice === undefined) {
    return <div className="text-xs text-muted-foreground">Not in this response (the backend predates advice).</div>;
  }
  return (
    <div className="space-y-2 text-xs">
      {advice.inherited_from && (
        <div className="text-muted-foreground">
          The workbook gives this macro the advice of{" "}
          <span className="font-mono">{advice.inherited_from.macro_id}</span>
          {advice.inherited_from.plan_advice_id ? ` (${advice.inherited_from.plan_advice_id})` : ""}.
        </div>
      )}
      {advice.items.length === 0 ? (
        <div className="text-muted-foreground">No advice in the workbook for this macro.</div>
      ) : (
        <ol className="list-decimal space-y-0.5 pl-5">
          {advice.items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ol>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <dt className="font-semibold">Follow-up (days)</dt>
        <dd>{show(advice.followup_days)}</dd>
        <dt className="font-semibold">Return early if</dt>
        <dd>{show(advice.return_early_if)}</dd>
        {advice.notes && (
          <>
            <dt className="font-semibold">Notes</dt>
            <dd>{advice.notes}</dd>
          </>
        )}
        {advice.plan_advice_id && (
          <>
            <dt className="font-semibold">Plan advice id</dt>
            <dd className="font-mono">{advice.plan_advice_id}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

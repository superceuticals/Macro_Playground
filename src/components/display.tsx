import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { Severity } from "@/lib/clinicalMacros.service";

/**
 * A value as the server sent it, or "—" when it is blank. Only null, undefined
 * and "" count as blank: a 0 is a value and is shown.
 */
export function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  return String(v);
}

export const SEVERITY_STYLES: Record<Severity, string> = {
  EMERGENCY:
    "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-100",
  URGENT:
    "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-100",
  ROUTINE: "border-border bg-muted/60 text-foreground",
};

const PILL_TONES = {
  red: "border-red-300 bg-red-100 text-red-800 dark:border-red-800 dark:bg-red-900/60 dark:text-red-100",
  amber:
    "border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-800 dark:bg-amber-900/60 dark:text-amber-100",
  green:
    "border-green-300 bg-green-100 text-green-800 dark:border-green-800 dark:bg-green-900/60 dark:text-green-100",
  blue: "border-blue-300 bg-blue-100 text-blue-800 dark:border-blue-800 dark:bg-blue-900/60 dark:text-blue-100",
  grey: "border-border bg-muted text-muted-foreground",
} as const;

export type PillTone = keyof typeof PILL_TONES;

export const severityTone = (s: Severity): PillTone =>
  s === "EMERGENCY" ? "red" : s === "URGENT" ? "amber" : "grey";

/** Small inline label: same shape as the UI kit's Badge, with status colours. */
export function Pill({
  tone = "grey",
  className,
  title,
  children,
}: {
  tone?: PillTone;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-4",
        PILL_TONES[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-2">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {children}
      </h2>
      {aside}
    </div>
  );
}

/** A plain bordered table, sized for dense debug data. */
export function DataTable({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-left text-xs">
        <thead className="bg-muted/60 text-muted-foreground">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-2 py-1.5 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">{children}</tbody>
      </table>
    </div>
  );
}

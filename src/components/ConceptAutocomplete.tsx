"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Input } from "./ui";
import {
  autocompleteConcepts,
  type ConceptOption,
} from "@/lib/clinicalMacros.service";

const DEBOUNCE_MS = 250;

/**
 * Concept search over GET /api/v1/enc/concepts/autocomplete. Each keystroke
 * aborts the request before it, so a slow answer for "fe" can never replace
 * the list for "fev".
 */
export function ConceptAutocomplete({ onPick }: { onPick: (c: ConceptOption) => void }) {
  const [q, setQ] = useState("");
  const [options, setOptions] = useState<ConceptOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setOptions([]);
      setError(null);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      const res = await autocompleteConcepts(query, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setLoading(false);
      if (res.error) {
        setError(res.msg);
        setOptions([]);
      } else {
        setError(null);
        setOptions(res.data);
        setActive(0);
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const pick = (c: ConceptOption) => {
    onPick(c);
    setQ("");
    setOptions([]);
    setOpen(false);
  };

  return (
    <div ref={boxRef} className="relative">
      <Input
        value={q}
        placeholder="Search concepts (e.g. fev)"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (!options.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, options.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(options[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {loading && (
        <Loader2 className="absolute right-3 top-3 h-4 w-4 animate-spin text-muted-foreground" />
      )}
      {open && q.trim() && (options.length > 0 || error || !loading) && (
        <div className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-md border bg-popover text-popover-foreground shadow-md">
          {error ? (
            <div className="p-2 text-xs text-red-600">{error}</div>
          ) : options.length === 0 ? (
            <div className="p-2 text-xs text-muted-foreground">{loading ? "Searching…" : "No concepts."}</div>
          ) : (
            options.map((c, i) => (
              <button
                key={c.concept_id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(c)}
                onMouseEnter={() => setActive(i)}
                className={`block w-full px-2 py-1.5 text-left text-sm ${i === active ? "bg-accent text-accent-foreground" : ""}`}
              >
                <span className="font-medium">{c.canonical_name}</span>
                {c.name_derived && <span className="ml-1 text-[10px] italic text-muted-foreground">derived name</span>}
                <span className="ml-2 font-mono text-[10px] text-muted-foreground">{c.concept_id}</span>
                <span className="ml-2 text-[10px] text-muted-foreground">{c.concept_type}</span>
                {c.matched_term && (
                  <span className="block text-[11px] text-muted-foreground">matched “{c.matched_term}”</span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

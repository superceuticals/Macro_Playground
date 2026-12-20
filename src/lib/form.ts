import type {
  Assertion,
  ExtractedConcept,
  MacroSuggestRequest,
  MacroSuggestResponse,
  StructuredConceptInput,
  Temporality,
} from "@/lib/clinicalMacros.service";

/** One picked concept row. Numbers stay as typed; the server validates them. */
export type ConceptRow = {
  concept_id: string;
  canonical_name: string;
  duration_days: string;
  assertion: Assertion;
  temporality: Temporality;
};

/** Everything on the form, as the inputs hold it (strings). */
export type MacroForm = {
  diagnosis_text: string;
  /** How long the disease has run, in days. Applied by a second call: see applyDurations. */
  diagnosis_duration_days: string;
  symptoms_text: string;
  /** How long the symptoms have run, in days. Applied by a second call: see applyDurations. */
  symptoms_duration_days: string;
  age_years: string;
  sex: "" | "male" | "female" | "other";
  temp_c: string;
  spo2: string;
  hr: string;
  rr: string;
  bp: string;
  concepts: ConceptRow[];
  top_k: string;
};

export const EMPTY_FORM: MacroForm = {
  diagnosis_text: "",
  diagnosis_duration_days: "",
  symptoms_text: "",
  symptoms_duration_days: "",
  age_years: "",
  sex: "",
  temp_c: "",
  spo2: "",
  hr: "",
  rr: "",
  bp: "",
  concepts: [],
  top_k: "5",
};

export type Preset = {
  key: string;
  label: string;
  /** What the team should see; shown under the buttons after a preset runs. */
  expect: string;
  form: MacroForm;
};

const preset = (over: Partial<MacroForm>): MacroForm => ({ ...EMPTY_FORM, ...over });

/** Manual test cases. Each one fills the form and runs it. */
export const PRESETS: Preset[] = [
  {
    key: "alias",
    label: "Alias match",
    expect: "ACUTE VIRAL FEBRILE ILLNESS (MACRO_0001) ranks first with an EXACT diagnosis match.",
    form: preset({ diagnosis_text: "viral fever" }),
  },
  {
    key: "redflag",
    label: "Red flag",
    expect:
      "Top red flag is Bleeding, EMERGENCY / REFER, plus a TEMP_C > 40 vital flag. At 40.5 the vital rule TEMP_C > 38 disqualifies ACUTE VIRAL FEBRILE ILLNESS and 10 other macros (VITAL_EXCLUDE).",
    form: preset({ symptoms_text: "high fever + bleeding", temp_c: "40.5" }),
  },
  {
    key: "exclude",
    label: "Exclude",
    expect: "MACRO_0001 is under Disqualified with reason EXCLUDE EVD_0012 (Ear pain).",
    form: preset({ symptoms_text: "fever, cough, ear pain" }),
  },
  {
    key: "negation",
    label: "Negation",
    expect: "MACRO_0001 is back in the suggestions; Ear pain is struck through (ABSENT).",
    form: preset({ symptoms_text: "fever, cough, no ear pain" }),
  },
  {
    key: "age25",
    label: "Age gate (25)",
    expect: "GOUT is disqualified with AGE_GATE.",
    form: preset({ symptoms_text: "big toe pain, swollen joints", age_years: "25" }),
  },
  {
    key: "age50",
    label: "Age gate (50)",
    expect: "GOUT is suggested.",
    form: preset({ symptoms_text: "big toe pain, swollen joints", age_years: "50" }),
  },
  {
    key: "pending",
    label: "Duration pending",
    expect: "No red flags; pending red flags show Fever > 7 Days.",
    form: preset({ symptoms_text: "fever" }),
  },
  {
    key: "duration",
    label: "Duration known",
    expect:
      "Symptoms duration 10 days is applied to Fever (2nd call): Fever > 7 Days fires as a red flag instead of pending, ACUTE VIRAL FEBRILE ILLNESS drops out (its required Fever < 7 Days is not met) and TONSILITIS ranks first.",
    form: preset({ symptoms_text: "fever", symptoms_duration_days: "10" }),
  },
];

/**
 * The request body for a form. Blank fields are left out; everything else is
 * sent as typed (the server accepts numeric strings and answers a bad value
 * with a 400 the page shows), so the page never second-guesses the input.
 */
export function buildPayload(form: MacroForm): MacroSuggestRequest {
  const payload: MacroSuggestRequest = {};
  const put = <K extends keyof MacroSuggestRequest>(key: K, value: MacroSuggestRequest[K]) => {
    payload[key] = value;
  };

  const diagnosis = form.diagnosis_text.trim();
  const symptoms = form.symptoms_text.trim();
  if (diagnosis) put("diagnosis_text", diagnosis);
  if (symptoms) put("symptoms_text", symptoms);

  const patient: NonNullable<MacroSuggestRequest["patient"]> = {};
  for (const key of ["age_years", "temp_c", "spo2", "hr", "rr"] as const) {
    const v = form[key].trim();
    if (v) patient[key] = v;
  }
  if (form.sex) patient.sex = form.sex;
  if (form.bp.trim()) patient.bp = form.bp.trim();
  if (Object.keys(patient).length) put("patient", patient);

  if (form.concepts.length) {
    put(
      "structured_concepts",
      form.concepts.map((c) => ({
        concept_id: c.concept_id,
        ...(c.duration_days.trim() ? { duration_days: c.duration_days.trim() } : {}),
        assertion: c.assertion,
        temporality: c.temporality,
      }))
    );
  }

  if (form.top_k.trim()) put("top_k", form.top_k.trim());
  return payload;
}

// ---------------------------------------------------------------------------
// Symptoms / disease duration
// ---------------------------------------------------------------------------

/**
 * The API has no field for "symptoms for N days". It reads a duration only from
 * the text ("fever x 3 days", which reaches just the clause it is in) or from a
 * structured concept's duration_days. So the page runs twice: the first call
 * finds the concepts in the text, the second sends those concepts back as
 * structured concepts carrying the typed duration.
 */
export type DurationField = "symptoms" | "diagnosis";

export type DurationOutcome = {
  concept_id: string;
  canonical_name: string;
  matched_text: string[];
  sources: ExtractedConcept["sources"];
  /** applied: sent with the typed duration. The others are left as the first call read them. */
  result: "applied" | "text_duration" | "absent" | "past" | "structured_row";
  duration_days: number | null;
  from: DurationField[];
};

export type DurationPlan = {
  /** The second request, or null when no concept takes a typed duration. */
  request: MacroSuggestRequest | null;
  outcomes: DurationOutcome[];
};

/** The typed duration as days, null when blank. Throws a readable error when not a number. */
export function parseDurationDays(raw: string, label: string): number | null {
  const v = raw.trim();
  if (!v) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 36500) {
    throw new Error(`${label} duration must be a number of days from 0 to 36500`);
  }
  return n;
}

/**
 * Which concepts from the first call get a typed duration, and the request that
 * sends them. A concept takes the symptoms duration if it came from the symptoms
 * text and the disease duration if it came from the diagnosis (the larger, if
 * both, as the engine itself does when merging). Left alone:
 *   - a duration the text already gave (it is more specific),
 *   - ABSENT concepts and PAST history (a duration means nothing for them),
 *   - concepts the doctor added as structured rows (their own row wins).
 * Assertion and temporality are copied as the first call read them.
 */
export function planDurations(
  base: MacroSuggestRequest,
  first: MacroSuggestResponse,
  symptomsDays: number | null,
  diagnosisDays: number | null
): DurationPlan {
  const outcomes: DurationOutcome[] = [];
  const added: StructuredConceptInput[] = [];
  if (symptomsDays === null && diagnosisDays === null) return { request: null, outcomes };

  const rows = new Set((base.structured_concepts ?? []).map((c) => c.concept_id));

  for (const c of first.extracted_concepts) {
    const from: DurationField[] = [];
    if (symptomsDays !== null && c.sources.includes("symptoms_text")) from.push("symptoms");
    if (diagnosisDays !== null && c.sources.includes("diagnosis_text")) from.push("diagnosis");
    if (!from.length) continue;

    const outcome = (result: DurationOutcome["result"], duration_days: number | null) =>
      outcomes.push({
        concept_id: c.concept_id,
        canonical_name: c.canonical_name,
        matched_text: c.matched_text,
        sources: c.sources,
        result,
        duration_days,
        from,
      });

    if (rows.has(c.concept_id)) outcome("structured_row", c.duration_days);
    else if (c.duration_days !== null) outcome("text_duration", c.duration_days);
    else if (c.assertion === "ABSENT") outcome("absent", null);
    else if (c.temporality === "PAST") outcome("past", null);
    else {
      const days = Math.max(
        ...from.map((f) => (f === "symptoms" ? (symptomsDays as number) : (diagnosisDays as number)))
      );
      outcome("applied", days);
      added.push({
        concept_id: c.concept_id,
        duration_days: days,
        assertion: c.assertion,
        temporality: c.temporality,
      });
    }
  }

  if (!added.length) return { request: null, outcomes };
  return {
    request: { ...base, structured_concepts: [...(base.structured_concepts ?? []), ...added] },
    outcomes,
  };
}

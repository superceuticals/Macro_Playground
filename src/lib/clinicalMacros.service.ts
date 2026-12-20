/**
 * Clinical macro suggestions: the backend engine that maps a doctor's input
 * (symptoms, diagnosis, vitals) onto the macros workbook and returns each
 * macro's medicines and red flags.
 *
 * Every function resolves rather than throws: `{ error: false, data }` on success,
 * `{ error: true, msg, status }` on failure.
 *
 * `data` is the decrypted response body exactly as the server sent it. Nothing
 * here renames, re-sorts or fills in clinical data: the page shows what the
 * engine returned, and blank doses stay blank.
 *
 * Backend: routes/clinicalMacros.js, controllers/micros/clinicalMacros.js.
 * Error handling follows SAASPanel's clinicalMemory.service.ts.
 */
import { isAxiosError } from "axios";
import API, { getAuthHeader, notifyUnauthorized } from "./api";
import { decryptIfEncrypted, encryptData, extractWireMessage } from "./crypto";

/** Backend routes (routes/clinicalMacros.js, mounted on /api/v1). Doctor/staff token. */
export const MACROS_SUGGEST = "/api/v1/enc/macros/suggest";
export const MACROS_CARD = "/api/v1/enc/macros";
export const CONCEPTS_AUTOCOMPLETE = "/api/v1/enc/concepts/autocomplete";

// ---------------------------------------------------------------------------
// Wire types
// ---------------------------------------------------------------------------

export type Assertion = "PRESENT" | "ABSENT" | "POSSIBLE";
export type Temporality = "CURRENT" | "PAST";
export type Severity = "EMERGENCY" | "URGENT" | "ROUTINE";
export type ActionType = "SHOW_WARNING" | "REFER";
export type MedLine = "FIRST_LINE" | "SECOND_LINE" | "OPTIONAL" | "UNSPECIFIED";
export type ConditionStatus = "NONE" | "MET" | "NOT_MET" | "UNKNOWN" | "UNEVALUATED";

export type MacroPatientInput = {
  age_years?: number | string;
  sex?: "male" | "female" | "other";
  temp_c?: number | string;
  spo2?: number | string;
  hr?: number | string;
  rr?: number | string;
  /** "120/80" */
  bp?: string;
};

export type StructuredConceptInput = {
  concept_id: string;
  duration_days?: number | string;
  assertion?: Assertion;
  temporality?: Temporality;
};

export type MacroSuggestRequest = {
  patient?: MacroPatientInput;
  diagnosis_text?: string;
  symptoms_text?: string;
  structured_concepts?: StructuredConceptInput[];
  /** 1 to the number of macros (41 in v1.1); the server defaults to 5. */
  top_k?: number | string;
};

export type DataVersion = { version: string; sha256: string };

export type ExtractedConcept = {
  concept_id: string;
  canonical_name: string;
  assertion: Assertion;
  temporality: Temporality;
  duration_days: number | null;
  sources: ("symptoms_text" | "diagnosis_text" | "structured_concepts")[];
  matched_text: string[];
  match_type: "exact" | "term_dictionary" | "fuzzy" | "structured";
  confidence: number;
};

export type RedFlagAction = {
  severity: Severity;
  action_type: ActionType;
  action_text: string;
  refer_to: string | null;
  redflag_ids: string[];
};

export type RedFlagGroup = {
  trigger_type: "CONCEPT" | "VITAL";
  severity: Severity;
  concept_id?: string;
  canonical_name?: string;
  condition?: string;
  /** e.g. "TEMP_C > 40" */
  vital?: string;
  observed?: number;
  actions: RedFlagAction[];
  macros: { macro_id: string; macro_name: string; redflag_id: string }[];
};

export type MacroRedFlag = {
  redflag_id: string;
  trigger_type: "CONCEPT" | "VITAL";
  severity: Severity;
  action_type: ActionType;
  action_text: string;
  refer_to?: string | null;
  concept_id?: string;
  canonical_name?: string;
  condition?: string;
  evidence_rule_id?: string;
  vital?: string;
  vital_rule_id?: string;
  observed?: number;
};

export type MedDrug = {
  drug_id: string;
  generic_name: string | null;
  label: string;
  label_derived: boolean;
};

/**
 * One plan-medication row. Many dose fields are null because the workbook
 * leaves them blank; they must be shown as blank, never filled in.
 *
 * The macro card (`fetchMacroCard`) sends the same row without the
 * patient-dependent fields (`present`, `condition_status`, `condition_detail`).
 */
export type Med = {
  plan_med_id: string;
  plan_med_id_synthesized: boolean;
  row_ref: string;
  line: MedLine | string;
  drugs: MedDrug[];
  dose_value: string | number | null;
  dosage_form: string | null;
  dose_unit: string | null;
  strength_per_volume: string | null;
  route: string | null;
  frequency: string | null;
  duration_days: number | string | null;
  notes: string | null;
  safety_rule_id: string | null;
  attached_concept: { concept_id: string; canonical_name: string; present?: boolean } | null;
  condition_for_use: string | null;
  condition_status?: ConditionStatus;
  condition_detail?: string | null;
};

export type MedicationsByLine = {
  FIRST_LINE: Med[];
  SECOND_LINE: Med[];
  OPTIONAL: Med[];
  UNSPECIFIED?: Med[];
};

export type RuleRef = {
  rule_id: string;
  role?: string;
  concept_id: string;
  canonical_name: string;
  condition: string;
  weight?: number;
};

export type MatchedRule = RuleRef & {
  role: "REQUIRED" | "SUPPORT";
  weight: number;
  duration_check: "MET" | "NA" | "UNVERIFIED";
  counted_weight: number;
};

/** A Vital_Rules row as the suggest response shows it, with the patient's value. */
export type VitalRuleResult = {
  vital_rule_id: string;
  role: string;
  vital_name: string;
  operator: string;
  threshold: number | null;
  threshold_low: number | null;
  threshold_high: number | null;
  /** "TEMP_C > 38", "TEMP_C between 36 and 38". */
  text: string;
  weight: number;
  /** The patient's value; null when the vital was not given. */
  observed?: number | null;
  /** Only on missing_required_vitals. */
  vital_check?: "NOT_PROVIDED" | "NOT_MET";
};

/** Plan_Advice_Followup for one macro, as written in the workbook. */
export type MacroAdvice = {
  plan_advice_id: string | null;
  items: string[];
  followup_days: number | null;
  return_early_if: string | null;
  notes: string | null;
  /** Set when the workbook says "same as N": the macro whose advice this is. */
  inherited_from: { macro_id: string; plan_advice_id: string | null } | null;
};

// The vital and advice fields are optional: a backend from before they were added
// (QA until it is deployed) leaves them out, and the page says so instead of failing.
export type MacroSuggestion = {
  macro_id: string;
  macro_name: string;
  specialty: string;
  match_score: number;
  score_breakdown: { evidence: number; vital_evidence?: number; diagnosis_boost: number };
  diagnosis_match: {
    type: "EXACT" | "FUZZY" | "PARTIAL";
    boost: number;
    matched_name: string;
    diagnosis_text: string;
  } | null;
  required: { matched: number; total: number };
  matched_rules: MatchedRule[];
  /** Vital_Rules REQUIRED / SUPPORT rows the patient's vitals met. */
  matched_vital_rules?: VitalRuleResult[];
  missing_required: RuleRef[];
  /** REQUIRED vital rows not met, or whose vital was not given. */
  missing_required_vitals?: VitalRuleResult[];
  /** Exclusions that would apply if the concept's duration matched. */
  unverified_exclusions: RuleRef[];
  red_flags: MacroRedFlag[];
  medications: MedicationsByLine;
  advice?: MacroAdvice;
};

export type DisqualifyReason = {
  type: "EXCLUDE" | "VITAL_EXCLUDE" | "AGE_GATE" | "SEX_GATE";
  rule_id?: string;
  /** VITAL_EXCLUDE: the Vital_Rules row, its text ("TEMP_C > 38") and the patient's value. */
  vital_rule_id?: string;
  text?: string;
  observed?: number | null;
  role?: string;
  concept_id?: string;
  canonical_name?: string;
  condition?: string;
  weight?: number;
  detail?: string;
};

export type DisqualifiedMacro = {
  macro_id: string;
  macro_name: string;
  reasons: DisqualifyReason[];
};

/** One vital the request gave, and every workbook threshold it crosses. */
export type VitalFinding = {
  vital_name: string;
  observed: number;
  /** Vital_Rules rows for this vital across enabled macros; 0 = the workbook has none. */
  rule_count: number;
  crossed: {
    role: string;
    text: string;
    macros: { macro_id: string; macro_name: string; vital_rule_id: string; weight: number }[];
  }[];
};

export type MacroSuggestResponse = {
  error: false;
  data_version: DataVersion;
  extracted_concepts: ExtractedConcept[];
  /** True when nothing but vitals matched, so macros were ranked on vital rules alone. */
  vitals_only?: boolean;
  /** Absent from a backend that predates it. */
  vital_findings?: VitalFinding[];
  /** Already sorted EMERGENCY → URGENT → ROUTINE by the server. */
  red_flags: RedFlagGroup[];
  /** Flags that would fire if a duration were known (e.g. "Fever > 7 Days"). */
  pending_red_flags: RedFlagGroup[];
  suggestions: MacroSuggestion[];
  disqualified: DisqualifiedMacro[];
};

export type EvidenceRule = {
  rule_id: string;
  role?: string;
  concept_id: string;
  canonical_name: string;
  condition: string;
  weight: number;
  source_field: string | null;
  assertion_required: string | null;
  temporality_required: string | null;
  min_age_years: number | null;
  max_age_years: number | null;
  sex_allowed: string | null;
};

export type VitalRule = {
  vital_rule_id: string;
  macro_id?: string;
  vital_name: string;
  operator: string;
  threshold_low: number | null;
  threshold_high: number | null;
  threshold: number | null;
  role: string;
  weight: number;
  text: string;
};

export type MacroCardResponse = {
  error: false;
  data_version: DataVersion;
  macro: {
    macro_id: string;
    macro_name: string;
    aliases: string[];
    specialty: string;
    enabled: boolean;
  };
  evidence_rules: {
    REQUIRED: EvidenceRule[];
    SUPPORT: EvidenceRule[];
    EXCLUDE: EvidenceRule[];
    RED_FLAG: EvidenceRule[];
  };
  vital_rules: VitalRule[];
  medications: MedicationsByLine;
  advice_followup?: MacroAdvice;
  red_flags: MacroRedFlag[];
};

export type ConceptOption = {
  concept_id: string;
  canonical_name: string;
  concept_type: string;
  name_derived: boolean;
  matched_term?: string;
};

export type AutocompleteResponse = {
  error: false;
  concepts: ConceptOption[];
};

export type MacroResult<T> =
  | { error: false; data: T }
  | { error: true; msg: string; status?: number };

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------

/** HTTP status of a failed call, or 0 when the request never got a response. */
function statusOf(err: unknown): number {
  return isAxiosError(err) ? err.response?.status ?? 0 : 0;
}

function errorMessage(err: unknown, fallback: string): string {
  if (isAxiosError(err)) {
    return (
      extractWireMessage(err.response?.data) ||
      err.response?.statusText ||
      err.message ||
      fallback
    );
  }
  return err instanceof Error ? err.message : fallback;
}

/**
 * A 400 from these routes comes back encrypted as `{ error: true, msg }`; a 401
 * or 403 from the auth middleware comes back as plaintext `{ message }`.
 * `decryptIfEncrypted` passes a plaintext body through, so one path reads both.
 * An undecryptable body (an HTML 502) falls back to the axios message.
 */
async function decryptedErrorMessage(err: unknown, fallback: string): Promise<string> {
  if (isAxiosError(err)) {
    const wire = err.response?.data;
    const decrypted = await decryptIfEncrypted<unknown>(wire).catch(() => wire);
    return extractWireMessage(decrypted) ?? errorMessage(err, fallback);
  }
  return errorMessage(err, fallback);
}

/** A failed call as `{ error, status, msg }`, with the server's message when it sent one. */
export async function failure(err: unknown, fallback: string) {
  return {
    error: true as const,
    status: statusOf(err),
    msg: await decryptedErrorMessage(err, fallback),
  };
}

/** A failed call made with the doctor's token: a 401 means the session is over. */
async function authedFailure(err: unknown, fallback: string) {
  const f = await failure(err, fallback);
  if (f.status === 401) notifyUnauthorized();
  return f;
}

const NO_TOKEN = { error: true as const, status: 401, msg: "Not signed in" };

type ErrorBody = { error?: boolean; msg?: string; message?: string };

// ---------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------

/** POST /api/v1/enc/macros/suggest: the ranked macros for one input. */
export async function suggestMacros(
  payload: MacroSuggestRequest
): Promise<MacroResult<MacroSuggestResponse>> {
  const auth = getAuthHeader();
  if (!auth) return NO_TOKEN;

  try {
    const res = await API.post<unknown>(MACROS_SUGGEST, await encryptData(payload), {
      headers: auth,
      timeout: 20_000,
    });
    const body = await decryptIfEncrypted<MacroSuggestResponse | ErrorBody>(res.data);
    if (body?.error) {
      const e = body as ErrorBody;
      return { error: true, status: res.status, msg: e.msg ?? e.message ?? "API returned error" };
    }
    return { error: false, data: body as MacroSuggestResponse };
  } catch (err: unknown) {
    return authedFailure(err, "Failed to get macro suggestions");
  }
}

/** GET /api/v1/enc/macros/:macro_id: the full card for one macro. */
export async function fetchMacroCard(
  macroId: string
): Promise<MacroResult<MacroCardResponse>> {
  const auth = getAuthHeader();
  if (!auth) return NO_TOKEN;

  try {
    const res = await API.get<unknown>(
      `${MACROS_CARD}/${encodeURIComponent(macroId)}`,
      { headers: auth, timeout: 15_000 }
    );
    const body = await decryptIfEncrypted<MacroCardResponse | ErrorBody>(res.data);
    if (body?.error) {
      const e = body as ErrorBody;
      return { error: true, status: res.status, msg: e.msg ?? e.message ?? "API returned error" };
    }
    return { error: false, data: body as MacroCardResponse };
  } catch (err: unknown) {
    return authedFailure(err, "Failed to load the macro");
  }
}

/**
 * GET /api/v1/enc/concepts/autocomplete?q=: up to 10 concepts. `q` travels in
 * the plain query string; only the response is encrypted. A blank query is
 * answered locally with an empty list, as the server would.
 */
export async function autocompleteConcepts(
  q: string,
  signal?: AbortSignal
): Promise<MacroResult<ConceptOption[]>> {
  const query = q.trim();
  if (!query) return { error: false, data: [] };

  const auth = getAuthHeader();
  if (!auth) return NO_TOKEN;

  try {
    const res = await API.get<unknown>(CONCEPTS_AUTOCOMPLETE, {
      headers: auth,
      params: { q: query },
      timeout: 10_000,
      signal,
    });
    const body = await decryptIfEncrypted<AutocompleteResponse | ErrorBody>(res.data);
    if (body?.error) {
      const e = body as ErrorBody;
      return { error: true, status: res.status, msg: e.msg ?? e.message ?? "API returned error" };
    }
    const concepts = (body as AutocompleteResponse).concepts;
    return { error: false, data: Array.isArray(concepts) ? concepts : [] };
  } catch (err: unknown) {
    return authedFailure(err, "Failed to search concepts");
  }
}

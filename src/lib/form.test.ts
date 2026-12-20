import { describe, expect, it } from "vitest";
import type { ExtractedConcept, MacroSuggestResponse } from "./clinicalMacros.service";
import { buildPayload, EMPTY_FORM, parseDurationDays, planDurations, PRESETS } from "./form";

describe("buildPayload", () => {
  it("leaves blank fields out and sends values as typed", () => {
    expect(buildPayload(EMPTY_FORM)).toEqual({ top_k: "5" });

    expect(
      buildPayload({
        ...EMPTY_FORM,
        diagnosis_text: "  viral fever ",
        temp_c: "40.5",
        sex: "female",
        bp: "120/80",
        concepts: [
          {
            concept_id: "FEVER WITH CHILLS_CPT",
            canonical_name: "Fever with chills",
            duration_days: "",
            assertion: "PRESENT",
            temporality: "CURRENT",
          },
          {
            concept_id: "SEIZURES_CPT",
            canonical_name: "Seizures",
            duration_days: "3",
            assertion: "ABSENT",
            temporality: "PAST",
          },
        ],
      })
    ).toEqual({
      diagnosis_text: "viral fever",
      patient: { temp_c: "40.5", sex: "female", bp: "120/80" },
      structured_concepts: [
        { concept_id: "FEVER WITH CHILLS_CPT", assertion: "PRESENT", temporality: "CURRENT" },
        { concept_id: "SEIZURES_CPT", duration_days: "3", assertion: "ABSENT", temporality: "PAST" },
      ],
      top_k: "5",
    });
  });

  it("builds the preset scenarios", () => {
    const byKey = Object.fromEntries(PRESETS.map((p) => [p.key, buildPayload(p.form)]));
    expect(byKey.alias).toEqual({ diagnosis_text: "viral fever", top_k: "5" });
    expect(byKey.redflag).toEqual({
      symptoms_text: "high fever + bleeding",
      patient: { temp_c: "40.5" },
      top_k: "5",
    });
    expect(byKey.age25.patient).toEqual({ age_years: "25" });
    expect(byKey.age50.patient).toEqual({ age_years: "50" });
  });
});

const concept = (over: Partial<ExtractedConcept>): ExtractedConcept => ({
  concept_id: "FEVER_CPT",
  canonical_name: "Fever",
  assertion: "PRESENT",
  temporality: "CURRENT",
  duration_days: null,
  sources: ["symptoms_text"],
  matched_text: ["fever"],
  match_type: "exact",
  confidence: 1,
  ...over,
});

const firstCall = (extracted_concepts: ExtractedConcept[]) =>
  ({ extracted_concepts }) as unknown as MacroSuggestResponse;

describe("parseDurationDays", () => {
  it("reads days, blank as null, and rejects junk", () => {
    expect(parseDurationDays(" 10 ", "Symptoms")).toBe(10);
    expect(parseDurationDays("", "Symptoms")).toBeNull();
    expect(() => parseDurationDays("ten", "Symptoms")).toThrow("Symptoms duration must be a number");
    expect(() => parseDurationDays("-1", "Disease")).toThrow("Disease duration");
  });
});

describe("planDurations", () => {
  const base = { symptoms_text: "fever, cough x 2 days, no ear pain, h/o seizures", top_k: "5" };

  it("applies the symptoms duration only to concepts with none of their own", () => {
    const plan = planDurations(
      base,
      firstCall([
        concept({}),
        concept({ concept_id: "COUGH_CPT", canonical_name: "Cough", duration_days: 2 }),
        concept({ concept_id: "EAR_PAIN_CPT", canonical_name: "Ear pain", assertion: "ABSENT" }),
        concept({ concept_id: "SEIZURES_CPT", canonical_name: "Seizures", temporality: "PAST" }),
      ]),
      10,
      null
    );

    expect(plan.request).toEqual({
      ...base,
      structured_concepts: [{ concept_id: "FEVER_CPT", duration_days: 10, assertion: "PRESENT", temporality: "CURRENT" }],
    });
    expect(plan.outcomes.map((o) => [o.concept_id, o.result])).toEqual([
      ["FEVER_CPT", "applied"],
      ["COUGH_CPT", "text_duration"],
      ["EAR_PAIN_CPT", "absent"],
      ["SEIZURES_CPT", "past"],
    ]);
  });

  it("applies the disease duration to diagnosis concepts, the larger when both apply", () => {
    const plan = planDurations(
      { diagnosis_text: "viral fever", symptoms_text: "fever, chills" },
      firstCall([
        concept({ sources: ["symptoms_text", "diagnosis_text"] }),
        concept({ concept_id: "CHILLS_CPT", canonical_name: "Chills", assertion: "POSSIBLE" }),
      ]),
      3,
      8
    );

    expect(plan.request?.structured_concepts).toEqual([
      { concept_id: "FEVER_CPT", duration_days: 8, assertion: "PRESENT", temporality: "CURRENT" },
      { concept_id: "CHILLS_CPT", duration_days: 3, assertion: "POSSIBLE", temporality: "CURRENT" },
    ]);
  });

  it("keeps the doctor's own structured rows and makes no second call when nothing applies", () => {
    const withRow = {
      symptoms_text: "fever",
      structured_concepts: [{ concept_id: "FEVER_CPT", duration_days: "2", assertion: "PRESENT" as const }],
    };
    const plan = planDurations(withRow, firstCall([concept({ sources: ["symptoms_text", "structured_concepts"] })]), 10, null);

    expect(plan.request).toBeNull();
    expect(plan.outcomes[0].result).toBe("structured_row");
    expect(planDurations(base, firstCall([concept({})]), null, null)).toEqual({ request: null, outcomes: [] });
  });
});

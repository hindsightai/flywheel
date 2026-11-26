import { describe, expect, it } from "vitest";
import { z } from "zod";
import { HypothesisAsked, NorthStarAsked } from "../../src/api/interactions";
import { EVIDENCE_KINDS, EVIDENCE_MAX, EVIDENCE_NOTE_MAX, HYPOTHESIS_STATUSES, HypothesisDecide, HypothesisEvidence, NorthStarSet } from "../../src/api/outcome";

/** The JSON schema of one field, so two copies of a rule compare as data. */
const fieldOf = (schema: z.ZodType) => z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });

/**
 * `interactions.ts` keeps its own copy of the rules of a held north star and a held decision on a hypothesis.
 * `outcome.ts` imports that file, so it cannot import these lists back. Each copy must match its source.
 */
describe("the asks a held request keeps", () => {
  it("a north star ask has the rules of NorthStarSet", () => {
    expect(fieldOf(NorthStarAsked.shape.statement)).toEqual(fieldOf(NorthStarSet.shape.statement));
    expect(fieldOf(NorthStarAsked.shape.measureKey)).toEqual(fieldOf(NorthStarSet.shape.measureKey));
    expect(fieldOf(NorthStarAsked.shape.doneValue)).toEqual(fieldOf(NorthStarSet.shape.doneValue.unwrap()));
  });

  it("a hypothesis ask has the statuses, the decision and the evidence of outcome.ts", () => {
    expect(HypothesisAsked.shape.status.options).toEqual([...HYPOTHESIS_STATUSES]);
    expect(fieldOf(HypothesisAsked.shape.decision.unwrap())).toEqual(fieldOf(HypothesisDecide.shape.decision.unwrap()));
    const evidence = HypothesisAsked.shape.evidence;
    expect(fieldOf(evidence)).toMatchObject({ maxItems: EVIDENCE_MAX });
    const link = evidence.element;
    expect(link.shape.kind.options).toEqual([...EVIDENCE_KINDS]);
    expect(fieldOf(link.shape.ref)).toEqual(fieldOf(HypothesisEvidence.shape.ref));
    expect(fieldOf(link.shape.note)).toMatchObject({ maxLength: EVIDENCE_NOTE_MAX });
  });
});

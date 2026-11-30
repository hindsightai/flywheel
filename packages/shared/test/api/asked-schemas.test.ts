import { describe, expect, it } from "vitest";
import { z } from "zod";
import { HypothesisAsked, NorthStarAsked } from "../../src/api/interactions";
import { EVIDENCE_KINDS, EVIDENCE_MAX, EVIDENCE_NOTE_MAX, HYPOTHESIS_STATUSES, HypothesisDecide, HypothesisEvidence } from "../../src/api/outcome";

/** The JSON schema of one field, so two copies of a rule compare as data. */
const fieldOf = (schema: z.ZodType) => z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });

/**
 * `interactions.ts` keeps its own copy of the rules of a held decision on a hypothesis. `outcome.ts` imports that
 * file, so it cannot import the list back. The copy must match its source. A north star takes its rules from
 * `domain/north-star.ts` in both files.
 */
describe("the asks a held request keeps", () => {
  it("a north star ask made before a north star had several measures reads as its one measure", () => {
    expect(NorthStarAsked.parse({ statement: "More views", measureKey: "views", doneValue: null })).toEqual({ statement: "More views", body: null, measureKeys: ["views"], doneValue: null });
    expect(NorthStarAsked.parse({ statement: "More views", body: "For buyers.", measureKeys: ["views", "watch-time"], doneValue: null }).measureKeys).toEqual(["views", "watch-time"]);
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

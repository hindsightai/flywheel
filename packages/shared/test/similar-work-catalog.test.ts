import { describe, expect, it } from "vitest";
import { findSolution } from "../src/solutions";

describe("past work suggestions", () => {
  it("identifies the unit for creative and tracked work without enabling export on install", () => {
    expect(findSolution("run-a-youtube-channel")?.similarWork).toMatchObject({ typeKey: "short-video", commitmentDecisionKey: "concept" });
    expect(findSolution("answer-support-tickets")?.similarWork).toMatchObject({ typeKey: "ticket", terminals: [{ stageKey: "resolved", outcome: "resolved" }] });
    expect(findSolution("order-to-cash")?.similarWork).toMatchObject({ mode: "exceptions", terminals: [{ evidence: "bank_confirmation" }] });
    expect(findSolution("start-from-nothing")?.similarWork).toBeUndefined();
  });
});

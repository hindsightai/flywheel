import { describe, expect, it } from "vitest";
import { classifyExecution, compatibleExecution, executionRecord } from "../../src/runtime/execution-policy";
import { systemPrompt } from "../../src/runtime/prompt/charter";
import type { PromptInput } from "../../src/runtime/prompt/types";

describe("run boundaries", () => {
  const direct = { directAssignment: true, assignmentMode: "delivery-v1" };
  const owner = classifyExecution(direct, undefined, false);
  const reviewing = {
    status: "reviewing", generation: 1, direction: "current", ownerRun: "original",
    corrections: 0, snapshot: "inventory", specRevisionId: "spec", inventory: [], reads: {},
  };
  const review = classifyExecution(direct, reviewing, true);
  const correction = classifyExecution(direct, { ...reviewing, status: "changes" }, true);

  it("preserves old skill selection without granting delivery tools", () => {
    expect(classifyExecution({ directAssignment: true }, undefined, false)).toEqual({ kind: "standard", skillMode: "legacy-direct" });
    expect(classifyExecution({}, undefined, false)).toEqual({ kind: "standard", skillMode: "standard" });
    expect(() => classifyExecution({ ...direct, assignmentMode: "future" }, undefined, false)).toThrow();
    expect(() => classifyExecution(direct, { status: "reviewing" }, true)).toThrow();
    expect(() => classifyExecution(direct, { ...reviewing, ownerRun: undefined }, true)).toThrow();
    expect(() => classifyExecution(direct, { ...reviewing, inventory: [null] }, true)).toThrow();
  });

  it("requires current direction and a compatible session even without a fresh wake flag", () => {
    expect(classifyExecution(direct, reviewing, false)).toMatchObject({ phase: "owner", generation: 1 });
    expect(review).toMatchObject({ phase: "deliveryReview" });
    expect(compatibleExecution(undefined, owner)).toBe(false);
    expect(compatibleExecution(executionRecord(owner, null), correction)).toBe(false);
    expect(compatibleExecution(executionRecord(review, null), correction)).toBe(false);
    expect(compatibleExecution(executionRecord(review, null), review)).toBe(false);
    expect(compatibleExecution(executionRecord(correction, "edited"), correction)).toBe(true);
  });

  it("keeps the full review block after a maximal editable charter", () => {
    const agent = { name: "Lee", title: "Editor", slug: "lee", charter: "a".repeat(20_000) };
    const prompt = systemPrompt({ agent, company: { name: "Team" }, execution: review } as PromptInput);
    expect(prompt).toContain("record_delivery_review");
    expect(prompt).not.toContain("request_delivery_review");
    expect(prompt).toContain("Honor existing approval rules.");
  });
});

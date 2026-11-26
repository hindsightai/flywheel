import { describe, expect, it } from "vitest";
import { RuleCreate, RuleProposal } from "../../src/api/rules";

describe("rule effect", () => {
  it("takes an allow rule that names a tool", () => {
    expect(RuleCreate.safeParse({ text: "The team may run code in Composio.", effect: "allow", tool: { applicationKey: "composio", connectionId: null, toolName: null } }).success).toBe(true);
  });
  it("refuses an allow rule with no tool", () => {
    expect(RuleCreate.safeParse({ text: "The team may run code.", effect: "allow" }).success).toBe(false);
  });
  it("refuses an allow rule with an act", () => {
    expect(RuleCreate.safeParse({ text: "x", effect: "allow", act: "delete_outside", tool: { applicationKey: "composio", connectionId: null, toolName: null } }).success).toBe(false);
  });
  it("refuses a hold rule with a tool", () => {
    expect(RuleCreate.safeParse({ text: "x", effect: "hold", tool: { applicationKey: "composio", connectionId: null, toolName: null } }).success).toBe(false);
  });
  it("treats a person's rule with no effect as a hold", () => {
    expect(RuleCreate.parse({ text: "Ask me first." }).effect).toBe("hold");
  });
  it("refuses a proposal with no effect", () => {
    expect(RuleProposal.safeParse({ text: "x", reason: "y" }).success).toBe(false);
  });
});

describe("a proposal with no effect", () => {
  it("says what the rule must say", () => {
    const result = RuleProposal.safeParse({ text: "x", reason: "y" });
    expect(result.error?.issues[0]?.message).toBe("Say what the rule does: effect hold or effect allow.");
  });
  it("gives the effect message when an allow proposal names no tool", () => {
    const result = RuleProposal.safeParse({ text: "x", reason: "y", effect: "allow" });
    expect(result.error?.issues[0]?.message).toBe("An allow rule names one tool and holds no act. A hold rule names no tool.");
  });
});

describe("a rule that holds a preview", () => {
  it("takes no time limit, because a preview waits for a person", () => {
    const result = RuleCreate.safeParse({ text: "Ask me to approve each preview.", act: "approve_preview", setting: { publishAfterHours: 24 } });
    expect(result.error?.issues[0]?.message).toBe("A preview waits for a person. It has no time limit.");
  });
  it("takes a sample", () => {
    expect(RuleCreate.safeParse({ text: "Ask me to approve each preview.", act: "approve_preview", setting: { sampleOneIn: 5 } }).success).toBe(true);
  });
  it("refuses a proposal with a time limit too", () => {
    expect(RuleProposal.safeParse({ text: "Ask me to approve each preview.", reason: "y", effect: "hold", act: "approve_preview", setting: { publishAfterHours: 24 } }).success).toBe(false);
  });
});

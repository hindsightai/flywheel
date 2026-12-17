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

import { ACT_KINDS, ActKind, RuleSetting, STANDARD_GUARDRAILS } from "./guardrails";

const BANNED = ["objective", "key result", "assumption", "org proposal", "workstream", "chief of staff", "company"];

describe("standard guardrails", () => {
  it("has six entries", () => {
    expect(STANDARD_GUARDRAILS).toHaveLength(6);
  });

  it("uses a valid act kind in each entry", () => {
    for (const g of STANDARD_GUARDRAILS) expect(ActKind.safeParse(g.act).success).toBe(true);
  });

  it("keeps each text under 20 words", () => {
    for (const g of STANDARD_GUARDRAILS) expect(g.text.split(/\s+/).length).toBeLessThan(20);
  });

  it("sets recipientsOver 10 on message-many", () => {
    const g = STANDARD_GUARDRAILS.find((x) => x.key === "message-many");
    expect(g?.setting).toEqual({ recipientsOver: 10 });
    expect(RuleSetting.safeParse(g?.setting).success).toBe(true);
  });

  it("uses no banned word", () => {
    for (const g of STANDARD_GUARDRAILS) {
      for (const word of BANNED) expect(g.text.toLowerCase()).not.toContain(word);
    }
  });

  it("has unique keys", () => {
    const keys = STANDARD_GUARDRAILS.map((g) => g.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("lists ten act kinds", () => {
    expect([...ACT_KINDS]).toEqual([
      "send_out_deliverable", "outside_tool_write", "message_many", "spend", "delete_outside",
      "account_change", "accept_terms", "new_kind_of_act", "hire_agent", "change_skill",
    ]);
  });

  /** Part C2: only the person adds a rule that holds a skill change. */
  it("has no guardrail that holds a skill change", () => {
    expect(STANDARD_GUARDRAILS.some((g) => g.act === "change_skill")).toBe(false);
  });

  it("rejects unknown setting keys", () => {
    expect(RuleSetting.safeParse({ sampleOneIn: 1 }).success).toBe(false);
    expect(RuleSetting.safeParse({ other: 1 }).success).toBe(false);
  });
});

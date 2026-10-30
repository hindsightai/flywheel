import { describe, expect, it } from "vitest";
import { modelForHire } from "./harness-model";

describe("the model a hire runs under a harness", () => {
  it("takes the person's pick over everything", () => {
    expect(modelForHire({ picked: "gpt-5.6-luna", role: "sonnet", known: ["gpt-5.6-sol", "gpt-5.6-luna"] })).toBe("gpt-5.6-luna");
  });
  it("keeps the role's model when the harness lists it", () => {
    expect(modelForHire({ picked: null, role: "sonnet", known: ["fable", "opus", "sonnet", "haiku"] })).toBe("sonnet");
  });
  it("drops the role's model when the harness lists models and this is not one of them", () => {
    expect(modelForHire({ picked: null, role: "sonnet", known: ["gpt-5.6-sol", "gpt-5.6-terra"] })).toBeNull();
  });
  /** fake, process and http list nothing. There is nothing to check the role's name against, so it stays. */
  it("keeps the role's model when the harness lists no models", () => {
    expect(modelForHire({ picked: null, role: "sonnet", known: [] })).toBe("sonnet");
  });
  it("answers null when the role names no model and nobody picked one", () => {
    expect(modelForHire({ picked: null, role: "", known: ["gpt-5.6-sol"] })).toBeNull();
  });
});

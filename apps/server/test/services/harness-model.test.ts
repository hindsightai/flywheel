import { describe, expect, it } from "vitest";
import { CODEX_DEFAULT_MODEL, CODEX_MODELS } from "../../src/adapters/codex-local/models";
import { modelForHire } from "../../src/services/harness-model";

describe("the model a hire runs under a harness", () => {
  it("takes the person's pick over everything", () => {
    expect(modelForHire({ picked: "gpt-5.6-luna", role: "sonnet", known: ["gpt-5.6-sol", "gpt-5.6-luna"], fallback: "gpt-5.6-terra" })).toBe("gpt-5.6-luna");
  });
  it("keeps the role's model when the harness lists it", () => {
    expect(modelForHire({ picked: null, role: "sonnet", known: ["fable", "opus", "sonnet", "haiku"], fallback: "sonnet" })).toBe("sonnet");
  });
  /** The screen names the harness default for this case, so the hire must run it. */
  it("takes the harness default when the harness lists models and the role's model is not one of them", () => {
    expect(modelForHire({ picked: null, role: "sonnet", known: ["gpt-5.6-sol", "gpt-5.6-terra"], fallback: "gpt-5.6-terra" })).toBe("gpt-5.6-terra");
  });
  it("answers null when the role's model is not listed and the harness has no default", () => {
    expect(modelForHire({ picked: null, role: "sonnet", known: ["gpt-5.6-sol", "gpt-5.6-terra"], fallback: null })).toBeNull();
  });
  /** fake, process and http list nothing. There is nothing to check the role's name against, so it stays. */
  it("keeps the role's model when the harness lists no models", () => {
    expect(modelForHire({ picked: null, role: "sonnet", known: [], fallback: null })).toBe("sonnet");
  });
  it("uses the CLI default for an empty discovered catalog and preserves a custom pick", () => {
    const empty = { role: "sonnet", known: [], discovered: true, fallback: null };
    expect(modelForHire({ ...empty, picked: null })).toBeNull();
    expect(modelForHire({ ...empty, picked: "custom" })).toBe("custom");
  });
  it("answers null when the role names no model and nobody picked one", () => {
    expect(modelForHire({ picked: null, role: "", known: ["gpt-5.6-sol"], fallback: "gpt-5.6-sol" })).toBeNull();
  });
  /** Task 8.1: a catalog install on Codex. Every role names opus or sonnet, and each gets gpt-6-astra. */
  it("gives every catalog role gpt-6-astra under Codex when nobody picked a model", () => {
    const known = CODEX_MODELS.map((m) => m.id);
    for (const role of ["opus", "sonnet"]) expect(modelForHire({ picked: null, role, known, fallback: CODEX_DEFAULT_MODEL })).toBe("gpt-6-astra");
  });
});

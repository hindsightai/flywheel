import { OnboardingRequest } from "./onboarding";

describe("OnboardingRequest", () => {
  it("accepts an empty body: onboarding asks the operator for nothing", () => {
    const parsed = OnboardingRequest.parse({});
    expect(parsed.harness).toBeUndefined();
    expect(parsed.ceoName).toBeUndefined();
  });

  it("carries the harness the wizard connected and the name it was given, trimmed", () => {
    const parsed = OnboardingRequest.parse({ harness: { kind: "claude_local", model: "sonnet" }, ceoName: "  Ada  " });
    expect(parsed).toEqual({ harness: { kind: "claude_local", model: "sonnet" }, ceoName: "Ada" });
  });

  it("takes any harness kind the registry might know and rejects an empty one", () => {
    // The kinds are the adapter registry's business, not the schema's: a test harness or a P4 adapter needs no schema change.
    expect(OnboardingRequest.safeParse({ harness: { kind: "fake" } }).success).toBe(true);
    expect(OnboardingRequest.safeParse({ harness: { kind: "" } }).success).toBe(false);
    expect(OnboardingRequest.safeParse({ harness: {} }).success).toBe(false);
  });
});

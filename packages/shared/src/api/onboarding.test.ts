import { OnboardingRequest, OnboardingResult } from "./onboarding";

describe("OnboardingRequest", () => {
  it("accepts an empty body: onboarding asks the operator for nothing", () => {
    const parsed = OnboardingRequest.parse({});
    expect(parsed.harness).toBeUndefined();
  });

  it("carries the harness the wizard connected, and nothing else: there is no name to give", () => {
    const parsed = OnboardingRequest.parse({ harness: { kind: "claude_local", model: "sonnet" }, ceoName: "Ada" });
    expect(parsed).toEqual({ harness: { kind: "claude_local", model: "sonnet" } });
  });

  it("takes any harness kind the registry might know and rejects an empty one", () => {
    // The kinds are the adapter registry's business, not the schema's: a test harness or a P4 adapter needs no schema change.
    expect(OnboardingRequest.safeParse({ harness: { kind: "fake" } }).success).toBe(true);
    expect(OnboardingRequest.safeParse({ harness: { kind: "" } }).success).toBe(false);
    expect(OnboardingRequest.safeParse({ harness: {} }).success).toBe(false);
  });
});

describe("OnboardingResult", () => {
  const id = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
  const agent = {
    id,
    companyId: id,
    slug: "chief",
    name: "Chief",
    role: "chief_of_staff",
    title: "Chief of Staff",
    charter: "# Chief of Staff of Acme",
    status: "active",
    pauseReason: null,
    reportsToAgentId: null,
    hiredByAgentId: null,
    hiredForProjectId: null,
    harness: null,
    abilities: { runsCommands: false, readsWeb: false, fetchesFiles: false },
  working: null,
    environmentId: null,
    heartbeat: { enabled: true, intervalSec: 0, wakeOnDemand: true, maxConcurrentRuns: 1, skipTimerWhenNoActionableWork: true, maxDailyRuns: null, maxDailyCostCents: null },
    runtime: { pausedAt: null, lastError: null, blockedReason: null, lastRunAt: null, nextCheckInAt: null, runningRuns: 0 },
    avatarSeed: id,
    createdAt: "2026-10-19T10:00:00.000Z",
    updatedAt: "2026-10-19T10:00:00.000Z",
  };

  it("is the Chief and her conversation, with the key on the 201 and without it on the repeat", () => {
    const apiKey = { id, agentId: id, name: "default", purpose: "standing", keyPrefix: "hos_ak_x", claims: [], createdAt: agent.createdAt, lastUsedAt: null, revokedAt: null, token: "hos_ak_x" };
    const first = OnboardingResult.safeParse({ changed: true, chief: { ...agent, apiKey }, conversationTaskId: id });
    expect(first.success).toBe(true);
    const repeat = OnboardingResult.safeParse({ changed: false, chief: agent, conversationTaskId: id });
    expect(repeat.success).toBe(true);
    expect(OnboardingResult.safeParse({ changed: true, conversationTaskId: id }).success).toBe(false);
  });
});

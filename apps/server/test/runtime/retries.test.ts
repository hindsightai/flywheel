import { planRetry, RETRY_DELAYS_MS } from "../../src/runtime/retries";

describe("planRetry", () => {
  const at = new Date("2026-10-19T12:00:00Z");
  it("waits 30 s, then 30 s, then is exhausted", () => {
    expect(RETRY_DELAYS_MS).toEqual([30_000, 30_000]);
    expect(planRetry({ failureCode: "provider_quota", attempt: 1, retryNotBefore: null, finishedAt: at, producedOutput: true })).toEqual({ retry: true, attempt: 2, at: new Date("2026-10-19T12:00:30Z") });
    expect(planRetry({ failureCode: "provider_quota", attempt: 2, retryNotBefore: null, finishedAt: at, producedOutput: true })).toEqual({ retry: true, attempt: 3, at: new Date("2026-10-19T12:00:30Z") });
    expect(planRetry({ failureCode: "provider_quota", attempt: 3, retryNotBefore: null, finishedAt: at, producedOutput: true })).toEqual({ retry: false, reason: "exhausted" });
  });
  it("honors a later retryNotBefore, never an earlier one", () => {
    expect(planRetry({ failureCode: "provider_quota", attempt: 1, retryNotBefore: new Date("2026-10-19T12:10:00Z"), finishedAt: at, producedOutput: true })).toMatchObject({ at: new Date("2026-10-19T12:10:00Z") });
    expect(planRetry({ failureCode: "provider_quota", attempt: 1, retryNotBefore: new Date("2026-10-19T11:00:00Z"), finishedAt: at, producedOutput: true })).toMatchObject({ at: new Date("2026-10-19T12:00:30Z") });
  });
  it("retries adapter_failed only when nothing was produced, never auth, configuration, setup_invalid, cancelled, max_turns", () => {
    expect(planRetry({ failureCode: "adapter_failed", attempt: 1, retryNotBefore: null, finishedAt: at, producedOutput: false }).retry).toBe(true);
    expect(planRetry({ failureCode: "adapter_failed", attempt: 1, retryNotBefore: null, finishedAt: at, producedOutput: true }).retry).toBe(false);
    for (const code of ["auth_required", "configuration", "model_access", "setup_invalid", "cancelled", "max_turns"] as const) expect(planRetry({ failureCode: code, attempt: 1, retryNotBefore: null, finishedAt: at, producedOutput: false }).retry).toBe(false);
    // A setup the provider refuses fails the same way on every attempt, so no attempt number ever makes it retryable.
    for (const attempt of [1, 2, 3]) expect(planRetry({ failureCode: "setup_invalid", attempt, retryNotBefore: null, finishedAt: at, producedOutput: false })).toEqual({ retry: false, reason: "not_retryable" });
    expect(planRetry({ failureCode: "orphaned", attempt: 2, retryNotBefore: null, finishedAt: at, producedOutput: false })).toEqual({ retry: false, reason: "orphan_once" });
  });

  it("does not retry a run that passed its role's limit, and still retries a finalization deadline", () => {
    expect(planRetry({ failureCode: "deadline", attempt: 1, retryNotBefore: null, finishedAt: at, producedOutput: true, limitHit: true })).toEqual({ retry: false, reason: "not_retryable" });
    expect(planRetry({ failureCode: "deadline", attempt: 1, retryNotBefore: null, finishedAt: at, producedOutput: true }).retry).toBe(true);
  });
});

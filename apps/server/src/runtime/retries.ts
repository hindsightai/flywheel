import type { FailureCode } from "@hindsight-os/shared";

/** Paperclip BOUNDED_TRANSIENT_HEARTBEAT_RETRY_DELAYS_MS (retries.ts:114-116): 30 s, 30 s, no jitter. */
export const RETRY_DELAYS_MS: readonly number[] = [30_000, 30_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

export type RetryPlan = { retry: true; attempt: number; at: Date } | { retry: false; reason: "exhausted" | "not_retryable" | "orphan_once" };

export function planRetry(input: { failureCode: FailureCode; attempt: number; retryNotBefore: Date | null; finishedAt: Date; producedOutput: boolean }): RetryPlan {
  const retryable =
    input.failureCode === "provider_quota" ||
    input.failureCode === "transient_upstream" ||
    // P4a: the place the run was given would not give it a lease. Retried like `transient_upstream` — two tries,
    // 30 s apart — because the stall sentence promises a retry, and a promise is only made while one is coming.
    input.failureCode === "environment_unavailable" ||
    input.failureCode === "deadline" ||
    input.failureCode === "watchdog_killed" ||
    input.failureCode === "orphaned" ||
    (input.failureCode === "adapter_failed" && !input.producedOutput);
  if (!retryable) return { retry: false, reason: "not_retryable" };
  if (input.failureCode === "orphaned" && input.attempt > 1) return { retry: false, reason: "orphan_once" }; // processLossRetryCount < 1
  const delay = RETRY_DELAYS_MS[input.attempt - 1];
  if (delay === undefined) return { retry: false, reason: "exhausted" };
  const computed = new Date(input.finishedAt.getTime() + delay);
  const at = input.retryNotBefore && input.retryNotBefore.getTime() > computed.getTime() ? input.retryNotBefore : computed;
  return { retry: true, attempt: input.attempt + 1, at };
}

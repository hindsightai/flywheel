import type { FailureCode } from "@hindsight-os/shared";

/** 30 s, 30 s, no jitter. */
export const RETRY_DELAYS_MS: readonly number[] = [30_000, 30_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

export type RetryPlan = { retry: true; attempt: number; at: Date } | { retry: false; reason: "exhausted" | "not_retryable" | "orphan_once" | "runtime_repeat" };

export function planRetry(input: { failureCode: FailureCode; attempt: number; retryNotBefore: Date | null; finishedAt: Date; producedOutput: boolean; limitHit?: boolean }): RetryPlan {
  // Media parity, Task B3: a run that passed its role's limit would pass it again. A finalization deadline still retries.
  if (input.limitHit) return { retry: false, reason: "not_retryable" };
  const retryable =
    input.failureCode === "provider_quota" ||
    input.failureCode === "transient_upstream" ||
    // P4a: the place the run was given would not give it a lease. Retried like `transient_upstream` — two tries,
    // 30 s apart — because the stall sentence promises a retry, and a promise is only made while one is coming.
    input.failureCode === "environment_unavailable" ||
    input.failureCode === "deadline" ||
    input.failureCode === "watchdog_killed" ||
    input.failureCode === "orphaned" ||
    // Part E, Task E2: a fault in the agent's own runtime. It is retried once, in a fresh run.
    input.failureCode === "runtime_fault" ||
    (input.failureCode === "adapter_failed" && !input.producedOutput);
  if (!retryable) return { retry: false, reason: "not_retryable" };
  if (input.failureCode === "orphaned" && input.attempt > 1) return { retry: false, reason: "orphan_once" }; // processLossRetryCount < 1
  // The same fault in the fresh run is the server's, and a third try would only fail the same way.
  if (input.failureCode === "runtime_fault" && input.attempt > 1) return { retry: false, reason: "runtime_repeat" };
  const delay = RETRY_DELAYS_MS[input.attempt - 1];
  if (delay === undefined) return { retry: false, reason: "exhausted" };
  const computed = new Date(input.finishedAt.getTime() + delay);
  const at = input.retryNotBefore && input.retryNotBefore.getTime() > computed.getTime() ? input.retryNotBefore : computed;
  return { retry: true, attempt: input.attempt + 1, at };
}

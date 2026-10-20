import { BlockedReasonCode, BLOCKED_REASON_CODES, BlockedReason, isNeedsYou } from "./blockers";

describe("BlockedReasonCode", () => {
  it("lists every runtime-only stall cause from the comparison table", () => {
    expect(BLOCKED_REASON_CODES).toEqual([
      "heartbeat_disabled",
      "nothing_actionable",
      "slot_full",
      "coalesced",
      "deferred",
      "throttled",
      "daily_run_cap",
      "daily_cost_cap",
      "agent_paused",
      "agent_error",
      "task_locked",
      "waiting_on_children",
      "dependency",
      "adapter_failed",
      "run_incomplete",
      "auth_required",
      "provider_quota",
      "inactivity",
      "deadline",
      "orphaned",
      "retry_exhausted",
      "completed_without_progress",
      "stranded",
      "agent_blocked",
      "admission_lock",
      "no_harness",
      "setup_invalid",
      "awaiting_reply",
      "setup_invalid_default",
      "upstream_error",
      "environment_unavailable",
      "stopped_inactive",
      "hire_pending_approval",
      "approval_pending",
      "question_pending",
      "confirmation_pending",
      "budget_hard_stop",
      "budget_would_exceed",
      "budget_unpriced",
      "supervisor_retried",
      "supervisor_retried_failed",
      "supervisor_reconciled",
      "supervisor_released",
      "supervisor_quota_cleared",
      "tool_approval_pending",
      "secret_proposal_pending",
    ]);
    expect(BlockedReasonCode.safeParse("budget").success).toBe(false);
  });

  it("isNeedsYou: operator-only causes, and inactivity only once it is critical", () => {
    const at = "2026-10-19T10:00:00.000Z";
    expect(isNeedsYou({ code: "agent_paused", params: {}, since: at })).toBe(true);
    expect(isNeedsYou({ code: "deferred", params: {}, since: at })).toBe(false);
    // The two halves of a failed run: one waits for its own retry, the other waits for the operator.
    expect(isNeedsYou({ code: "adapter_failed", params: {}, since: at })).toBe(false);
    expect(isNeedsYou({ code: "run_incomplete", params: {}, since: at })).toBe(true);
    // `admission_lock` is written only once the scheduler's claim attempts are spent, so it is always the operator's move; a
    // contended claim below that limit writes no reason at all rather than a waiting one.
    expect(isNeedsYou({ code: "admission_lock", params: { agent: "Writer", attempts: 3 }, since: at })).toBe(true);
    expect(isNeedsYou({ code: "inactivity", params: { level: "suspicious" }, since: at })).toBe(false);
    expect(isNeedsYou({ code: "inactivity", params: { level: "critical" }, since: at })).toBe(true);
    expect(isNeedsYou({ code: "hire_pending_approval", params: {}, since: at })).toBe(true);
    // P4a: the place the run was given did not answer, and the run retries. A stall sentence is a promise, so nothing
    // is owed by the operator until the chain is spent and `retry_exhausted` takes over.
    expect(isNeedsYou({ code: "environment_unavailable", params: {}, since: at })).toBe(false);
  });

  it("parses a reason with params and a since timestamp", () => {
    const parsed = BlockedReason.parse({ code: "dependency", params: { blocker: "ACME-3" }, since: "2026-10-19T10:00:00.000Z" });
    expect(parsed.params.blocker).toBe("ACME-3");
  });
});

import { HeartbeatPolicy, DEFAULT_HEARTBEAT_POLICY, WakeReason, RunStatus, RunListQuery, WakeupCreate, RunLogRange, runStartedBy } from "../../src/api/runtime";

describe("HeartbeatPolicy", () => {
  /** UX fixes, Task 10: work waited 33 to 52 minutes for a busy agent. The default is now five runs at a time. */
  it("fills the defaults: enabled, no timer, on demand, five runs at a time on different tasks, skip idle timers, no caps", () => {
    expect(HeartbeatPolicy.parse({})).toEqual(DEFAULT_HEARTBEAT_POLICY);
    expect(DEFAULT_HEARTBEAT_POLICY).toEqual({
      enabled: true,
      intervalSec: 0,
      wakeOnDemand: true,
      maxConcurrentRuns: 5,
      skipTimerWhenNoActionableWork: true,
      maxDailyRuns: null,
      maxDailyCostCents: null,
    });
  });
  it("rejects a negative interval and a zero concurrency", () => {
    expect(HeartbeatPolicy.safeParse({ intervalSec: -1 }).success).toBe(false);
    expect(HeartbeatPolicy.safeParse({ maxConcurrentRuns: 0 }).success).toBe(false);
  });
});

describe("wake and run enums", () => {
  it("has the wake reasons the runtime emits and the run lifecycle from the roadmap", () => {
    expect(WakeReason.options).toEqual([
      "assigned",
      "reassigned",
      "commented",
      "mentioned",
      "children_completed",
      "continuation",
      "dependency_cleared",
      "reopened",
      "cancelled",
      "approval_approved",
      "checked_out",
      "scheduled",
      "timer",
      "manual",
      "retry",
      "recovery",
      "question_answered",
      "supervision",
      "task_closed_by_other",
      "scheduled_start",
      "plan_ahead",
      "goal_ended",
      "strategy_review",
      "setup_change",
      "rule_made",
      "rule_changed",
      "rule_removed",
    ]);
    expect(RunStatus.options).toEqual(["queued", "running", "completed", "failed", "cancelled", "scheduled_retry"]);
  });
  it("defaults the wakeup body to a manual on-demand wake", () => {
    expect(WakeupCreate.parse({})).toEqual({ reason: "manual", taskId: null, payload: {}, idempotencyKey: null, forceFreshSession: false });
  });
  it("clamps run list and log range queries", () => {
    expect(RunListQuery.parse({}).limit).toBe(50);
    expect(RunListQuery.safeParse({ limit: 500 }).success).toBe(false);
    expect(RunLogRange.parse({})).toEqual({ offset: 0, limitBytes: 256000 });
    expect(RunLogRange.safeParse({ limitBytes: 2_000_000 }).success).toBe(false);
  });
});

describe("runStartedBy", () => {
  it("calls a run from a routine, a timer, a check-in or a scheduled wake automatic", () => {
    expect(runStartedBy("timer", false)).toBe("automatic");
    expect(runStartedBy("scheduled", false)).toBe("automatic");
    expect(runStartedBy("supervision", false)).toBe("automatic");
    expect(runStartedBy("assigned", true)).toBe("automatic");
  });

  it("calls a run from an assignment, a comment, a mention or a person asked", () => {
    for (const reason of ["assigned", "commented", "mentioned", "manual", "question_answered", "task_closed_by_other"] as const) expect(runStartedBy(reason, false)).toBe("asked");
  });
});

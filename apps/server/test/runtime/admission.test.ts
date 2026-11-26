import { DEFAULT_HEARTBEAT_POLICY } from "@hindsight-os/shared";
import { decideAdmission, usageRefusal, type AdmissionSnapshot } from "../../src/runtime/admission";

const base: AdmissionSnapshot = {
  agent: { id: "a", name: "Writer", status: "active", pausedAt: null, pauseReason: null, lastError: null, harness: { kind: "fake", config: {} }, heartbeat: { ...DEFAULT_HEARTBEAT_POLICY } },
  harnessConfigured: true,
  wake: { reason: "assigned", taskId: "t" },
  runningRuns: 0,
  runsToday: 0,
  costTodayCents: 0,
  budget: null,
  task: { id: "t", identifier: "ACME-1", status: "todo", assigneeAgentId: "a", authorAgentId: null, openBlockers: [], openChildren: 0, checkout: null, runningRunId: null, waitsForStage: false },
  noProgressStreak: 0,
  lastRunFinishedAt: null,
  now: new Date("2026-10-19T12:00:00Z"),
};

describe("decideAdmission", () => {
  it("admits a plain assignment", () => {
    expect(decideAdmission(base)).toEqual({ kind: "admit" });
  });
  it("keeps the wake pending while the slot is full, with slot_full", () => {
    expect(decideAdmission({ ...base, runningRuns: DEFAULT_HEARTBEAT_POLICY.maxConcurrentRuns - 1 })).toEqual({ kind: "admit" });
    expect(decideAdmission({ ...base, runningRuns: DEFAULT_HEARTBEAT_POLICY.maxConcurrentRuns })).toEqual({ kind: "refuse", code: "slot_full", params: { agent: "Writer" }, keep: true });
  });
  it("keeps a wake pending, silently, while a run is still on its task (a timed wake that came due mid-run)", () => {
    expect(decideAdmission({ ...base, wake: { reason: "scheduled", taskId: "t" }, task: { ...base.task!, runningRunId: "r1" } })).toEqual({ kind: "refuse", code: "deferred", params: { agent: "Writer" }, keep: true, silent: true });
  });
  it("refuses on the daily caps (UTC day), keeping the wake for tomorrow", () => {
    expect(decideAdmission({ ...base, agent: { ...base.agent, heartbeat: { ...base.agent.heartbeat, maxDailyRuns: 2 } }, runsToday: 2 })).toMatchObject({ kind: "refuse", code: "daily_run_cap", keep: true, params: { cap: 2 } });
    expect(decideAdmission({ ...base, agent: { ...base.agent, heartbeat: { ...base.agent.heartbeat, maxDailyCostCents: 500 } }, costTodayCents: 500 })).toMatchObject({ kind: "refuse", code: "daily_cost_cap", keep: true, params: { cap: 5 } });
  });
  it("admits a wake a person caused past both daily caps", () => {
    const capped = { ...base, agent: { ...base.agent, heartbeat: { ...base.agent.heartbeat, maxDailyRuns: 2, maxDailyCostCents: 500 } }, runsToday: 9, costTodayCents: 900 };
    for (const reason of ["commented", "mentioned", "question_answered", "manual"] as const) {
      expect(decideAdmission({ ...capped, wake: { reason, taskId: "t" } })).toEqual({ kind: "admit" });
    }
    // The agent's own clock still stops at the cap.
    expect(decideAdmission({ ...capped, wake: { reason: "timer", taskId: "t" } })).toMatchObject({ kind: "refuse", code: "daily_run_cap" });
    expect(decideAdmission({ ...capped, wake: { reason: "continuation", taskId: "t" } })).toMatchObject({ kind: "refuse", code: "daily_run_cap" });
  });
  it("still refuses a person's wake on the operator's budget policy", () => {
    const refused = decideAdmission({ ...base, wake: { reason: "commented", taskId: "t" }, agent: { ...base.agent, heartbeat: { ...base.agent.heartbeat, maxDailyCostCents: 100 } }, costTodayCents: 900, budget: { code: "budget_hard_stop", params: {}, retryAt: new Date("2026-11-01T00:00:00.000Z") } });
    expect(refused).toMatchObject({ kind: "refuse", code: "budget_hard_stop", keep: true, agentLevel: true });
  });
  it("drops a wake for a task checked out by another agent, naming the other agent", () => {
    expect(decideAdmission({ ...base, task: { ...base.task!, checkout: { agentId: "b", agentName: "Editor", forced: false } } })).toMatchObject({ kind: "refuse", code: "task_locked", params: { agent: "Writer", other: "Editor" }, keep: false });
  });
  it("drops a wake for a task with an open blocker, names it, and asks for the blocked status on an open task", () => {
    expect(decideAdmission({ ...base, task: { ...base.task!, openBlockers: ["ACME-9"] } })).toMatchObject({ kind: "refuse", code: "dependency", params: { blocker: "ACME-9" }, keep: false, setStatus: "blocked" });
    expect(decideAdmission({ ...base, task: { ...base.task!, status: "blocked", openBlockers: ["ACME-9"] } })).not.toHaveProperty("setStatus");
  });
  it("refuses an unconfigured harness with no_harness at agent level", () => {
    expect(decideAdmission({ ...base, harnessConfigured: false })).toMatchObject({ kind: "refuse", code: "no_harness", keep: false, agentLevel: true });
  });
  it("waits on open children for a children-gated reason only", () => {
    expect(decideAdmission({ ...base, wake: { reason: "continuation", taskId: "t" }, task: { ...base.task!, openChildren: 2 } })).toMatchObject({ kind: "refuse", code: "waiting_on_children", params: { count: 2 }, keep: false });
    expect(decideAdmission({ ...base, wake: { reason: "commented", taskId: "t" }, task: { ...base.task!, openChildren: 2 } })).toEqual({ kind: "admit" });
  });
  it("throttles a no-progress streak with a cooldown and reports when it ends; continuations and comments are never throttled", () => {
    const finished = new Date("2026-10-19T11:59:00Z");
    const r = decideAdmission({ ...base, noProgressStreak: 3, lastRunFinishedAt: finished });
    expect(r).toMatchObject({ kind: "refuse", code: "throttled", keep: true });
    if (r.kind === "refuse") expect(r.notBefore?.toISOString()).toBe("2026-10-19T12:03:00.000Z"); // 120 s × 2^(3-2) after the last run
    expect(decideAdmission({ ...base, noProgressStreak: 1, lastRunFinishedAt: finished })).toEqual({ kind: "admit" });
    expect(decideAdmission({ ...base, wake: { reason: "commented", taskId: "t" }, noProgressStreak: 5, lastRunFinishedAt: finished })).toEqual({ kind: "admit" });
    expect(decideAdmission({ ...base, wake: { reason: "continuation", taskId: "t" }, noProgressStreak: 2, lastRunFinishedAt: finished })).toEqual({ kind: "admit" });
  });
  /** PRD 4.4: a scheduled task is open and not started. The start wake comes when the server moves it to todo. */
  it("drops a task wake whose task is scheduled", () => {
    expect(decideAdmission({ ...base, task: { ...base.task!, status: "scheduled" } })).toEqual({ kind: "drop", why: "task_not_started" });
    expect(decideAdmission({ ...base, wake: { reason: "commented", taskId: "t" }, task: { ...base.task!, status: "scheduled" } })).toEqual({ kind: "drop", why: "task_not_started" });
  });
  /** Part E: an agent wrote the task for the next stage. Nothing runs on it until the work product enters that stage. */
  it("drops every wake of a task that waits for its stage", () => {
    const waiting = { ...base.task!, status: "backlog" as const, waitsForStage: true };
    for (const reason of ["assigned", "commented", "mentioned", "dependency_cleared"] as const) {
      expect(decideAdmission({ ...base, wake: { reason, taskId: "t" }, task: waiting }), reason).toEqual({ kind: "drop", why: "task_waits_for_stage" });
    }
    // A mention wakes an agent that does not hold the task. The wait still comes first.
    expect(decideAdmission({ ...base, wake: { reason: "mentioned", taskId: "t" }, task: { ...waiting, assigneeAgentId: "b" } })).toEqual({ kind: "drop", why: "task_waits_for_stage" });
  });
  it("admits a wake of a backlog task with no mark", () => {
    expect(decideAdmission({ ...base, task: { ...base.task!, status: "backlog" } })).toEqual({ kind: "admit" });
  });
  it("drops a task wake whose task is closed or reassigned", () => {
    expect(decideAdmission({ ...base, task: { ...base.task!, status: "done" } })).toEqual({ kind: "drop", why: "task_closed" });
    expect(decideAdmission({ ...base, task: { ...base.task!, assigneeAgentId: "b" } })).toEqual({ kind: "drop", why: "task_reassigned" });
  });
  /** Part 5, Task 5.3: the look-back runs on the done deliverable, for the agent that worked it or filed it. */
  it("admits a look-back on a done task for its assignee or its filer, and drops it for any other agent", () => {
    const lookBack = { ...base, wake: { reason: "look_back" as const, taskId: "t" } };
    expect(decideAdmission({ ...lookBack, task: { ...base.task!, status: "done" } })).toEqual({ kind: "admit" });
    expect(decideAdmission({ ...lookBack, task: { ...base.task!, status: "done", assigneeAgentId: null, authorAgentId: base.agent.id } })).toEqual({ kind: "admit" });
    expect(decideAdmission({ ...lookBack, task: { ...base.task!, status: "done", assigneeAgentId: "b", authorAgentId: "c" } })).toEqual({ kind: "drop", why: "task_reassigned" });
    expect(decideAdmission({ ...lookBack, task: { ...base.task!, status: "cancelled" } })).toEqual({ kind: "drop", why: "task_closed" });
  });
  /** Task L2: a stop cancels the task of the current version. The look-back on the stop runs on that task. */
  it("admits a look-back on a cancelled task when a person stopped or refused the work", () => {
    const lookBack = { ...base, wake: { reason: "look_back" as const, taskId: "t", endedEarly: true } };
    expect(decideAdmission({ ...lookBack, task: { ...base.task!, status: "cancelled" } })).toEqual({ kind: "admit" });
    expect(decideAdmission({ ...lookBack, task: { ...base.task!, status: "cancelled", assigneeAgentId: "b", authorAgentId: "c" } })).toEqual({ kind: "drop", why: "task_reassigned" });
  });
  it("does not admit a look-back on a task another agent has checked out", () => {
    const lookBack = { ...base, wake: { reason: "look_back" as const, taskId: "t" } };
    const reopened = { ...base.task!, status: "in_progress" as const, assigneeAgentId: "b", authorAgentId: base.agent.id, checkout: { agentId: "b", agentName: "Editor", forced: false } };
    expect(decideAdmission({ ...lookBack, task: reopened })).toMatchObject({ kind: "refuse", code: "task_locked", params: { agent: "Writer", other: "Editor" }, keep: false });
    expect(decideAdmission({ ...lookBack, task: { ...reopened, checkout: { agentId: base.agent.id, agentName: "Writer", forced: false } } })).toEqual({ kind: "admit" });
  });
  it("P7: a supervision wake is admitted with nothing actionable, and is not gated behind children", () => {
    // Pinned: the skip and the children gate are `timer`-only today; a later change must not quietly gate the supervisor.
    expect(decideAdmission({ ...base, wake: { reason: "supervision", taskId: null }, task: null, actionableTasks: 0 })).toEqual({ kind: "admit" });
    expect(decideAdmission({ ...base, wake: { reason: "supervision", taskId: "t" }, task: { ...base.task!, openChildren: 2 } })).toEqual({ kind: "admit" });
  });

  it("skips an idle timer when the policy says so and reports nothing_actionable on the agent", () => {
    expect(decideAdmission({ ...base, wake: { reason: "timer", taskId: null }, task: null, actionableTasks: 0 })).toMatchObject({ kind: "refuse", code: "nothing_actionable", keep: false, agentLevel: true });
    expect(decideAdmission({ ...base, wake: { reason: "timer", taskId: null }, task: null, actionableTasks: 1 })).toEqual({ kind: "admit" });
  });
  /**
   * A kept wake with no time on it is due for ever, and `claimDueWakes` takes the fifty oldest due wakes on
   * every tick. Fifty budget refusals sat at the head of the queue admitting nothing and hiding every wake
   * behind them: one company over its cap stopped every company on the instance, and a company created hours
   * later never ran its Chief at all. Every budget refusal carries the end of its own window.
   */
  it("answers a budget hard stop with budget_hard_stop, keeps the wake, and parks it until the window rolls", () => {
    const retryAt = new Date("2026-11-01T00:00:00.000Z");
    const decision = decideAdmission({ ...base, budget: { code: "budget_hard_stop", params: { scope: "Writer", window: "month" }, retryAt } });
    expect(decision).toEqual({ kind: "refuse", code: "budget_hard_stop", params: { agent: "Writer", scope: "Writer", window: "month" }, keep: true, agentLevel: true, notBefore: retryAt });
  });

  it("answers a reservation that would exceed the budget, and unpriced usage under block, each parked the same way", () => {
    const retryAt = new Date("2026-11-01T00:00:00.000Z");
    const wouldExceed = decideAdmission({ ...base, budget: { code: "budget_would_exceed", params: { scope: "Acme", window: "month" }, retryAt } });
    expect(wouldExceed).toMatchObject({ kind: "refuse", code: "budget_would_exceed", keep: true, agentLevel: true, notBefore: retryAt });
    expect(decideAdmission({ ...base, budget: { code: "budget_unpriced", params: { scope: "Acme", window: "month" }, retryAt } })).toMatchObject({
      kind: "refuse",
      code: "budget_unpriced",
      keep: true,
      notBefore: retryAt,
    });
  });

  it("an agent paused for budget answers budget_hard_stop, not agent_paused, and is parked too", () => {
    const paused = decideAdmission({ ...base, agent: { ...base.agent, status: "paused", pauseReason: "budget" } });
    expect(paused).toMatchObject({ code: "budget_hard_stop", keep: true, agentLevel: true });
    // Parked past the month it is counted in, so it cannot sit due at the head of the queue.
    expect(paused.kind === "refuse" && paused.notBefore && paused.notBefore.getTime() > base.now.getTime()).toBe(true);
    expect(decideAdmission({ ...base, agent: { ...base.agent, status: "paused", pauseReason: "manual" } })).toMatchObject({ code: "agent_paused", keep: false });
  });

  it("checks the daily cost cap before the budget, so the cap's sentence wins when both apply", () => {
    const both = decideAdmission({
      ...base,
      agent: { ...base.agent, heartbeat: { ...base.agent.heartbeat, maxDailyCostCents: 100 } },
      costTodayCents: 500,
      budget: { code: "budget_hard_stop", params: {}, retryAt: new Date("2026-11-01T00:00:00.000Z") },
    });
    expect(both.kind === "refuse" && both.code).toBe("daily_cost_cap");
  });

  it("drops a retired agent's wake and refuses a hire that is still waiting for the operator's approval", () => {
    expect(decideAdmission({ ...base, agent: { ...base.agent, status: "retired" } })).toEqual({ kind: "drop", why: "agent_gone" });
    // A pending hire is not gone: nothing retries on its own, and the task says what the operator has to do.
    expect(decideAdmission({ ...base, agent: { ...base.agent, status: "pending_approval" } })).toEqual({
      kind: "refuse",
      code: "hire_pending_approval",
      params: { agent: "Writer" },
      keep: false,
      agentLevel: true,
    });
  });
});
/**
 * An agent writes a task, assigns it to the Boss, and blocks its own work behind it. When the Boss answers, the
 * wake names the agent that wrote the task, and this used to drop it because the Boss is the assignee. On a live
 * company the Boss answered and four tasks stayed blocked for hours with nothing running.
 */
describe("an answer on a task a person owns", () => {
  const onBosssTask = { ...base, task: { ...base.task!, assigneeAgentId: null, authorAgentId: "a" } };

  it("reaches the agent that wrote the task", () => {
    expect(decideAdmission({ ...onBosssTask, wake: { reason: "commented", taskId: "t" } })).toMatchObject({ kind: "admit" });
  });

  it("still drops a wake on a task somebody else now owns", () => {
    expect(decideAdmission({ ...base, task: { ...base.task!, assigneeAgentId: "someone-else" }, wake: { reason: "commented", taskId: "t" } })).toMatchObject({ kind: "drop", why: "task_reassigned" });
    // Only a comment: a timer on a person's task is not this agent's to pick up.
    expect(decideAdmission({ ...onBosssTask, wake: { reason: "timer", taskId: "t" } })).toMatchObject({ kind: "drop", why: "task_reassigned" });
  });
});


describe("usageRefusal", () => {
  it("admits when the USAGE slot allows", () => {
    expect(usageRefusal({ allow: true }, "Writer")).toBeNull();
  });

  it("refuses with the slot's status and sentence, does not keep the wake, and stops the agent", () => {
    expect(usageRefusal({ allow: false, status: 402, message: "No credits left." }, "Writer")).toEqual({
      kind: "refuse",
      code: "usage_refused",
      params: { agent: "Writer", status: 402, message: "No credits left." },
      keep: false,
      agentLevel: true,
    });
  });
});

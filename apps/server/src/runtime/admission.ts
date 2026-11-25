import { utcWindow, type UsageVerdict, type AgentHarness, type BlockedReasonCode, type BlockedReasonParams, type HeartbeatPolicy, type TaskStatus, type WakeReason } from "@hindsight-os/shared";

export interface AdmissionSnapshot {
  /**
   * The instance is draining: running work finishes and nothing new starts. Checked before everything else,
   * because it is the only gate that is not about this agent, this task, or this budget — and refusing an
   * agent for being paused while the whole instance is stopping would be the wrong sentence.
   */
  instanceDraining?: boolean | undefined;
  agent: { id: string; name: string; status: string; pausedAt: Date | null; /** Why it is paused: the operator's hand, or a budget hard stop (which answers a different sentence). */ pauseReason: "manual" | "budget" | "supervisor" | null; lastError: string | null; harness: AgentHarness | null; heartbeat: HeartbeatPolicy };
  /** `registry.get(kind)?.isConfigured(config)`: a harness that cannot run yet refuses with no_harness. */
  harnessConfigured: boolean;
  /** `endedEarly`, Task L2: the look-back is on work a person stopped or refused. It runs on a cancelled task. */
  wake: { reason: WakeReason; taskId: string | null; endedEarly?: boolean | undefined };
  runningRuns: number;
  runsToday: number;
  costTodayCents: number;
  /** From `budgets.checkAdmission`: the first covering policy that refuses, or null. Loaded under the claim lock. */
  /** `retryAt` is the end of the window the policy counts in: when it is worth asking again without a raise. */
  budget: { code: Extract<BlockedReasonCode, "budget_hard_stop" | "budget_would_exceed" | "budget_unpriced">; params: BlockedReasonParams; retryAt: Date } | null;
  task: { id: string; identifier: string; status: TaskStatus; assigneeAgentId: string | null; /** The agent that wrote the task, when one did: a person's answer on it reaches them. */ authorAgentId: string | null; openBlockers: string[]; openChildren: number; checkout: { agentId: string; agentName: string; forced: boolean } | null; /** A queued or running run on the task (findRunningRunForTask). */ runningRunId: string | null; /** Part E: an agent wrote the task for the next stage, and it waits for that stage (`waitsForStage`). */ waitsForStage: boolean } | null;
  /** Timer wakes only: the count of tasks the agent can act on. */
  actionableTasks?: number | undefined;
  noProgressStreak: number;
  lastRunFinishedAt: Date | null;
  now: Date;
}

export type AdmissionDecision =
  | { kind: "admit" }
  | { kind: "refuse"; code: BlockedReasonCode; params: BlockedReasonParams; keep: boolean; notBefore?: Date; agentLevel?: boolean; /** Only the dependency gate moves the status (Decisions). */ setStatus?: "blocked"; /** No sentence on the task: the running run already explains it. */ silent?: boolean }
  | { kind: "drop"; why: "task_closed" | "task_not_started" | "task_waits_for_stage" | "task_reassigned" | "agent_gone" };

const CHILDREN_GATED: readonly WakeReason[] = ["continuation", "children_completed", "timer"];
/**
 * Wakes a person caused. They skip the agent's own daily caps.
 *
 * The caps exist for one failure: an agent on a timer, spending while nobody is there. The Chief's first company
 * cost $72 in seven hours of looking and finding nothing. They were never meant to stop an answer to somebody who
 * is sitting at the screen typing. A message that the product takes, stores and then never answers is worse than
 * one it refuses, so a comment, a mention, an answered question and a manual wake are admitted past the caps. The
 * money ceiling the operator set is the budget policy below, and that still refuses.
 */
const PERSON_WAKES: readonly WakeReason[] = ["commented", "mentioned", "question_answered", "manual"];
/** Continuations are capped at MAX_CONTINUATIONS by the executor, so they are never throttled (Decisions). */
const THROTTLED: readonly WakeReason[] = ["assigned", "retry"];
export const REWAKE_BASE_COOLDOWN_MS = 120_000;
export const REWAKE_MAX_COOLDOWN_MS = 30 * 60_000;
export const REWAKE_STREAK_THRESHOLD = 2;

export function rewakeCooldownMs(streak: number): number {
  return Math.min(REWAKE_BASE_COOLDOWN_MS * 2 ** Math.min(streak - REWAKE_STREAK_THRESHOLD, 16), REWAKE_MAX_COOLDOWN_MS);
}

/**
 * The gates, in order (enqueue checks → claim checks → slot), pure over a snapshot
 * the scheduler loads under its claim lock. `keep: true` leaves the wake pending for a later tick.
 */
export function decideAdmission(s: AdmissionSnapshot): AdmissionDecision {
  const agentParams = { agent: s.agent.name };
  if (s.agent.status === "retired") return { kind: "drop", why: "agent_gone" };
  /**
   * First, kept, and silent — with no `agentLevel` either, which is the part worth saying out loud.
   *
   * A drain is one central decision. Writing "the instance is draining" onto every open task and every agent
   * in every company would be a hundred sentences about one fact, and then a hundred stale sentences to clear
   * when it ends. The lifecycle page states it once, where somebody can act on it. The wake is kept, so when
   * the drain stops the work resumes with nothing to undo.
   */
  if (s.instanceDraining) return { kind: "refuse", code: "instance_draining", params: agentParams, keep: true, silent: true };
  // A hire the operator has not answered yet: nothing runs for it, and the task says whose move it is.
  if (s.agent.status === "pending_approval") return { kind: "refuse", code: "hire_pending_approval", params: agentParams, keep: false, agentLevel: true };
  if (s.agent.status === "paused" || s.agent.pausedAt) {
    // A budget hard stop reads as a budget stop, with the two buttons the incident offers, not as "resume the agent".
    // Same fault, same fix: kept, but not due again until the month it is counted in has rolled.
    if (s.agent.pauseReason === "budget")
      return { kind: "refuse", code: "budget_hard_stop", params: { ...agentParams, scope: s.agent.name, window: "month" }, keep: true, agentLevel: true, notBefore: utcWindow("month", s.now).end };
    return { kind: "refuse", code: "agent_paused", params: agentParams, keep: false, agentLevel: true };
  }
  if (s.agent.lastError) {
    return { kind: "refuse", code: "agent_error", params: { ...agentParams, detail: s.agent.lastError }, keep: false, agentLevel: true };
  }
  if (s.wake.reason === "timer" && !s.agent.heartbeat.enabled) return { kind: "refuse", code: "heartbeat_disabled", params: agentParams, keep: false, agentLevel: true };

  if (!s.harnessConfigured) {
    return { kind: "refuse", code: "no_harness", params: agentParams, keep: false, agentLevel: true };
  }
  if (s.task && s.wake.reason === "look_back") {
    /*
     * Part 5: the look-back runs on a closed task. That is its point: the deliverable is done, and the agent says
     * what went wrong on it. The agent that worked it or filed it looks back. Any other agent's wake is stale.
     */
    // Task L2: a stop or a refusal can cancel the task of the current version. The look-back on it still runs.
    if (s.task.status === "cancelled" && s.wake.endedEarly !== true) return { kind: "drop", why: "task_closed" };
    if (s.task.assigneeAgentId !== s.agent.id && s.task.authorAgentId !== s.agent.id) return { kind: "drop", why: "task_reassigned" };
    if (s.task.runningRunId) return { kind: "refuse", code: "deferred", params: agentParams, keep: true, silent: true };
    // A task reopened and checked out by another agent is that agent's work now. The look-back does not run on it.
    if (s.task.checkout && s.task.checkout.agentId !== s.agent.id) return { kind: "refuse", code: "task_locked", params: { ...agentParams, other: s.task.checkout.agentName }, keep: false };
  } else if (s.task) {
    if (s.task.status === "done" || s.task.status === "cancelled") return { kind: "drop", why: "task_closed" };
    // PRD 4.4: a scheduled task is open and not started. The server moves it to todo at its start, and wakes its agent then.
    if (s.task.status === "scheduled") return { kind: "drop", why: "task_not_started" };
    // Part E: a task written for the next stage starts when the work product enters that stage. Entry wakes its agent then.
    if (s.task.waitsForStage) return { kind: "drop", why: "task_waits_for_stage" };
    /*
     * The answer on a person's task reaches the agent that asked for it.
     *
     * A wake on a task somebody else now owns is stale, and dropping it is right. A task a person owns is a
     * different thing: an agent writes it, assigns it to the Boss, and blocks its own work behind it. When the
     * Boss answers, the wake names the agent that wrote the task, and this dropped it because the Boss is the
     * assignee. On a live company the Boss answered and four tasks stayed blocked for hours with nothing running.
     */
    const answeredOnAPersonsTask = s.task.assigneeAgentId === null && s.task.authorAgentId === s.agent.id && s.wake.reason === "commented";
    if (s.task.assigneeAgentId !== s.agent.id && !answeredOnAPersonsTask) return { kind: "drop", why: "task_reassigned" };
    // A timed wake (schedule_wake) is not deferred at enqueue; when it comes due while a run is still on the task it waits for
    // that run to end (the finalizer's kick claims it), without a sentence and without starting a second run on the same task.
    if (s.task.runningRunId) return { kind: "refuse", code: "deferred", params: agentParams, keep: true, silent: true };
    if (s.task.checkout && s.task.checkout.agentId !== s.agent.id) return { kind: "refuse", code: "task_locked", params: { ...agentParams, other: s.task.checkout.agentName }, keep: false };
    if (s.task.openBlockers.length > 0) {
      // Open blockers move an open task to `blocked`; an already-blocked task keeps its status.
      const open = s.task.status === "todo" || s.task.status === "in_progress";
      return { kind: "refuse", code: "dependency", params: { ...agentParams, blocker: s.task.openBlockers.join(", ") }, keep: false, ...(open ? { setStatus: "blocked" as const } : {}) };
    }
    if (CHILDREN_GATED.includes(s.wake.reason) && s.task.openChildren > 0) return { kind: "refuse", code: "waiting_on_children", params: { ...agentParams, count: s.task.openChildren }, keep: false };
  } else if (s.wake.reason === "timer" && s.agent.heartbeat.skipTimerWhenNoActionableWork && (s.actionableTasks ?? 0) === 0) {
    return { kind: "refuse", code: "nothing_actionable", params: agentParams, keep: false, agentLevel: true };
  }

  const policy = s.agent.heartbeat;
  const byPerson = PERSON_WAKES.includes(s.wake.reason);
  // The cap goes into the sentence. "stopped by the daily cost cap of the Safety Researcher" named no number and no
  // page, on a company whose budget was thousands: the Boss read it as a limit he had never set and could not find.
  if (!byPerson && policy.maxDailyRuns !== null && s.runsToday >= policy.maxDailyRuns) return { kind: "refuse", code: "daily_run_cap", params: { ...agentParams, cap: policy.maxDailyRuns }, keep: true, agentLevel: true };
  if (!byPerson && policy.maxDailyCostCents !== null && s.costTodayCents >= policy.maxDailyCostCents) return { kind: "refuse", code: "daily_cost_cap", params: { ...agentParams, cap: policy.maxDailyCostCents / 100 }, keep: true, agentLevel: true };
  // The caps are the agent's own policy and are checked first, so their sentence wins when both apply.
  /*
   * A budget refusal keeps its wake and waits for the window to roll.
   *
   * It used to keep the wake with no time on it, so the wake stayed due for ever. `claimDueWakes` takes the
   * fifty oldest due wakes on every tick, so fifty of these sat at the head of the queue admitting nothing and
   * hiding every wake behind them: one company over its cap stopped every company on the instance, and a brand
   * new company's Chief never ran. Resolving the incident clears `notBefore`, so a raise still takes effect at
   * once rather than at the window's end.
   */
  if (s.budget) return { kind: "refuse", code: s.budget.code, params: { ...agentParams, ...s.budget.params }, keep: true, agentLevel: true, notBefore: s.budget.retryAt };

  if (s.task && THROTTLED.includes(s.wake.reason) && s.noProgressStreak >= REWAKE_STREAK_THRESHOLD && s.lastRunFinishedAt) {
    const until = new Date(s.lastRunFinishedAt.getTime() + rewakeCooldownMs(s.noProgressStreak));
    if (until.getTime() > s.now.getTime()) return { kind: "refuse", code: "throttled", params: { ...agentParams, retryAt: until.toISOString() }, keep: true, notBefore: until };
  }

  if (policy.maxConcurrentRuns - s.runningRuns <= 0) return { kind: "refuse", code: "slot_full", params: agentParams, keep: true };
  return { kind: "admit" };
}

/**
 * Task 7.1: the USAGE slot's answer as an admission decision. Null means the run may start.
 *
 * A refusal stops the agent and puts the slot's sentence on the task, as a budget stop does. The wake is not
 * kept: a kept wake would ask the slot again on every tick. The person's next comment or wake asks again.
 */
export function usageRefusal(verdict: UsageVerdict, agentName: string): AdmissionDecision | null {
  if (verdict.allow) return null;
  return { kind: "refuse", code: "usage_refused", params: { agent: agentName, status: verdict.status, message: verdict.message }, keep: false, agentLevel: true };
}

import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * P7 slice one. Every stall cause the P2 runtime can produce, one code each, mapped to one plain sentence
 * in apps/web/src/messages/en.json under `blocked.<code>` (a web test asserts the catalog and the messages agree).
 * Comparison table rows with no P2 counterpart (budgets, approvals, questions, workspaces, sandboxes,
 * connections, chat bindings, scheduler drain) are added by the sub-project that produces them.
 */
export const BLOCKED_REASON_CODES = [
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
  /**
   * A restart stopped the run, twice. An orphan is retried once (`processLossRetryCount < 1`), so the second one
   * ends the chain and the task stops.
   *
   * Its own code because `retry_exhausted` said the wrong thing about it: "{agent} failed 2 times in a row…
   * change its setup". The agent did not fail and its setup is not the reason. On Harbourline Safety five tasks
   * carried that sentence at once and sent the Boss to five agent pages with nothing on them to change. A stall
   * sentence that names the wrong cause sends whoever reads it to the wrong place.
   */
  "restart_stopped",
  "completed_without_progress",
  "stranded",
  "agent_blocked",
  "admission_lock",
  "no_harness",
  "setup_invalid",
  /**
   * P6b W2. The instance is draining: running work finishes, nothing new is admitted. Not an agent's fault
   * and not a task's, which is why it is kept and silent — the wake waits for the drain to end rather than
   * writing a sentence on every task in the instance about a decision somebody made once, centrally.
   */
  "instance_draining",
  /**
   * The run moved the work and then stopped, and nothing is scheduled to pick it up: the task is still open, still
   * assigned to the agent that just ran, with no wake queued and nothing pending. Whatever the agent meant, the next
   * thing that happens here is the operator's doing.
   *
   * This is the failure the product exists to remove, and it was found by walking it: a brand new company's first
   * task sat "In progress" with no sentence at all, because the CEO had asked its question in a comment instead of
   * through the question tool. Nothing was wrong by any measure the runtime had, so nothing was said — which is
   * exactly how it feels to be left guessing whether a task is waiting on you.
   *
   * Deliberately not an operator-owed code: it is not a question anyone must answer, it is the absence of anything
   * scheduled. So it clears the moment a wake is admitted or the work moves, rather than outliving its own truth.
   */
  "awaiting_reply",
  /**
   * The same refusal as `setup_invalid`, for an agent whose harness settings are empty: the value the coding tool
   * rejected was not chosen here, so it came from the tool's own defaults. It is a separate code rather than a
   * parameter because the sentence renderer substitutes placeholders and does not choose between clauses, and
   * because the two ask the operator for different things — change what is set, or set something at all.
   *
   * It exists because of a real morning. A first run died on a model nothing in Hindsight OS had chosen, and the
   * sentence sent the operator to an agent page whose Model field was empty. The leak that put the value there is
   * closed (see --ignore-user-config in the codex adapter), but a coding tool's own default can still be refused,
   * and when it is, "change its setup" names nothing the operator can see.
   */
  "setup_invalid_default",
  "upstream_error",
  /**
   * P4a: the environment the run was given would not give it a place to work. Deliberately not in `NEEDS_YOU_CODES`:
   * the run retries and the sentence says when, and a stall sentence is a promise. Once the chain is spent,
   * `retry_exhausted` takes over and that one is the operator's.
   */
  "environment_unavailable",
  /**
   * Part E, Task E2: a fault in the agent's own runtime stopped the run, such as a failed file write or a shell that
   * could not start. The task waits on the system. Deliberately not in `NEEDS_YOU_CODES`: the person cannot fix it,
   * and the server shows the problem where it shows its own health.
   */
  "runtime_fault",
  /** The task names a repository, and the agent's environment is not `local`. The person changes the environment. */
  "coding_needs_local",
  /** The task names a repository and has no work product. The person or the lead puts it on one. */
  "coding_needs_work_product",
  /** The work product's clone holds another repository than the task names. A person checks the task. */
  "coding_other_repository",
  "stopped_inactive",
  /** P1: the agent is a hire waiting in the operator's inbox, so nothing can run for it yet. */
  "hire_pending_approval",
  // P3 governance (the operator's), budgets, and the supervisor's own "what it did" codes
  "approval_pending",
  "question_pending",
  "confirmation_pending",
  "budget_hard_stop",
  "budget_would_exceed",
  "budget_unpriced",
  /** Task 7.1: the USAGE slot refused the run. `params.status` is its HTTP status and `params.message` its sentence. */
  "usage_refused",
  "supervisor_retried",
  "supervisor_retried_failed",
  "supervisor_reconciled",
  "supervisor_released",
  "supervisor_quota_cleared",
  // P5a: the two tool-layer stalls, both of which only the operator can clear.
  "tool_approval_pending",
  "secret_proposal_pending",
  /** P7: the supervisor agent looked and wrote one sentence (`params.summary`, its own words); a person decides what next. */
  "supervisor_finding",
  /** P7: the supervisor agent has been woken for this task and has not spoken yet. */
  "supervisor_paged",
] as const;

export const BlockedReasonCode = z.enum(BLOCKED_REASON_CODES);

/**
 * Causes only the operator can clear; they form the inbox's "Needs you" group. `inactivity` joins once the watchdog is critical.
 * P3's four `supervisor_*` "did it" codes stay out: the system handled them, and nothing is asked of the operator.
 */
export const NEEDS_YOU_CODES: readonly BlockedReasonCode[] = [
  "agent_paused", "agent_error", "auth_required", "heartbeat_disabled", "retry_exhausted", "restart_stopped", "run_incomplete", "coding_needs_local", "coding_needs_work_product", "coding_other_repository", "stranded", "agent_blocked", "no_harness", "setup_invalid", "setup_invalid_default", "awaiting_reply", "daily_run_cap", "daily_cost_cap", "task_locked", "admission_lock", "hire_pending_approval",
  "approval_pending", "question_pending", "confirmation_pending", "budget_hard_stop", "budget_would_exceed", "budget_unpriced", "usage_refused", "supervisor_retried_failed",
  "tool_approval_pending", "secret_proposal_pending",
  "supervisor_finding",
];

/** The codes that only say a request on this task waits on a person. The task shows the request, so the sentence repeats it. */
const REQUEST_WAIT_CODES: readonly BlockedReasonCode[] = ["approval_pending", "question_pending", "confirmation_pending", "tool_approval_pending"];
export const isRequestWait = (code: BlockedReasonCode): boolean => REQUEST_WAIT_CODES.includes(code);

/**
 * The codes of a normal wait: a person has a request, or the work waits its turn. Nothing failed.
 * Every other code keeps the sentence that says the work could not continue.
 */
const NORMAL_WAIT_CODES: readonly BlockedReasonCode[] = [...REQUEST_WAIT_CODES, "secret_proposal_pending", "hire_pending_approval", "awaiting_reply", "dependency", "waiting_on_children", "slot_full", "coalesced", "deferred", "nothing_actionable", "instance_draining", "supervisor_paged"];
export const isNormalWait = (code: BlockedReasonCode): boolean => NORMAL_WAIT_CODES.includes(code);

export function isNeedsYou(reason: { code: BlockedReasonCode; params: Record<string, string | number>; since?: string | undefined }): boolean {
  if (reason.code === "inactivity") return reason.params.level === "critical";
  return NEEDS_YOU_CODES.includes(reason.code);
}
export type BlockedReasonCode = z.infer<typeof BlockedReasonCode>;

/** Params are the sentence's placeholders: agent, task, blocker, count, detail, minutes, attempt, max, retryAt, other, harness, environment, title, scope, window, days. */
export const BlockedReasonParams = z.record(z.string(), z.union([z.string(), z.number()]));
export type BlockedReasonParams = z.infer<typeof BlockedReasonParams>;

export const BlockedReason = z
  .object({ code: BlockedReasonCode, params: BlockedReasonParams.default({}), since: z.iso.datetime() })
  .meta({ id: "BlockedReason" });
export type BlockedReason = z.infer<typeof BlockedReason>;

/** The history P7 learns from: one row per set, resolved when cleared. */
export const TaskBlocker = z
  .object({
    id: Id,
    companyId: Id,
    taskId: Id,
    cause: BlockedReasonCode,
    params: BlockedReasonParams,
    runId: Id.nullable(),
    wakeId: Id.nullable(),
    since: z.iso.datetime(),
    resolvedAt: z.iso.datetime().nullable(),
    resolvedBy: z.enum(["wake_admitted", "run_advanced", "operator", "superseded", "supervisor"]).nullable(),
  })
  .meta({ id: "TaskBlocker" });
export type TaskBlocker = z.infer<typeof TaskBlocker>;

export const TaskBlockerList = z.object({ items: z.array(TaskBlocker) }).meta({ id: "TaskBlockerList" });
export type TaskBlockerList = z.infer<typeof TaskBlockerList>;

/**
 * What *kind* of stop this is, in five words an operator can scan a list by.
 *
 * The sentence is the right thing to read on the task and the wrong thing to read forty times in a list: an
 * inbox full of full sentences is an inbox nobody scans. So a list gets the kind and how long it has been
 * stopped, and the task gets the sentence — two levels, which is what makes "which of these do I open first" a
 * question with an answer.
 *
 * Five rather than forty because the operator's next move is the same inside each group: a decision is answered,
 * a stopped agent is restarted, a budget is raised, a setup is corrected, and a runtime wait is left alone.
 */
export const BLOCKED_KINDS = ["needs_decision", "agent_stopped", "budget", "setup", "waiting"] as const;
export const BlockedKind = z.enum(BLOCKED_KINDS);
export type BlockedKind = z.infer<typeof BlockedKind>;

const KIND_FOR_CODE: Partial<Record<BlockedReasonCode, BlockedKind>> = {
  approval_pending: "needs_decision",
  supervisor_finding: "needs_decision",
  question_pending: "needs_decision",
  confirmation_pending: "needs_decision",
  tool_approval_pending: "needs_decision",
  secret_proposal_pending: "needs_decision",
  hire_pending_approval: "needs_decision",
  agent_paused: "agent_stopped",
  agent_error: "agent_stopped",
  agent_blocked: "agent_stopped",
  heartbeat_disabled: "agent_stopped",
  stopped_inactive: "agent_stopped",
  budget_hard_stop: "budget",
  budget_would_exceed: "budget",
  budget_unpriced: "budget",
  usage_refused: "budget",
  daily_run_cap: "budget",
  daily_cost_cap: "budget",
  no_harness: "setup",
  setup_invalid: "setup",
  setup_invalid_default: "setup",
  auth_required: "setup",
  environment_unavailable: "setup",
  coding_needs_local: "setup",
  coding_needs_work_product: "setup",
  coding_other_repository: "setup",
};

/**
 * `waiting` is the default, and it is the honest one.
 *
 * A code this map does not name is a stall the runtime is handling by itself — coalesced, deferred, throttled,
 * waiting on children — and the operator's correct move is to leave it alone. Defaulting the other way would
 * put every new code in front of them as something to do.
 */
export const blockedKind = (code: BlockedReasonCode): BlockedKind => KIND_FOR_CODE[code] ?? "waiting";

/**
 * How long this has been stopped, as the coarsest unit that is still true: `9m`, `9h`, `3d`.
 *
 * Coarse on purpose. The number exists to rank one stall against another, and `2d` versus `9h` answers that
 * instantly where `2d 7h 14m` makes the reader do arithmetic. Minutes below an hour because a stall that is
 * minutes old is usually not a stall at all.
 */
export function stoppedFor(since: string, now: Date = new Date()): { unit: "m" | "h" | "d"; value: number } {
  const ms = Math.max(0, now.getTime() - new Date(since).getTime());
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return { unit: "m", value: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: "h", value: hours };
  return { unit: "d", value: Math.floor(hours / 24) };
}

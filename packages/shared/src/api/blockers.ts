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
  "completed_without_progress",
  "stranded",
  "agent_blocked",
  "admission_lock",
  "no_harness",
  "setup_invalid",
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
  "supervisor_retried",
  "supervisor_retried_failed",
  "supervisor_reconciled",
  "supervisor_released",
  "supervisor_quota_cleared",
  // P5a: the two tool-layer stalls, both of which only the operator can clear.
  "tool_approval_pending",
  "secret_proposal_pending",
] as const;

export const BlockedReasonCode = z.enum(BLOCKED_REASON_CODES);

/**
 * Causes only the operator can clear; they form the inbox's "Needs you" group. `inactivity` joins once the watchdog is critical.
 * P3's four `supervisor_*` "did it" codes stay out: the system handled them, and nothing is asked of the operator.
 */
export const NEEDS_YOU_CODES: readonly BlockedReasonCode[] = [
  "agent_paused", "agent_error", "auth_required", "heartbeat_disabled", "retry_exhausted", "run_incomplete", "stranded", "agent_blocked", "no_harness", "setup_invalid", "setup_invalid_default", "awaiting_reply", "daily_run_cap", "daily_cost_cap", "task_locked", "admission_lock", "hire_pending_approval",
  "approval_pending", "question_pending", "confirmation_pending", "budget_hard_stop", "budget_would_exceed", "budget_unpriced", "supervisor_retried_failed",
  "tool_approval_pending", "secret_proposal_pending",
];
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
    resolvedBy: z.enum(["wake_admitted", "run_advanced", "operator", "superseded"]).nullable(),
  })
  .meta({ id: "TaskBlocker" });
export type TaskBlocker = z.infer<typeof TaskBlocker>;

export const TaskBlockerList = z.object({ items: z.array(TaskBlocker) }).meta({ id: "TaskBlockerList" });
export type TaskBlockerList = z.infer<typeof TaskBlockerList>;

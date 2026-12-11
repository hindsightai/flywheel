import type { Executor } from "@hindsight-os/db";
import { BLOCKED_REASON_CODES, type BlockedReasonCode, type BlockedReasonParams } from "@hindsight-os/shared";
import { isAgentCapacityWait, lockTask } from "../repos/tasks";
import type { BlockerService, ClearInput } from "./blockers";

/** One open governance cause on a task: the oldest wins, because the inbox orders by age and the task must agree. */
export interface GovernanceCause {
  code: BlockedReasonCode;
  params: BlockedReasonParams;
  since: Date;
}

/** A provider answers "what is still open on this task, and since when". Registered by the approval, interaction, and budget services. */
export type GovernanceProvider = (tx: Executor, companyId: string, taskId: string) => Promise<GovernanceCause | null>;

/** Every code the recompute may own. `release` only clears one of these, so a watchdog or dependency sentence is never stolen. */
export const GOVERNANCE_CODES: readonly BlockedReasonCode[] = [
  "approval_pending",
  "question_pending",
  "confirmation_pending",
  "budget_hard_stop",
  "budget_would_exceed",
  "budget_unpriced",
  // P5a: both are the operator's, both are set by a provider, both must be clearable by the recompute. A code left
  // out of here can never be set by us at all, because `recompute` refuses to overwrite a sentence it does not own.
  "tool_approval_pending",
  "secret_proposal_pending",
];

/**
 * The operator's own open questions. A wake being admitted and a run getting work done say the machine moved; neither
 * is an answer to an approval or a question, so these are never cleared by the run path.
 */
export const OPERATOR_OWED_CODES: readonly BlockedReasonCode[] = [
  "approval_pending",
  "question_pending",
  "confirmation_pending",
  // P5a: left out of here, each would fall into RUN_RESOLVED_CODES below, and the next wake admission or run advance
  // would clear a sentence while the row is still pending — the exact opposite of "a stall sentence is a promise".
  "tool_approval_pending",
  "secret_proposal_pending",
];

/**
 * What the run path resolves: every cause except the operator's own open questions. The three budget codes are in
 * here even though the recompute owns them too, because admission re-checks every covering policy before it admits
 * anything: a run starting is proof the budget allows it, and the recompute restates `budget_hard_stop` at once when
 * an incident the operator has not answered still covers the task.
 */
export const RUN_RESOLVED_CODES: readonly BlockedReasonCode[] = BLOCKED_REASON_CODES.filter((code) => code !== "browser_capacity" && code !== "shell_unavailable" && !OPERATOR_OWED_CODES.includes(code));

/**
 * What a recompute may write over: its own causes, plus `awaiting_reply`. That one says "nothing else is scheduled
 * for this task", and an open approval or question *is* something else — it is strictly more specific and has to
 * win. Leaving it out made the weakest sentence in the system shadow every real one, which the approval tests
 * caught at once.
 */
const REPLACEABLE: readonly BlockedReasonCode[] = [...GOVERNANCE_CODES, "awaiting_reply", "browser_capacity"];

export interface ReleaseInput {
  companyId: string;
  taskId: string;
  codes: readonly BlockedReasonCode[];
  resolvedBy: ClearInput["resolvedBy"];
  /** The run whose work resolved it, so the `unblocked` activity row points at it (the runtime's clears carry one). */
  runId?: string | undefined;
}

export function createGovernanceBlockers(deps: { blockers: BlockerService }) {
  const providers: GovernanceProvider[] = [];

  /** Re-block with the oldest still-open governance cause, or leave the task alone when there is none. */
  async function recompute(tx: Executor, companyId: string, taskId: string): Promise<GovernanceCause | null> {
    // The lock comes before the providers are asked, and that order is the whole point: what they report is only
    // true for as long as nobody else can change it. Taking it afterwards would still let another transaction
    // answer the question between the read and the write, which is exactly the failure this is here to stop.
    const task = await lockTask(tx, companyId, taskId);
    if (!task) return null;
    const causes: GovernanceCause[] = [];
    for (const provider of providers) {
      const cause = await provider(tx, companyId, taskId);
      if (cause) causes.push(cause);
    }
    causes.sort((a, b) => a.since.getTime() - b.since.getTime());
    const oldest = causes[0];
    if (!oldest) return null;
    // A non-governance sentence (a dependency, the watchdog) is the runtime's, not ours: never overwrite it.
    if (task.blockedReasonCode && !REPLACEABLE.includes(task.blockedReasonCode as BlockedReasonCode)) return null;
    await deps.blockers.block(tx, { companyId, taskId, cause: oldest.code, params: oldest.params });
    return oldest;
  }

  return {
    /** Approvals register first, then interactions, then budgets; the oldest cause still wins regardless of order. */
    register(provider: GovernanceProvider): void {
      providers.push(provider);
    },

    /**
     * Clear the task's blocker only when it is one of `codes` (what the caller just resolved), then re-block with the
     * oldest cause any provider still reports. A task that stopped for a dependency keeps that sentence untouched.
     * Answers the cause the task is left waiting on, so the caller can tell whether its work is free to go on.
     */
    async release(tx: Executor, input: ReleaseInput): Promise<GovernanceCause | null> {
      const task = await lockTask(tx, input.companyId, input.taskId);
      if (!task) return null;
      if (!isAgentCapacityWait(task) && task.blockedReasonCode && input.codes.includes(task.blockedReasonCode as BlockedReasonCode)) {
        await deps.blockers.clear(tx, { companyId: input.companyId, taskId: input.taskId, resolvedBy: input.resolvedBy, runId: input.runId });
      }
      return recompute(tx, input.companyId, input.taskId);
    },

    recompute,
  };
}

export type GovernanceBlockers = ReturnType<typeof createGovernanceBlockers>;

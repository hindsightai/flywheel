import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { BlockedReasonCode, BlockedReasonParams } from "@hindsight-os/shared";
import { lockAgent, setAgentBlocked } from "../repos/agents";
import { insertActivity } from "../repos/task-activity";
import { findOpenBlocker, insertBlocker, listBlockersForTask, resolveBlocker, resolveOpenBlockers, toTaskBlocker, updateBlockerParams, type BlockerRow } from "../repos/task-blockers";
import { clearTaskBlockedByCode, isAgentCapacityWait, listOpenTasksForAgent, lockTask, setTaskBlocked } from "../repos/tasks";

export interface BlockerServiceDeps {
  db: Database;
}

export interface BlockInput {
  companyId: string;
  taskId: string;
  cause: BlockedReasonCode;
  params: BlockedReasonParams;
  runId?: string | undefined;
  wakeId?: string | undefined;
}
export interface ClearInput {
  companyId: string;
  taskId: string;
  resolvedBy: NonNullable<BlockerRow["resolvedBy"]>;
  /** Only clear the observed cause if it still owns the locked task. */
  expectedCause?: string;
  runId?: string | undefined;
}
export interface BlockAgentInput {
  companyId: string;
  agentId: string;
  cause: BlockedReasonCode;
  params: BlockedReasonParams;
  /** Also stamp every open task assigned to the agent, so the task card agrees with the agent card. */
  mirrorToTasks: boolean;
}

/** Resolves every open record, including legacy rows whose task no longer carries the reason. */
export async function clearTaskBlockersWithin(tx: Executor, input: ClearInput): Promise<boolean> {
  const task = await lockTask(tx, input.companyId, input.taskId);
  if (!task || (input.expectedCause !== undefined && task.blockedReasonCode !== input.expectedCause)) return false;
  const closed = await resolveOpenBlockers(tx, input.companyId, input.taskId, input.resolvedBy);
  const cause = task.blockedReasonCode ?? closed[0]?.cause;
  if (!cause) return false;
  await setTaskBlocked(tx, input.companyId, input.taskId, { blockedReasonCode: null, blockedReasonParams: null, blockedSince: null });
  await insertActivity(tx, {
    id: newId(),
    companyId: input.companyId,
    taskId: input.taskId,
    actorKind: null,
    actorId: null,
    kind: "unblocked",
    data: { code: cause, resolvedBy: input.resolvedBy, ...(input.runId ? { runId: input.runId } : {}) },
  });
  return true;
}

/**
 * P7 slice one. The single writer of `blocked_reason_*` on tasks and agents. Every set opens a task_blockers
 * row (or refreshes the open one when the cause is unchanged), every clear resolves it; both write activity
 * so the thread shows when and why the task stopped and when it moved again. Runs inside the caller's
 * transaction when one is passed, so a refusal and its reason commit together.
 */
export function createBlockerService(deps: BlockerServiceDeps) {
  const { db } = deps;

  /**
   * Both writers take the task's row lock first and hold it to commit, so two of them on one task take turns instead
   * of overwriting each other. `FOR UPDATE` only means anything inside a transaction, so a caller that passes no
   * executor gets one opened for it here rather than a lock that is released by the statement that took it.
   */
  async function block(executor: Executor | null, input: BlockInput): Promise<void> {
    if (!executor) return db.transaction((tx) => block(tx, input));
    const tx = executor;
    const task = await lockTask(tx, input.companyId, input.taskId);
    if (!task || task.status === "done" || task.status === "cancelled") return;
    // The capacity check owns this wait. A mirrored fault or queue update cannot release it.
    if (isAgentCapacityWait(task) && !(input.cause === "wip_cap" && input.params.capacityFunctionId === task.blockedReasonParams?.capacityFunctionId)) return;
    const open = await findOpenBlocker(tx, input.companyId, input.taskId);
    if (open && open.cause === input.cause) {
      // Same cause: keep `since` (the operator wants to know how long), refresh the words.
      await updateBlockerParams(tx, open.id, input.params);
      await setTaskBlocked(tx, input.companyId, input.taskId, { blockedReasonCode: input.cause, blockedReasonParams: input.params, blockedSince: task.blockedSince ?? open.since });
      return;
    }
    if (open) await resolveBlocker(tx, open.id, "superseded");
    const since = new Date();
    await insertBlocker(tx, { id: newId(), companyId: input.companyId, taskId: input.taskId, cause: input.cause, params: input.params, runId: input.runId ?? null, wakeId: input.wakeId ?? null, since });
    await setTaskBlocked(tx, input.companyId, input.taskId, { blockedReasonCode: input.cause, blockedReasonParams: input.params, blockedSince: since });
    await insertActivity(tx, {
      id: newId(),
      companyId: input.companyId,
      taskId: input.taskId,
      actorKind: null,
      actorId: null,
      kind: "blocked",
      data: { code: input.cause, params: input.params, ...(input.runId ? { runId: input.runId } : {}) },
    });
  }

  function clear(executor: Executor | null, input: ClearInput): Promise<boolean> {
    return executor ? clearTaskBlockersWithin(executor, input) : db.transaction((tx) => clearTaskBlockersWithin(tx, input));
  }

  /**
   * The agent's own sentence, plus the tasks that mirror it. Opens a transaction when the caller has none, for two
   * reasons: `FOR UPDATE` outside one is not a lock, and an agent whose card says it is blocked while half its tasks
   * still say nothing is a worse lie than either state alone. The tasks come back ordered by id, and every path here
   * takes the agent first and then tasks in that order, so two of these on overlapping sets cannot deadlock.
   */
  async function blockAgent(executor: Executor | null, input: BlockAgentInput): Promise<void> {
    if (!executor) return db.transaction((tx) => blockAgent(tx, input));
    const tx = executor;
    const agent = await lockAgent(tx, input.companyId, input.agentId);
    if (!agent) return;
    const since = agent.blockedReasonCode === input.cause && agent.blockedSince ? agent.blockedSince : new Date();
    await setAgentBlocked(tx, input.companyId, input.agentId, { blockedReasonCode: input.cause, blockedReasonParams: input.params, blockedSince: since });
    if (input.mirrorToTasks) {
      for (const task of await listOpenTasksForAgent(tx, input.companyId, input.agentId)) {
        await block(tx, { companyId: input.companyId, taskId: task.id, cause: input.cause, params: input.params });
      }
    }
  }

  /** Clears the agent's reason and every task that carries the same code (tasks blocked for their own reasons keep theirs). */
  async function clearAgent(executor: Executor | null, input: { companyId: string; agentId: string; resolvedBy: NonNullable<BlockerRow["resolvedBy"]> }): Promise<void> {
    if (!executor) return db.transaction((tx) => clearAgent(tx, input));
    const tx = executor;
    const agent = await lockAgent(tx, input.companyId, input.agentId);
    if (!agent || !agent.blockedReasonCode) return;
    const code = agent.blockedReasonCode;
    await setAgentBlocked(tx, input.companyId, input.agentId, { blockedReasonCode: null, blockedReasonParams: null, blockedSince: null });
    for (const task of await listOpenTasksForAgent(tx, input.companyId, input.agentId)) {
      if (task.blockedReasonCode === code) await clear(tx, { companyId: input.companyId, taskId: task.id, resolvedBy: input.resolvedBy, expectedCause: code });
    }
    await clearTaskBlockedByCode(tx, input.companyId, input.agentId, code); // belt and braces for tasks whose blocker row was already resolved
  }

  return {
    block,
    clear,
    blockAgent,
    clearAgent,
    async history(companyId: string, taskId: string) {
      return { items: (await listBlockersForTask(db, companyId, taskId)).map(toTaskBlocker) };
    },
  };
}

export type BlockerService = ReturnType<typeof createBlockerService>;

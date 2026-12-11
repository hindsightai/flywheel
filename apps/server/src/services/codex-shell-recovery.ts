import { newId, runs, taskBlockers, tasks } from "@hindsight-os/db";
import { and, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { retryOnLockConflict } from "../db/errors";
import { listActiveForTask } from "../repos/runs";
import { insertAction } from "../repos/supervisor-actions";
import { findOpenBlocker } from "../repos/task-blockers";
import { taskHasOtherWorkHold } from "../repos/task-work-holds";
import { lockTask } from "../repos/tasks";
import { CODEX_UID_MAP_ERROR } from "../runtime/runtime-faults";
import { findAgentAccessRequestForTask } from "../repos/access-requests";
import { lockAgent } from "../repos/agents";
import type { SupervisorServiceDeps } from "./supervisor";

/** Each worker tests at most four workspaces per minute, rotating through an ongoing outage. */
const PROBES_PER_PASS = 4;

export function createCodexShellRecovery(deps: SupervisorServiceDeps) {
  let after: string | undefined;
  return async function recoverShellTasks(now = new Date(), workerId?: string): Promise<number> {
    const { db } = deps;
    // Older agents reported this exact startup error through block_task, which finished the run successfully.
    const candidates = await db.select({ blocker: taskBlockers, agentId: runs.agentId, runId: runs.id }).from(taskBlockers)
      .innerJoin(tasks, and(eq(tasks.id, taskBlockers.taskId), eq(tasks.companyId, taskBlockers.companyId), eq(tasks.blockedReasonCode, taskBlockers.cause)))
      .innerJoin(runs, and(eq(runs.id, taskBlockers.runId), eq(runs.companyId, tasks.companyId), eq(runs.taskId, tasks.id), eq(runs.agentId, tasks.assigneeId)))
      .where(and(isNull(taskBlockers.resolvedAt), eq(tasks.assigneeKind, "agent"), notInArray(tasks.status, ["done", "cancelled"]),
        eq(runs.harness, "codex_local"), inArray(runs.status, ["completed", "failed"]), or(
          eq(taskBlockers.cause, "shell_unavailable"),
          and(inArray(taskBlockers.cause, ["runtime_fault", "agent_blocked"]), sql`${runs.marks}->'runtimeFault'->>'kind' = 'shell_start'
            and ${runs.marks}->'runtimeFault'->>'fix' is null`),
          and(eq(taskBlockers.cause, "agent_blocked"), eq(runs.outcome, "blocked"),
            sql`strpos(lower(${taskBlockers.params}->>'detail'), ${CODEX_UID_MAP_ERROR}) > 0`),
        )))
      .orderBy(...(after ? [sql`case when ${taskBlockers.id} > ${after} then 0 else 1 end`] : []), taskBlockers.id)
      .limit(100);

    const batch = candidates.slice(0, PROBES_PER_PASS);
    after = batch.at(-1)?.blocker.id;
    const healthyIds = new Set(await Promise.all(batch.map(async ({ blocker, agentId }) => {
      try {
        return await deps.codexShellHealthy?.(blocker.companyId, agentId, blocker.taskId) ? blocker.id : null;
      } catch (error) {
        deps.log.warn("Codex shell health check failed", { companyId: blocker.companyId, taskId: blocker.taskId, error: String(error) });
        return null;
      }
    })));
    let acted = 0;
    for (const { blocker, agentId, runId } of candidates) {
      const { companyId, taskId } = blocker;
      const healthy = healthyIds.has(blocker.id);
      if (!healthy && blocker.cause === "shell_unavailable") continue;
      acted += await retryOnLockConflict(() => db.transaction(async tx => {
        const agent = await lockAgent(tx, companyId, agentId);
        const task = await lockTask(tx, companyId, taskId);
        const current = await findOpenBlocker(tx, companyId, taskId);
        if (!task || ["done", "cancelled"].includes(task.status) || task.assigneeKind !== "agent" || task.assigneeId !== agentId ||
          task.blockedReasonCode !== blocker.cause || current?.id !== blocker.id || current.params.detail !== blocker.params.detail) return 0;
        if (task.waitsForStage || await taskHasOtherWorkHold(tx, companyId, taskId) || await findAgentAccessRequestForTask(tx, companyId, taskId, agentId) ||
          (await listActiveForTask(tx, companyId, taskId)).length) return 0;
        if (!healthy) {
          await deps.blockers.block(tx, { companyId, taskId, runId, cause: "shell_unavailable", params: blocker.params });
          return 1;
        }
        if (!agent || agent.status !== "active" || deps.wakes.refusalFor(agent, "continuation")) return 0;
        const result = await deps.wakes.enqueue(tx, { companyId, taskId, agentId, reason: "continuation",
          detail: `shell:${blocker.id}`, payload: { shellRecovery: true, ...(workerId ? { shellRecoveryWorkerId: workerId } : {}), forceFreshSession: true }, requestedBy: null });
        if (result.kind !== "enqueued" && result.kind !== "coalesced") return 0;
        await deps.blockers.clear(tx, { companyId, taskId, resolvedBy: "wake_admitted" });
        await deps.tasks.unblockStatus(tx, companyId, taskId, null);
        await insertAction(tx, { id: newId(), companyId, taskId, runId, agentId, cause: "shell_unavailable",
          action: "released_and_rewoke", code: "supervisor_released", createdAt: now, params: blocker.params });
        return 1;
      }));
    }
    return acted;
  };
}

import { and, eq, inArray, isNull, notInArray, or } from "drizzle-orm";
import { agents, businessFunctions, runs, taskBlockers, tasks, type Database } from "@hindsight-os/db";
import { isClaudePlanWait, type Actor } from "@hindsight-os/shared";
import { findWake } from "../repos/wakes";
import type { WakeService } from "./wakes";

/** Bring forward the team's existing retries. A chain that already exhausted its attempts needs a fresh one. */
export async function retryTeamPlanLimit(db: Database, wakes: WakeService, companyId: string, teamId: string, actor: Actor) {
  await db.transaction(async tx => {
    const functions = tx.select({ id: businessFunctions.id }).from(businessFunctions).where(eq(businessFunctions.teamId, teamId));
    const members = tx.select({ id: agents.id }).from(agents).where(eq(agents.teamId, teamId));
    const belongsToTeam = or(inArray(tasks.businessFunctionId, functions),
      and(isNull(tasks.businessFunctionId), eq(tasks.assigneeKind, "agent"), inArray(tasks.assigneeId, members)));
    const waits = await tx.select({
      run: { id: runs.id, agentId: runs.agentId, taskId: runs.taskId, wakeId: runs.wakeId, harness: runs.harness,
        status: runs.status, retryAt: runs.retryAt },
      params: taskBlockers.params,
      cause: taskBlockers.cause,
    })
      .from(tasks)
      .innerJoin(taskBlockers, and(eq(taskBlockers.taskId, tasks.id), isNull(taskBlockers.resolvedAt)))
      .innerJoin(runs, and(eq(runs.id, taskBlockers.runId), eq(runs.taskId, tasks.id)))
      .where(and(belongsToTeam, eq(tasks.companyId, companyId), eq(runs.companyId, companyId),
        notInArray(tasks.status, ["done", "cancelled"]), inArray(taskBlockers.cause, ["provider_quota", "retry_exhausted"]),
        eq(runs.failureCode, "provider_quota"), eq(runs.harness, "claude_local")))
      .orderBy(tasks.id).for("update");
    const now = new Date();
    for (const { run, params, cause } of waits) {
      if (!isClaudePlanWait(cause, params, run.harness)) continue;
      if (run.status === "scheduled_retry" && run.retryAt && run.retryAt > now) {
        await tx.update(runs).set({ retryAt: now }).where(and(eq(runs.id, run.id), eq(runs.status, "scheduled_retry")));
      } else if (run.status === "failed" && cause === "retry_exhausted") {
        const previous = run.wakeId ? await findWake(tx, run.wakeId) : null;
        await wakes.enqueue(tx, { companyId, agentId: run.agentId, taskId: run.taskId, requestedBy: actor,
          reason: "retry", detail: `plan-reset:${run.id}`, payload: { ...previous?.payload, retryOfRunId: run.id, attempt: 1 } });
      }
    }
  });
}

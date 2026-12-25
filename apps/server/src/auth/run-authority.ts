import { runs, type Executor } from "@hindsightai/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { ForbiddenError } from "../errors";

type Origin = { runId: string; companyId: string; agentId: string; leaseKey?: string };

// Authentication and write admission share the same predicate. Writes that can
// outlive admission must hold the run lock in their own mutation transaction.
export async function requireActiveRun(db: Executor, origin: Origin, mode: "admit" | "lock") {
  const { runId, companyId, agentId, leaseKey } = origin;
  const query = db.select({ taskId: runs.taskId }).from(runs).where(and(
    eq(runs.id, runId), eq(runs.companyId, companyId), eq(runs.agentId, agentId),
    eq(runs.status, "running"), isNull(runs.cancelRequestedAt),
    leaseKey === undefined ? undefined : sql`exists (select 1 from flywheel.run_worker_leases l
      where l.run_id = ${runs.id} and l.agent_key_id = ${leaseKey} and l.expires_at > clock_timestamp())`,
  ));
  const [run] = await (mode === "lock" ? query.for("update") : query);
  if (!run) throw new ForbiddenError("This run is no longer active for this agent", { code: "run_not_active", runId });
  return run;
}

// Reopening the task never restores an earlier execution's authority.
export async function revokeTaskRuns(tx: Executor, companyId: string, taskId: string) {
  await tx.update(runs).set({ cancelRequestedAt: new Date() }).where(and(
    eq(runs.companyId, companyId), eq(runs.taskId, taskId),
    inArray(runs.status, ["queued", "running"]), isNull(runs.cancelRequestedAt),
  ));
}

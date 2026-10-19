import { and, count, eq } from "drizzle-orm";
import { runs, type Executor } from "@hindsight-os/db";

export type RunRow = typeof runs.$inferSelect;

// Task 4 ships only the two queries the wake queue and the agent card need; Task 5 completes this module.

/** The run currently executing on the task, if any (the wake queue defers behind it). */
export async function findRunningRunForTask(db: Executor, companyId: string, taskId: string): Promise<RunRow | null> {
  const [row] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.companyId, companyId), eq(runs.taskId, taskId), eq(runs.status, "running")))
    .limit(1);
  return row ?? null;
}

export async function countRunningForAgent(db: Executor, companyId: string, agentId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(runs)
    .where(and(eq(runs.companyId, companyId), eq(runs.agentId, agentId), eq(runs.status, "running")));
  return row?.n ?? 0;
}

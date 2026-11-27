import { and, count, eq } from "drizzle-orm";
import { supervisorActions, type Executor } from "@hindsight-os/db";
import type { BlockedReasonCode } from "@hindsight-os/shared";

export type SupervisorActionRow = typeof supervisorActions.$inferSelect;
export type NewSupervisorActionRow = typeof supervisorActions.$inferInsert;

export async function insertAction(db: Executor, row: NewSupervisorActionRow): Promise<SupervisorActionRow> {
  const [inserted] = await db.insert(supervisorActions).values(row).returning();
  if (!inserted) throw new Error("insert into supervisor_actions returned no row");
  return inserted;
}

/** The retry bound: at most `MAX_RETRIES_PER_RUN` actions for one cause on one run. */
export async function countActionsForRun(db: Executor, runId: string, cause: BlockedReasonCode): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(supervisorActions)
    .where(and(eq(supervisorActions.runId, runId), eq(supervisorActions.cause, cause)));
  return row?.n ?? 0;
}

/** The release bound: at most `MAX_RELEASES_PER_TASK` actions for one cause on one task. */
export async function countActionsForTask(db: Executor, taskId: string, cause: BlockedReasonCode): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(supervisorActions)
    .where(and(eq(supervisorActions.taskId, taskId), eq(supervisorActions.cause, cause)));
  return row?.n ?? 0;
}

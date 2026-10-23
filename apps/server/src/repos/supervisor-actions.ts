import { and, count, desc, eq } from "drizzle-orm";
import { supervisorActions, type Executor } from "@hindsight-os/db";
import type { BlockedReasonCode, BlockedReasonParams, SupervisorAction, SupervisorActionKind } from "@hindsight-os/shared";

export type SupervisorActionRow = typeof supervisorActions.$inferSelect;
export type NewSupervisorActionRow = typeof supervisorActions.$inferInsert;

export const toSupervisorAction = (row: SupervisorActionRow): SupervisorAction => ({
  id: row.id,
  companyId: row.companyId,
  taskId: row.taskId,
  runId: row.runId,
  agentId: row.agentId,
  cause: row.cause as BlockedReasonCode,
  action: row.action as SupervisorActionKind,
  code: row.code as BlockedReasonCode,
  params: row.params as BlockedReasonParams,
  findingId: row.findingId ?? null,
  createdAt: row.createdAt.toISOString(),
});

export async function insertAction(db: Executor, row: NewSupervisorActionRow): Promise<SupervisorActionRow> {
  const [inserted] = await db.insert(supervisorActions).values(row).returning();
  if (!inserted) throw new Error("insert into supervisor_actions returned no row");
  return inserted;
}

/** Newest first, like every other list in the server. */
export async function listActions(db: Executor, companyId: string, limit = 50): Promise<SupervisorActionRow[]> {
  return db.select().from(supervisorActions).where(eq(supervisorActions.companyId, companyId)).orderBy(desc(supervisorActions.createdAt), desc(supervisorActions.id)).limit(limit);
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

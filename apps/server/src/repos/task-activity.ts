import { and, asc, eq } from "drizzle-orm";
import { taskActivity, type Executor } from "@hindsight-os/db";
import type { TaskActivity } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type ActivityRow = typeof taskActivity.$inferSelect;
export type NewActivityRow = typeof taskActivity.$inferInsert;

export function toTaskActivity(row: ActivityRow): TaskActivity {
  return {
    id: row.id,
    companyId: row.companyId,
    taskId: row.taskId,
    actor: toActor(row.actorKind, row.actorId),
    kind: row.kind,
    data: row.data,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Append-only (spec §5): there is no update or delete; rows go with their task through the FK cascade. */
export async function insertActivity(db: Executor, row: NewActivityRow): Promise<void> {
  await db.insert(taskActivity).values(row);
}

/** Oldest first; rows written in one transaction share `created_at`, so the time-ordered id breaks the tie. */
export async function listActivityForTask(db: Executor, companyId: string, taskId: string): Promise<ActivityRow[]> {
  return db
    .select()
    .from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId)))
    .orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
}

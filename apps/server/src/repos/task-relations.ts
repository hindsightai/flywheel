import { and, asc, eq, or } from "drizzle-orm";
import { taskRelations, type Executor } from "@hindsight-os/db";
import type { TaskRelation } from "@hindsight-os/shared";

export type TaskRelationRow = typeof taskRelations.$inferSelect;
export type NewTaskRelationRow = typeof taskRelations.$inferInsert;

export function toTaskRelation(row: TaskRelationRow): TaskRelation {
  return { id: row.id, companyId: row.companyId, taskId: row.taskId, relatedTaskId: row.relatedTaskId, kind: row.kind, createdAt: row.createdAt.toISOString() };
}

/** Every relation the task takes part in, from either end, oldest first. */
export async function listRelationsForTask(db: Executor, companyId: string, taskId: string): Promise<TaskRelationRow[]> {
  return db
    .select()
    .from(taskRelations)
    .where(and(eq(taskRelations.companyId, companyId), or(eq(taskRelations.taskId, taskId), eq(taskRelations.relatedTaskId, taskId))))
    .orderBy(asc(taskRelations.id));
}

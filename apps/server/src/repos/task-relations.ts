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

export async function insertRelation(db: Executor, row: NewTaskRelationRow): Promise<TaskRelationRow> {
  const [inserted] = await db.insert(taskRelations).values(row).returning();
  if (!inserted) throw new Error("insert into task_relations returned no row");
  return inserted;
}

/** Returns the removed row so the service can write `relation_removed` on both ends; null when nothing matched. */
export async function deleteRelation(db: Executor, companyId: string, id: string): Promise<TaskRelationRow | null> {
  const [row] = await db
    .delete(taskRelations)
    .where(and(eq(taskRelations.companyId, companyId), eq(taskRelations.id, id)))
    .returning();
  return row ?? null;
}

import { and, asc, eq, notInArray, or } from "drizzle-orm";
import { taskRelations, tasks, type Executor } from "@hindsight-os/db";
import type { TaskRelation } from "@hindsight-os/shared";
import type { TaskRow } from "./tasks";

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

/** Tasks that `blockerId` blocks (the dependency-cleared trigger walks these when the blocker closes). */
export async function listBlockedByTask(db: Executor, companyId: string, blockerId: string): Promise<TaskRow[]> {
  const rows = await db
    .select({ task: tasks })
    .from(taskRelations)
    .innerJoin(tasks, eq(tasks.id, taskRelations.relatedTaskId))
    .where(and(eq(taskRelations.companyId, companyId), eq(taskRelations.kind, "blocks"), eq(taskRelations.taskId, blockerId)))
    .orderBy(asc(tasks.id));
  return rows.map((row) => row.task);
}

/** Tasks that `block` this one and are not done or cancelled: the dependency gate and the agent inbox read this. */
export async function listOpenBlockersForTask(db: Executor, companyId: string, taskId: string): Promise<{ id: string; identifier: string }[]> {
  return db
    .select({ id: tasks.id, identifier: tasks.identifier })
    .from(taskRelations)
    .innerJoin(tasks, eq(tasks.id, taskRelations.taskId))
    .where(and(eq(taskRelations.companyId, companyId), eq(taskRelations.kind, "blocks"), eq(taskRelations.relatedTaskId, taskId), notInArray(tasks.status, ["done", "cancelled"])))
    .orderBy(asc(tasks.id));
}

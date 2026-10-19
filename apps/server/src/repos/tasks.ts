import { and, asc, eq } from "drizzle-orm";
import { tasks, type Executor } from "@hindsight-os/db";
import type { Task, TaskSummary } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type TaskRow = typeof tasks.$inferSelect;
export type NewTaskRow = typeof tasks.$inferInsert;

export function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    companyId: row.companyId,
    projectId: row.projectId,
    identifier: row.identifier,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    assignee: toActor(row.assigneeKind, row.assigneeId),
    parentTaskId: row.parentTaskId,
    goalId: row.goalId,
    dueDate: row.dueDate,
    createdBy: toActor(row.createdByKind, row.createdById),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toTaskSummary(row: TaskRow): TaskSummary {
  return { id: row.id, identifier: row.identifier, title: row.title, status: row.status, priority: row.priority, assignee: toActor(row.assigneeKind, row.assigneeId) };
}

/** A goal's stage tasks (linked through `goal_id` only, spec §5) in creation order; ids are time-ordered. */
export async function listTasksByGoal(db: Executor, companyId: string, goalId: string): Promise<TaskRow[]> {
  return db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.goalId, goalId))).orderBy(asc(tasks.id));
}

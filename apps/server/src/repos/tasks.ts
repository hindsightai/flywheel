import { and, asc, count, desc, eq, ilike, inArray, lt, notInArray, or, type SQL } from "drizzle-orm";
import { tasks, type Executor } from "@hindsight-os/db";
import type { Actor, ActorKind, Task, TaskStatus, TaskSummary } from "@hindsight-os/shared";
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

/** Built with conditional assignment so no key is ever explicitly undefined. */
export interface TaskChanges {
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: number;
  assigneeKind?: ActorKind | null;
  assigneeId?: string | null;
  projectId?: string | null;
  parentTaskId?: string | null;
  goalId?: string | null;
  dueDate?: string | null;
  completedAt?: Date | null;
}

/** Spec §6 list filters; every member is optional and they combine with AND. */
export interface TaskFilter {
  status?: readonly TaskStatus[];
  assignee?: Actor;
  projectId?: string;
  goalId?: string;
  parentTaskId?: string;
  q?: string;
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findTask(db: Executor, companyId: string, id: string): Promise<TaskRow | null> {
  const [row] = await db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, id))).limit(1);
  return row ?? null;
}

export async function findTaskByIdentifier(db: Executor, companyId: string, identifier: string): Promise<TaskRow | null> {
  const [row] = await db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.identifier, identifier))).limit(1);
  return row ?? null;
}

export async function insertTask(db: Executor, row: NewTaskRow): Promise<TaskRow> {
  const [inserted] = await db.insert(tasks).values(row).returning();
  if (!inserted) throw new Error("insert into tasks returned no row");
  return inserted;
}

export async function updateTask(db: Executor, companyId: string, id: string, changes: TaskChanges): Promise<TaskRow | null> {
  const [row] = await db
    .update(tasks)
    .set({ ...changes, updatedAt: new Date() })
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, id)))
    .returning();
  return row ?? null;
}

export async function listChildren(db: Executor, companyId: string, parentTaskId: string): Promise<TaskRow[]> {
  return db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.parentTaskId, parentTaskId))).orderBy(asc(tasks.id));
}

/** Id and parent only, for the cycle check. */
export async function listTaskParents(db: Executor, companyId: string): Promise<{ id: string; parentTaskId: string | null }[]> {
  return db.select({ id: tasks.id, parentTaskId: tasks.parentTaskId }).from(tasks).where(eq(tasks.companyId, companyId));
}

/** Escapes LIKE metacharacters so a search for "50%" matches literally. */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/**
 * Newest first by id (UUID v7 is time-ordered); `beforeId` is the decoded cursor. Fetches up to
 * `limit` rows; the service asks for one extra to learn whether a next page exists.
 */
export async function listTasks(db: Executor, companyId: string, filter: TaskFilter, limit: number, beforeId?: string): Promise<TaskRow[]> {
  const conditions: SQL[] = [eq(tasks.companyId, companyId)];
  if (filter.status && filter.status.length > 0) conditions.push(inArray(tasks.status, [...filter.status]));
  if (filter.assignee) conditions.push(eq(tasks.assigneeKind, filter.assignee.kind), eq(tasks.assigneeId, filter.assignee.id));
  if (filter.projectId) conditions.push(eq(tasks.projectId, filter.projectId));
  if (filter.goalId) conditions.push(eq(tasks.goalId, filter.goalId));
  if (filter.parentTaskId) conditions.push(eq(tasks.parentTaskId, filter.parentTaskId));
  if (filter.q) {
    const pattern = likePattern(filter.q);
    const search = or(ilike(tasks.title, pattern), ilike(tasks.identifier, pattern));
    if (search) conditions.push(search);
  }
  if (beforeId) conditions.push(lt(tasks.id, beforeId));
  return db.select().from(tasks).where(and(...conditions)).orderBy(desc(tasks.id)).limit(limit);
}

/** Spec §6 inbox: open tasks assigned to the user, plus every in_review task; newest first, the service orders by reason and priority. */
export async function listInboxTasks(db: Executor, companyId: string, userId: string): Promise<TaskRow[]> {
  return db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.companyId, companyId),
        or(
          and(eq(tasks.assigneeKind, "user"), eq(tasks.assigneeId, userId), notInArray(tasks.status, ["done", "cancelled"])),
          eq(tasks.status, "in_review"),
        ),
      ),
    )
    .orderBy(desc(tasks.id));
}

export async function countTasksByStatus(db: Executor, companyId: string): Promise<{ status: TaskStatus; n: number }[]> {
  return db.select({ status: tasks.status, n: count() }).from(tasks).where(eq(tasks.companyId, companyId)).groupBy(tasks.status);
}

/** Comments, activity, and relations cascade; children keep their rows with `parent_task_id` set to null (FK rules). */
export async function deleteTask(db: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, id)))
    .returning({ id: tasks.id });
  return rows.length > 0;
}

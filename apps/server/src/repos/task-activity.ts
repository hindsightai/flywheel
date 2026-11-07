import { and, asc, desc, eq, sql } from "drizzle-orm";
import { taskActivity, tasks, type Executor } from "@hindsight-os/db";
import type { TaskActivity } from "@hindsight-os/shared";
import { toActor } from "../db/actors";
import { notifyOrganization } from "./organization-notify";
import type { TaskRow } from "./tasks";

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

/**
 * Append-only (spec §5): there is no update or delete; rows go with their task through the FK cascade.
 *
 * Every task change writes a row here, so this is the one place that tells the live stream about it. The run
 * rows are left out: the run service tells the stream about a run itself, with or without a task.
 */
export async function insertActivity(db: Executor, row: NewActivityRow): Promise<void> {
  await db.insert(taskActivity).values(row);
  if (row.kind !== "run_started" && row.kind !== "run_finished") await notifyOrganization(db, { source: "activity", id: row.id, companyId: row.companyId });
}

/** Oldest first; rows written in one transaction share `created_at`, so the time-ordered id breaks the tie. */
export async function listActivityForTask(db: Executor, companyId: string, taskId: string): Promise<ActivityRow[]> {
  return db
    .select()
    .from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId)))
    .orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
}

/** Rows an agent wrote on the task while bound to the run (`data.runId`), oldest first: the executor's effects count. */
export async function listActivityForRun(db: Executor, companyId: string, taskId: string, runId: string): Promise<ActivityRow[]> {
  return db
    .select()
    .from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId), sql`${taskActivity.data}->>'runId' = ${runId}`))
    .orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
}

/** Newest first with the task each row belongs to (spec §6 overview). */
export async function listRecentActivity(db: Executor, companyId: string, limit: number): Promise<{ activity: ActivityRow; task: TaskRow }[]> {
  return db
    .select({ activity: taskActivity, task: tasks })
    .from(taskActivity)
    .innerJoin(tasks, eq(tasks.id, taskActivity.taskId))
    .where(eq(taskActivity.companyId, companyId))
    .orderBy(desc(taskActivity.createdAt), desc(taskActivity.id))
    .limit(limit);
}

/** Part 5: how many rows of the task carry `key` in `data`. A review round and a send-out version are counted so. */
export async function countActivityMarked(db: Executor, companyId: string, taskId: string, key: "review" | "sentOut"): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId), sql`${taskActivity.data} ? ${key}`));
  return row?.n ?? 0;
}

/** Part 5: how many rows of one kind the task has. A verdict round counts the `approval_decided` rows. */
export async function countActivityOfKind(db: Executor, companyId: string, taskId: string, kind: ActivityRow["kind"]): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId), eq(taskActivity.kind, kind)));
  return row?.n ?? 0;
}

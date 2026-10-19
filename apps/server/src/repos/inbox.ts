import { and, desc, eq, isNotNull, isNull, lt, max, notInArray, or, sql } from "drizzle-orm";
import { taskActivity, taskInboxDismissals, taskReadStates, tasks, type Executor } from "@hindsight-os/db";
import type { TaskRow } from "./tasks";

export interface InboxRow {
  task: TaskRow;
  /** Decided in SQL (microseconds) so a read mark written a millisecond after the task's `created` row is still "after". */
  unread: boolean;
}

/**
 * Spec §6 inbox: open tasks assigned to the user plus every in_review task, plus (P2) every open task with a blocked reason, newest first. Roadmap P0 adds the user's
 * read mark and dismissal, both compared against the task's newest activity row (every task has at least `created`;
 * `updated_at` stands in if that row is ever missing): a dismissal at or after the newest activity hides the task,
 * a read mark before it leaves the task unread.
 */
export async function listInboxRows(db: Executor, companyId: string, userId: string): Promise<InboxRow[]> {
  const latest = db
    .select({ taskId: taskActivity.taskId, lastActivityAt: max(taskActivity.createdAt).as("last_activity_at") })
    .from(taskActivity)
    .where(eq(taskActivity.companyId, companyId))
    .groupBy(taskActivity.taskId)
    .as("latest");
  const latestAt = sql`coalesce(${latest.lastActivityAt}, ${tasks.updatedAt})`;
  return db
    .select({
      task: tasks,
      unread: sql<boolean>`(${taskReadStates.lastReadAt} is null or ${taskReadStates.lastReadAt} < ${latestAt})`,
    })
    .from(tasks)
    .leftJoin(latest, eq(latest.taskId, tasks.id))
    .leftJoin(taskReadStates, and(eq(taskReadStates.taskId, tasks.id), eq(taskReadStates.userId, userId)))
    .leftJoin(taskInboxDismissals, and(eq(taskInboxDismissals.taskId, tasks.id), eq(taskInboxDismissals.userId, userId)))
    .where(
      and(
        eq(tasks.companyId, companyId),
        or(
          and(eq(tasks.assigneeKind, "user"), eq(tasks.assigneeId, userId), notInArray(tasks.status, ["done", "cancelled"])),
          eq(tasks.status, "in_review"),
          // P2: every open task that carries a blocked reason (needs_you or waiting).
          and(isNotNull(tasks.blockedReasonCode), notInArray(tasks.status, ["done", "cancelled"])),
        ),
        or(isNull(taskInboxDismissals.dismissedAt), lt(taskInboxDismissals.dismissedAt, latestAt)),
      ),
    )
    .orderBy(desc(tasks.id));
}

/** `now()` in SQL, not `new Date()`: the comparison above runs at Postgres's precision. Idempotent. */
export async function upsertReadState(db: Executor, row: { companyId: string; taskId: string; userId: string }): Promise<void> {
  await db
    .insert(taskReadStates)
    .values({ ...row, lastReadAt: sql`now()` })
    .onConflictDoUpdate({ target: [taskReadStates.taskId, taskReadStates.userId], set: { lastReadAt: sql`now()` } });
}

export async function upsertDismissal(db: Executor, row: { companyId: string; taskId: string; userId: string }): Promise<void> {
  await db
    .insert(taskInboxDismissals)
    .values({ ...row, dismissedAt: sql`now()` })
    .onConflictDoUpdate({ target: [taskInboxDismissals.taskId, taskInboxDismissals.userId], set: { dismissedAt: sql`now()` } });
}

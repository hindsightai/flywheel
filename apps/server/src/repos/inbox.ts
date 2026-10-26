import { and, desc, eq, inArray, isNotNull, isNull, lt, max, ne, notExists, notInArray, or, sql } from "drizzle-orm";
import { agents, taskActivity, taskInboxArchives, taskInboxDismissals, taskReadStates, tasks, type Executor } from "@hindsight-os/db";
import { NEEDS_YOU_CODES } from "@hindsight-os/shared";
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
    .leftJoin(taskInboxArchives, and(eq(taskInboxArchives.taskId, tasks.id), eq(taskInboxArchives.userId, userId)))
    .where(
      and(
        eq(tasks.companyId, companyId),
        or(
          and(eq(tasks.assigneeKind, "user"), eq(tasks.assigneeId, userId), notInArray(tasks.status, ["done", "cancelled"])),
          /*
           * Work in review, when it is the Boss who reviews it.
           *
           * A conversation with an agent sits at `in_review` by design and is not a review waiting on anyone. Nor
           * is work by an agent that reports to somebody: that goes to whoever it reports to, who reviews it and
           * either accepts it or sends it back. Before this the Boss's inbox took every `in_review` task whoever
           * it belonged to, so a company fifteen minutes old showed him eight finished deliverables to check that
           * the Chief of Staff was already reviewing.
           */
          and(
            eq(tasks.status, "in_review"),
            isNull(tasks.conversationAgentId),
            or(ne(tasks.assigneeKind, "agent"), isNull(tasks.assigneeId), notExists(db.select({ one: sql`1` }).from(agents).where(and(eq(agents.id, tasks.assigneeId), isNotNull(agents.reportsToAgentId))))),
          ),
          /*
           * An open task stopped on something only a person can clear.
           *
           * This took every open task carrying any blocked reason. A minute after a team started work, the Boss's
           * inbox held ten rows reading "Waiting on SWTT-2", "Waiting on STRK-3", "Print Production is busy" —
           * the normal state of a company with a dependency ladder, and none of it waiting on him. A task waiting
           * on another task belongs on the board, where the ladder is the point.
           */
          and(inArray(tasks.blockedReasonCode, [...NEEDS_YOU_CODES]), notInArray(tasks.status, ["done", "cancelled"])),
        ),
        or(isNull(taskInboxDismissals.dismissedAt), lt(taskInboxDismissals.dismissedAt, latestAt)),
        // P6b W3: archived is for good, where a dismissal is only "not now". So no `lt` here — an archived
        // task stays out however much happens on it, until the person un-archives it.
        isNull(taskInboxArchives.archivedAt),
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


/** Archived for good, where a dismissal is "not now". Idempotent: archiving twice is archiving once. */
export async function archiveInboxTask(db: Executor, row: { companyId: string; taskId: string; userId: string }): Promise<void> {
  await db.insert(taskInboxArchives).values(row).onConflictDoNothing();
}

export async function unarchiveInboxTask(db: Executor, taskId: string, userId: string): Promise<void> {
  await db.delete(taskInboxArchives).where(and(eq(taskInboxArchives.taskId, taskId), eq(taskInboxArchives.userId, userId)));
}

/** The archived ones, for the view that shows what somebody has put away. */
export async function listArchivedRows(db: Executor, companyId: string, userId: string): Promise<TaskRow[]> {
  const rows = await db
    .select({ task: tasks })
    .from(taskInboxArchives)
    .innerJoin(tasks, eq(tasks.id, taskInboxArchives.taskId))
    .where(and(eq(taskInboxArchives.companyId, companyId), eq(taskInboxArchives.userId, userId)))
    .orderBy(desc(taskInboxArchives.archivedAt));
  return rows.map((row) => row.task);
}

/** What this person has said "not now" to, so the inbox can offer to bring one back. */
export async function listDismissedRows(db: Executor, companyId: string, userId: string): Promise<{ taskId: string; dismissedAt: Date }[]> {
  return db
    .select({ taskId: taskInboxDismissals.taskId, dismissedAt: taskInboxDismissals.dismissedAt })
    .from(taskInboxDismissals)
    .where(and(eq(taskInboxDismissals.companyId, companyId), eq(taskInboxDismissals.userId, userId)))
    .orderBy(desc(taskInboxDismissals.dismissedAt));
}

export async function clearDismissal(db: Executor, taskId: string, userId: string): Promise<void> {
  await db.delete(taskInboxDismissals).where(and(eq(taskInboxDismissals.taskId, taskId), eq(taskInboxDismissals.userId, userId)));
}

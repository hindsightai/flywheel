import { and, desc, eq, inArray, isNotNull, isNull, lt, max, ne, notExists, notInArray, or, sql } from "drizzle-orm";
import { agents, requestThreads, taskInteractions, taskActivity, taskInboxArchives, taskInboxDismissals, taskReadStates, taskRelations, tasks, type Executor } from "@hindsightai/db";
import { NEEDS_YOU_CODES } from "@hindsightai/shared";
import type { TaskRow } from "./tasks";

export interface InboxRow {
  task: TaskRow;
  /** Decided in SQL (microseconds) so a read mark written a millisecond after the task's `created` row is still "after". */
  unread: boolean;
  /** Open tasks stopped behind this one, however deep the chain. Zero when nothing waits on it. */
  stoppedBehind: number;
  /** When the task last became this person's to answer, as the driver returns it. Null when they answered last. */
  waitingSince: Date | string | null;
}

/**
 * How many open tasks are stopped behind this one.
 *
 * Two edges carry a dependency and both count. `task_relations` holds the ones an agent drew on the task,
 * and `blocked_reason_params.blocker` holds the identifiers an agent wrote when it stopped its own work.
 * The identifier match is anchored on both sides so VPRG-6 does not match VPRG-26.
 *
 * The walk is capped at six steps. A longer chain reports six levels of it, which is already far more than
 * the number the row has to carry.
 */
const stoppedBehindCount = (companyId: string) => sql<number>`(
  with recursive stopped as (
    select ${tasks.id} as id, ${tasks.identifier} as identifier, 0 as depth
    union
    select b.id, b.identifier, s.depth + 1
    from stopped s
    join ${tasks} b
      on b.company_id = ${companyId}
     and b.status not in ('done', 'cancelled')
     and s.depth < 6
     and (
       exists (
         select 1 from ${taskRelations} r
         where r.kind = 'blocks' and r.task_id = s.id and r.related_task_id = b.id
       )
       or (
         b.blocked_reason_code = 'dependency'
         and (b.blocked_reason_params ->> 'blocker') ~ ('(^|[^A-Za-z0-9-])' || s.identifier || '([^0-9]|$)')
       )
     )
  )
  select count(*)::int from stopped where depth > 0
)`;

/**
 * When the task last became this person's to answer.
 *
 * It is the first thing an agent did that handed the task over, counted from the moment the task became
 * theirs and only when nothing they did since answers it. A run starting is not a hand-over, so only
 * `assigned`, `commented` and `blocked` count. Null means the person acted last and the wait is not theirs.
 */
const waitingSinceAt = (userId: string) => sql<Date | string | null>`(
  select min(a.created_at) from ${taskActivity} a
  where a.task_id = ${tasks.id}
    and a.actor_kind = 'agent'
    and a.kind in ('assigned', 'commented', 'blocked')
    and a.created_at >= coalesce(
      (select max(x.created_at) from ${taskActivity} x where x.task_id = ${tasks.id} and x.kind = 'assigned'),
      ${tasks.createdAt})
    and a.created_at > coalesce(
      (select max(u.created_at) from ${taskActivity} u
       where u.task_id = ${tasks.id} and u.actor_kind = 'user' and u.actor_id = ${userId}),
      '-infinity'::timestamptz)
)`;

/** Only surface a generic task review when its inbox decision is neither actionable nor with its agent. */
export const needsGenericTaskReview = sql`(not exists (select 1 from ${requestThreads} waiting_thread
  where waiting_thread.company_id = ${tasks.companyId} and waiting_thread.source_task_id = ${tasks.id}
    and waiting_thread.handoff is not null)
  and not exists (select 1 from ${taskInteractions}
    where ${taskInteractions.companyId} = ${tasks.companyId} and ${taskInteractions.taskId} = ${tasks.id}
      and ${taskInteractions.status} = 'pending' and ${taskInteractions.kind} = 'approve'
      and ${taskInteractions.payload} #>> '{effect,kind}' in ('complete_task', 'send_out')
      and ${taskInteractions.payload} #>> '{effect,taskId}' = ${tasks.id}::text))`;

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
      stoppedBehind: stoppedBehindCount(companyId),
      waitingSince: waitingSinceAt(userId),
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
            needsGenericTaskReview,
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
          and(
            or(
              inArray(tasks.blockedReasonCode, [...NEEDS_YOU_CODES]),
              /*
               * `inactivity` is the one cause whose answer depends on its own params, so it is not in the list.
               *
               * The list is the set of causes that are always the operator's. A silent run is his only once the
               * watchdog calls it critical; before that the watchdog is still watching. Reading the list alone
               * dropped the critical ones too, so an agent that had gone quiet and been given up on never
               * reached him at all. `isNeedsYou` has always known this; the query did not.
               */
              and(eq(tasks.blockedReasonCode, "inactivity"), sql`${tasks.blockedReasonParams} ->> 'level' = 'critical'`),
            ),
            notInArray(tasks.status, ["done", "cancelled"]),
          ),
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

export async function unarchiveInboxTask(db: Executor, companyId: string, taskId: string, userId: string): Promise<void> {
  await db.delete(taskInboxArchives).where(and(eq(taskInboxArchives.companyId, companyId), eq(taskInboxArchives.taskId, taskId), eq(taskInboxArchives.userId, userId)));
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

export async function clearDismissal(db: Executor, taskId: string, userId: string): Promise<void> {
  await db.delete(taskInboxDismissals).where(and(eq(taskInboxDismissals.taskId, taskId), eq(taskInboxDismissals.userId, userId)));
}

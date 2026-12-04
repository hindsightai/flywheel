import { and, asc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { runs, taskActivity, taskRelations, tasks, type Executor } from "@hindsight-os/db";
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

/** Include closed tasks: a task can reopen while its dependency edges still exist. */
export async function hasBlockingPath(db: Executor, companyId: string, from: string, to: string): Promise<boolean> {
  const rows = await db.execute(sql`
    with recursive blocked(id) as (
      values (${from}::uuid)
      union
      select r.related_task_id from blocked b
      join ${taskRelations} r on r.company_id = ${companyId} and r.task_id = b.id and r.kind = 'blocks'
    )
    select 1 from blocked where id = ${to}
  `);
  return rows.length > 0;
}

/** A revision handoff records the exact return edge on the review's thread. */
export async function reviewsAwaitingRevision(db: Executor, companyId: string, authorId: string) {
  return db.execute<{ id: string; identifier: string }>(sql`
    select distinct review.id, review.identifier from ${taskRelations} r join ${taskActivity} receipt
      on receipt.company_id = r.company_id and receipt.task_id = r.related_task_id and receipt.kind = 'relation_removed'
      and receipt.data->>'returnRelationId' = r.id::text and receipt.data ? 'revisionCommentId'
    join ${tasks} review on review.id = r.related_task_id and review.status not in ('done','cancelled')
    where r.company_id = ${companyId} and r.task_id = ${authorId} and r.kind = 'blocks'
    order by review.id
  `);
}

/** Match both exact edge IDs and the agent run that re-blocked its own revision after the handoff. */
export async function reciprocalRevisionHandoffs(tx: Executor) {
  return tx.execute<{ companyId: string; authorId: string; reviewId: string; reverseId: string; commentId: string }>(sql`
    select distinct on (rev.id) rev.company_id as "companyId", rev.related_task_id as "authorId", rev.task_id as "reviewId",
      rev.id as "reverseId", receipt.data->>'revisionCommentId' as "commentId"
    from ${taskRelations} rev join ${taskRelations} ret on ret.company_id = rev.company_id
      and ret.kind = 'blocks' and ret.task_id = rev.related_task_id and ret.related_task_id = rev.task_id
    join ${tasks} author on author.id = ret.task_id and author.assignee_kind = 'agent' and author.status = 'blocked'
    join ${tasks} review on review.id = rev.task_id and review.assignee_kind = 'agent' and review.status = 'blocked'
    join ${taskActivity} receipt on receipt.task_id = review.id and receipt.actor_kind = 'agent' and receipt.actor_id = review.assignee_id
      and receipt.kind = 'relation_removed' and receipt.data->>'returnRelationId' = ret.id::text and receipt.data ? 'revisionCommentId'
    join ${taskActivity} added on added.task_id = author.id and added.kind = 'relation_added' and added.data->>'relationId' = rev.id::text
      and added.actor_kind = 'agent' and added.actor_id = author.assignee_id
    join ${runs} run on run.id::text = added.data->>'runId' and run.task_id = author.id and run.agent_id = author.assignee_id
    where rev.kind = 'blocks' and rev.created_at >= receipt.created_at and run.status in ('completed', 'failed', 'cancelled')
    order by rev.id, receipt.created_at desc, receipt.id desc limit 50
  `);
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

/** Tasks that `block` this one and are done: the inputs whose results the run prompt carries. Oldest first. */
export async function listDoneBlockersForTask(db: Executor, companyId: string, taskId: string): Promise<TaskRow[]> {
  const rows = await db
    .select({ task: tasks })
    .from(taskRelations)
    .innerJoin(tasks, eq(tasks.id, taskRelations.taskId))
    .where(and(eq(taskRelations.companyId, companyId), eq(taskRelations.kind, "blocks"), eq(taskRelations.relatedTaskId, taskId), eq(tasks.status, "done")))
    .orderBy(asc(tasks.id));
  return rows.map((row) => row.task);
}

/** For each of the tasks, the open tasks that block it: pairs of the waiting task and its blocker. */
export async function listOpenBlockersForTasks(db: Executor, companyId: string, taskIds: string[]): Promise<{ taskId: string; blockerId: string }[]> {
  if (taskIds.length === 0) return [];
  return db
    .select({ taskId: taskRelations.relatedTaskId, blockerId: tasks.id })
    .from(taskRelations)
    .innerJoin(tasks, eq(tasks.id, taskRelations.taskId))
    .where(and(eq(taskRelations.companyId, companyId), eq(taskRelations.kind, "blocks"), inArray(taskRelations.relatedTaskId, taskIds), notInArray(tasks.status, ["done", "cancelled"])))
    .orderBy(asc(tasks.id));
}

export interface BlockingStepRow {
  id: string;
  identifier: string;
  title: string;
  status: string;
  depth: number;
  assigneeKind: string | null;
  assigneeId: string | null;
  blocked: boolean;
}

/**
 * Every open task between this one and the work starting, nearest first.
 *
 * The task page showed the first hop only: "Blocked by SMFLOR-5", full stop. SMFLOR-5 was itself blocked, and so
 * was the one behind it, so finding the task anybody was actually working on meant opening three pages. I did it
 * with SQL four times in one morning, which the Boss cannot.
 *
 * It walks the same two edges a dependency really travels: the `blocks` relation an agent draws, and the
 * identifiers it writes into `blocked_reason_params.blocker` when it stops its own work. The identifier match is
 * anchored both sides so VPRG-6 does not match VPRG-26. Six steps is the cap, which is far past any real ladder.
 */
export async function listBlockingChain(db: Executor, companyId: string, taskId: string): Promise<BlockingStepRow[]> {
  const rows = await db.execute(sql`
    with recursive chain as (
      select t.id, t.identifier, t.title, t.status, 1 as depth,
             t.assignee_kind, t.assignee_id, t.blocked_reason_code, t.blocked_reason_params
      from ${tasks} t
      where t.company_id = ${companyId}
        and t.status not in ('done', 'cancelled')
        and exists (
          select 1 from ${taskRelations} r
          where r.kind = 'blocks' and r.task_id = t.id and r.related_task_id = ${taskId}
        )
      union
      select t.id, t.identifier, t.title, t.status, c.depth + 1,
             t.assignee_kind, t.assignee_id, t.blocked_reason_code, t.blocked_reason_params
      from chain c
      join ${tasks} t
        on t.company_id = ${companyId}
       and t.status not in ('done', 'cancelled')
       and c.depth < 6
       and t.id <> ${taskId}
       and (
         exists (
           select 1 from ${taskRelations} r
           where r.kind = 'blocks' and r.task_id = t.id and r.related_task_id = c.id
         )
         or (
           c.blocked_reason_code = 'dependency'
           and (c.blocked_reason_params ->> 'blocker') ~ ('(^|[^A-Za-z0-9-])' || t.identifier || '([^0-9]|$)')
         )
       )
    )
    select id, identifier, title, status, min(depth)::int as depth, assignee_kind, assignee_id,
           (blocked_reason_code is not null) as blocked
    from chain
    group by id, identifier, title, status, assignee_kind, assignee_id, blocked_reason_code
    order by min(depth), identifier
  `);
  return (rows as unknown as Record<string, unknown>[]).map((row) => ({
    id: String(row.id),
    identifier: String(row.identifier),
    title: String(row.title),
    status: String(row.status),
    depth: Number(row.depth),
    assigneeKind: row.assignee_kind === null ? null : String(row.assignee_kind),
    assigneeId: row.assignee_id === null ? null : String(row.assignee_id),
    blocked: row.blocked === true,
  }));
}

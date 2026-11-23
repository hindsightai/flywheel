import { and, asc, eq, exists, inArray, lt, notInArray, or, sql } from "drizzle-orm";
import { artifacts, rules, taskInteractions, tasks, type Executor } from "@hindsight-os/db";
import { interactionHoldsTask, type DeliveryStatus, type InteractionKind, type InteractionStatus, type RequestEffect, type TaskInteraction } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type InteractionRow = typeof taskInteractions.$inferSelect;

/** Pending is the only status that holds a task; the inbox and the recompute both read this set. */
export const OPEN_INTERACTION_STATUSES = ["pending"] as const satisfies readonly InteractionStatus[];

export function toTaskInteraction(row: InteractionRow): TaskInteraction {
  return {
    id: row.id,
    companyId: row.companyId,
    taskId: row.taskId,
    kind: row.kind as InteractionKind,
    status: row.status as InteractionStatus,
    title: row.title,
    payload: row.payload,
    result: row.result ?? null,
    requestedByAgentId: row.requestedByAgentId,
    sourceRunId: row.sourceRunId,
    resolvedBy: toActor(row.resolvedByKind, row.resolvedById),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    delivery: row.delivery as DeliveryStatus,
    deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
    pendingSince: row.pendingSince.toISOString(),
    changesRequested: row.changesRequested,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function insertInteraction(db: Executor, row: typeof taskInteractions.$inferInsert): Promise<InteractionRow> {
  const [inserted] = await db.insert(taskInteractions).values(row).returning();
  if (!inserted) throw new Error("insert into task_interactions returned no row");
  return inserted;
}

export async function findInteraction(db: Executor, companyId: string, id: string): Promise<InteractionRow | null> {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.id, id)))
    .limit(1);
  return row ?? null;
}

/** `FOR UPDATE`: two Approve clicks on one card must not both create the suggested tasks. */
export async function lockInteraction(db: Executor, companyId: string, id: string): Promise<InteractionRow | null> {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.id, id)))
    .limit(1)
    .for("update");
  return row ?? null;
}

export async function updateInteraction(db: Executor, id: string, changes: Partial<typeof taskInteractions.$inferInsert>, onlyIfStatus?: InteractionRow["status"]): Promise<InteractionRow | null> {
  const [row] = await db
    .update(taskInteractions)
    .set({ ...changes, updatedAt: new Date() })
    .where(onlyIfStatus ? and(eq(taskInteractions.id, id), eq(taskInteractions.status, onlyIfStatus)) : eq(taskInteractions.id, id))
    .returning();
  return row ?? null;
}

export async function listInteractionsForTask(db: Executor, companyId: string, taskId: string): Promise<InteractionRow[]> {
  return db
    .select()
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId)))
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id));
}

/** Pending rows of the company on open tasks, oldest first: Waiting on you and the inbox read this. A closed task owes nothing. */
export async function listPendingInteractions(db: Executor, companyId: string): Promise<InteractionRow[]> {
  const openTask = db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.id, taskInteractions.taskId), notInArray(tasks.status, ["done", "cancelled"])));
  return db
    .select()
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), inArray(taskInteractions.status, [...OPEN_INTERACTION_STATUSES]), exists(openTask)))
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id));
}

/**
 * Part C3: a person's yes to a held merge or close marks the request while GitHub acts. The mark has a lease of 5 minutes,
 * so a server that stopped during the act does not hold the request for ever.
 */
const ACTING_LEASE_MS = 5 * 60_000;

/** True when a yes to this request is being carried out now. */
export function actingNow(payload: unknown): boolean {
  const at = (payload as { actingSince?: unknown } | null)?.actingSince;
  return typeof at === "string" && Date.now() - Date.parse(at) < ACTING_LEASE_MS;
}

/** The payload with no acting mark. */
export function withoutActing(payload: Record<string, unknown>): Record<string, unknown> {
  const { actingSince: _actingSince, ...rest } = payload;
  return rest;
}

/** The act ended with no decision written, so the request takes decisions again. */
export async function clearActingMark(db: Executor, id: string): Promise<void> {
  await db.update(taskInteractions).set({ payload: sql`${taskInteractions.payload} - 'actingSince'`, updatedAt: new Date() }).where(eq(taskInteractions.id, id));
}

/** A task closed. Every request still pending on it is withdrawn, by nobody. Returns the effect of each, or null when it carries none. */
export async function withdrawPendingForTask(db: Executor, companyId: string, taskId: string): Promise<(RequestEffect | null)[]> {
  const rows = await db
    .update(taskInteractions)
    .set({ status: "withdrawn", resolvedAt: new Date(), resolvedByKind: null, resolvedById: null, updatedAt: new Date() })
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.taskId, taskId),
        inArray(taskInteractions.status, [...OPEN_INTERACTION_STATUSES]),
        // A request whose yes is being carried out is not withdrawn. Its decision is written next.
        sql`coalesce((${taskInteractions.payload}->>'actingSince')::timestamptz, 'epoch'::timestamptz) < now() - interval '5 minutes'`,
      ),
    )
    .returning({ payload: taskInteractions.payload });
  return rows.map((row) => (row.payload as { effect?: RequestEffect | null }).effect ?? null);
}

/**
 * Withdraws the agent's own pending question that its block on this task made. A block that needs the person turns
 * its reason into a question with no options. When the same agent then asks properly, the person saw two cards
 * about one problem, and the first offered only "Something else".
 */
export async function withdrawBlockQuestion(db: Executor, companyId: string, taskId: string, agentId: string): Promise<number> {
  const rows = await db
    .update(taskInteractions)
    .set({ status: "withdrawn", resolvedAt: new Date(), resolvedByKind: null, resolvedById: null, updatedAt: new Date() })
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.taskId, taskId),
        eq(taskInteractions.requestedByAgentId, agentId),
        eq(taskInteractions.status, "pending"),
        sql`${taskInteractions.payload}->>'fromBlock' = 'true'`,
      ),
    )
    .returning({ id: taskInteractions.id });
  return rows.length;
}

/** True when the person still owes an answer on this task: a pending `approve` request or a pending setup request. */
export async function personOwesOnTask(db: Executor, companyId: string, taskId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: taskInteractions.id })
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.taskId, taskId),
        eq(taskInteractions.status, "pending"),
        or(eq(taskInteractions.kind, "approve"), sql`${taskInteractions.payload}->>'setup' = 'true'`),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** True when an `approve` request on this task waits on the person. */
export async function approvePendingOnTask(db: Executor, companyId: string, taskId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: taskInteractions.id })
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId), eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "pending")))
    .limit(1);
  return row !== undefined;
}

/** The tasks whose `approve` request the person sent back for a change, oldest first. */
export async function listChangeRequestedTaskIds(db: Executor, companyId: string): Promise<string[]> {
  const rows = await db
    .select({ taskId: taskInteractions.taskId })
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "change_requested")))
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id));
  return [...new Set(rows.map((row) => row.taskId))];
}

/** The oldest open request that holds the task. The question about a note of the person (Task C1) never does. */
export async function findPendingForTask(db: Executor, companyId: string, taskId: string): Promise<InteractionRow | null> {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId), inArray(taskInteractions.status, [...OPEN_INTERACTION_STATUSES]), holdsTaskSql))
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id))
    .limit(1);
  return row ?? null;
}

/**
 * Plan 2026-11-22, Task C1: the SQL form of `interactionHoldsTask`. A request with `blocksTask: false` never matches,
 * so the question about a note of the person changes nothing about its task.
 */
export const holdsTaskSql = sql`coalesce(${taskInteractions.payload}->>'blocksTask', '') <> 'false'`;

/** A request blocks its task when it holds the task and is not optional. An optional request holds nothing either. */
export function requestBlocksTask(payload: Record<string, unknown> | null | undefined): boolean {
  return interactionHoldsTask(payload) && payload?.optional !== true;
}

/** The oldest open request on one task that blocks it: the cause the task waits on. */
export async function findBlockingPendingForTask(db: Executor, companyId: string, taskId: string): Promise<InteractionRow | null> {
  return (await listPendingForTask(db, companyId, taskId)).find((row) => requestBlocksTask(row.payload)) ?? null;
}

/** Every open request on one task, oldest first. */
export async function listPendingForTask(db: Executor, companyId: string, taskId: string): Promise<InteractionRow[]> {
  return db
    .select()
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId), inArray(taskInteractions.status, [...OPEN_INTERACTION_STATUSES])))
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id));
}

/** Answers whose wake never landed: `delivery` still pending or failed, under the attempt ceiling, older than the grace. */
export async function listUndelivered(db: Executor, before: Date, maxAttempts: number): Promise<InteractionRow[]> {
  return db
    .select()
    .from(taskInteractions)
    .where(
      and(
        or(eq(taskInteractions.delivery, "pending"), eq(taskInteractions.delivery, "failed")),
        lt(taskInteractions.updatedAt, before),
        lt(taskInteractions.deliveryAttempts, maxAttempts),
      ),
    )
    .orderBy(asc(taskInteractions.updatedAt))
    .limit(50);
}

/** An `approve` request waits on the person while pending, and on the agent while a change is asked. Both are open. */
export const OPEN_APPROVE_STATUSES = ["pending", "change_requested"] as const satisfies readonly InteractionStatus[];

/** The open `approve` request whose effect has this kind and names this task. A second try uses it. */
export async function findOpenApproveForTaskEffect(db: Executor, companyId: string, effectKind: string, taskId: string): Promise<InteractionRow | null> {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.kind, "approve"),
        inArray(taskInteractions.status, [...OPEN_APPROVE_STATUSES]),
        sql`${taskInteractions.payload}->'effect'->>'kind' = ${effectKind}`,
        sql`${taskInteractions.payload}->'effect'->>'taskId' = ${taskId}`,
      ),
    )
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id))
    .limit(1);
  return row ?? null;
}

/**
 * The open `approve` requests that one of these rule rows held, oldest first, locked. A rule change reads each one
 * again. The ids are every row of one rule, because a request names the row that held it.
 */
export async function lockRequestsHeldBy(tx: Executor, companyId: string, ruleIds: string[]): Promise<InteractionRow[]> {
  if (ruleIds.length === 0) return [];
  return tx
    .select()
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.kind, "approve"),
        inArray(taskInteractions.status, [...OPEN_APPROVE_STATUSES]),
        sql`${taskInteractions.payload}->>'ruleId' in (${sql.join(
          ruleIds.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      ),
    )
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id))
    .for("update");
}

/**
 * Task A5: the open `approve` requests of held tool calls on one connection, oldest first, locked. A change of a
 * tool's permission reads each one again.
 */
export async function lockToolCallRequests(tx: Executor, companyId: string, connectionId: string): Promise<InteractionRow[]> {
  return tx
    .select()
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.kind, "approve"),
        inArray(taskInteractions.status, [...OPEN_APPROVE_STATUSES]),
        sql`${taskInteractions.payload}->'effect'->>'kind' = 'run_tool_call'`,
        sql`${taskInteractions.payload}->'call'->>'connectionId' = ${connectionId}`,
      ),
    )
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id))
    .for("update");
}

/**
 * Task A7: each connection that has a pending `approve` request of a held tool call, with its organization. It locks
 * nothing. The start phase reads the requests of each connection again with `lockToolCallRequests`.
 */
export async function listConnectionsWithPendingToolCalls(db: Executor): Promise<Array<{ companyId: string; connectionId: string }>> {
  const connectionId = sql<string>`${taskInteractions.payload}->'call'->>'connectionId'`;
  const rows = await db
    .selectDistinct({ companyId: taskInteractions.companyId, connectionId })
    .from(taskInteractions)
    .where(and(eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "pending"), sql`${taskInteractions.payload}->'effect'->>'kind' = 'run_tool_call'`, sql`${connectionId} is not null`))
    .orderBy(asc(taskInteractions.companyId), asc(connectionId));
  return rows;
}

/**
 * The pending `approve` requests that these rule rows hold, each with the function of its task. It locks nothing:
 * the card reads it to say what a stop lets go ahead. A stop reads the rows again under the lock.
 */
export async function listPendingHeldBy(db: Executor, companyId: string, ruleIds: string[]): Promise<Array<{ id: string; payload: Record<string, unknown>; functionId: string | null }>> {
  if (ruleIds.length === 0) return [];
  return db
    .select({ id: taskInteractions.id, payload: taskInteractions.payload, functionId: tasks.businessFunctionId })
    .from(taskInteractions)
    .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.kind, "approve"),
        eq(taskInteractions.status, "pending"),
        sql`${taskInteractions.payload}->>'ruleId' in (${sql.join(
          ruleIds.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      ),
    );
}

/** The function of the task one request waits on. Null for a request of a task with no function, or no such request. */
export async function functionOfRequest(db: Executor, companyId: string, requestId: string): Promise<string | null | undefined> {
  const [row] = await db
    .select({ functionId: tasks.businessFunctionId })
    .from(taskInteractions)
    .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.id, requestId)))
    .limit(1);
  return row ? row.functionId : undefined;
}

/**
 * Part C5: the open `approve` request whose effect has this kind and this value in one field, or null. A second ask of
 * a held act finds the request that waits.
 */
export async function findOpenApproveForEffect(db: Executor, companyId: string, effectKind: string, field: string, value: string): Promise<InteractionRow | null> {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.kind, "approve"),
        inArray(taskInteractions.status, [...OPEN_APPROVE_STATUSES]),
        sql`${taskInteractions.payload}->'effect'->>'kind' = ${effectKind}`,
        sql`${taskInteractions.payload}->'effect'->>${field} = ${value}`,
      ),
    )
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id))
    .limit(1);
  return row ?? null;
}

/** Part C2: the open `approve` request that holds a write of one skill of a team. A second write reuses it. */
export async function findOpenSkillWrite(db: Executor, companyId: string, teamId: string, slug: string): Promise<InteractionRow | null> {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.kind, "approve"),
        inArray(taskInteractions.status, [...OPEN_APPROVE_STATUSES]),
        sql`${taskInteractions.payload}->'effect'->>'kind' = 'write_skill'`,
        sql`${taskInteractions.payload}->'effect'->>'teamId' = ${teamId}`,
        sql`${taskInteractions.payload}->'effect'->>'slug' = ${slug}`,
      ),
    )
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id))
    .limit(1);
  return row ?? null;
}

/** The open `approve` request an agent made on a task with no effect of the server's. Its next request reuses it. */
export async function findOpenOwnApprove(db: Executor, companyId: string, taskId: string, agentId: string, effectKind: string | null): Promise<InteractionRow | null> {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.taskId, taskId),
        eq(taskInteractions.kind, "approve"),
        eq(taskInteractions.requestedByAgentId, agentId),
        inArray(taskInteractions.status, [...OPEN_APPROVE_STATUSES]),
        effectKind === null ? sql`${taskInteractions.payload}->'effect' is null` : sql`${taskInteractions.payload}->'effect'->>'kind' = ${effectKind}`,
      ),
    )
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id))
    .limit(1);
  return row ?? null;
}

/**
 * The `approve` requests a rule sends out by itself, that are due now, oldest first.
 *
 * The due time is computed here: when the request became pending, plus the hours the rule allows now. The rule is
 * the current row of its chain, active, and holding a deliverable. A request whose rule sets no hours is not due.
 */
export async function listOverdueRuleRequests(db: Executor, now: Date, limit: number): Promise<InteractionRow[]> {
  const due = await db.execute<{ id: string }>(sql`
    with recursive held as (
      select i.id, i.pending_since, (i.payload ->> 'ruleId')::uuid as rule_id
      from ${taskInteractions} i
      where i.kind = 'approve'
        and i.status = 'pending'
        and i.payload -> 'effect' ->> 'kind' = 'send_out'
        and i.payload ->> 'ruleId' is not null
    ),
    chain as (
      select h.id as request_id, r.id as rule_id, r.retired_at
      from held h
      join ${rules} r on r.id = h.rule_id
      union all
      select c.request_id, n.id, n.retired_at
      from chain c
      join ${rules} n on n.replaces_rule_id = c.rule_id
      where c.retired_at is not null
    )
    select h.id
    from held h
    join chain c on c.request_id = h.id and c.retired_at is null
    join ${rules} r on r.id = c.rule_id
    where r.status = 'active'
      and r.act = 'send_out_deliverable'
      and r.setting ? 'publishAfterHours'
      and h.pending_since + ((r.setting ->> 'publishAfterHours')::numeric * interval '1 hour') <= ${now.toISOString()}::timestamptz
    order by h.pending_since, h.id
    limit ${limit}
  `);
  const ids = [...due].map((row) => row.id);
  if (ids.length === 0) return [];
  return db
    .select()
    .from(taskInteractions)
    .where(inArray(taskInteractions.id, ids))
    .orderBy(asc(taskInteractions.pendingSince), asc(taskInteractions.id));
}

/** The request a held tool call made. */
export async function findRequestOfToolAction(db: Executor, companyId: string, toolActionRequestId: string): Promise<InteractionRow | null> {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.kind, "approve"),
        sql`${taskInteractions.payload}->'effect'->>'kind' = 'run_tool_call'`,
        sql`${taskInteractions.payload}->'effect'->>'toolActionRequestId' = ${toolActionRequestId}`,
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The open request that holds the hire of this agent. */
export async function findOpenHireRequest(db: Executor, companyId: string, agentId: string): Promise<InteractionRow | null> {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.companyId, companyId),
        eq(taskInteractions.kind, "approve"),
        eq(taskInteractions.status, "pending"),
        sql`${taskInteractions.payload}->'effect'->>'kind' = 'hire_agent'`,
        sql`${taskInteractions.payload}->'effect'->>'agentId' = ${agentId}`,
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * True when the person approved the send-out of this work product, on any of its tasks, and nobody handed over a
 * file after that approval. On 2026-11-19 the person approved Short 1 on "Review the final" at 17:31. The
 * "Sign off the final" task of the same stage then asked for the same approval at 17:31, with the same file.
 */
export async function approvedSinceLastFile(db: Executor, companyId: string, workProductId: string): Promise<boolean> {
  const ofWork = db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId)));
  const [approved] = await db
    .select({ at: sql<string | null>`max(${taskInteractions.resolvedAt})` })
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "accepted"), sql`${taskInteractions.payload}->'effect'->>'kind' = 'send_out'`, inArray(sql`(${taskInteractions.payload}->'effect'->>'taskId')::uuid`, ofWork)));
  if (!approved?.at) return false;
  const [file] = await db
    .select({ at: sql<string | null>`max(${artifacts.createdAt})` })
    .from(artifacts)
    .where(and(eq(artifacts.companyId, companyId), or(eq(artifacts.workProductId, workProductId), inArray(artifacts.taskId, ofWork))));
  return !file?.at || new Date(file.at).getTime() <= new Date(approved.at).getTime();
}

/**
 * When the person last approved this task's review, if they did. On 2026-11-19 the person approved MYORGA-500 at
 * 23:52:11. The Editor's run had started at 23:51:22 and had not seen it, so at 23:53:16 it asked for the same
 * approval again.
 */
export async function lastReviewAcceptedAt(db: Executor, companyId: string, taskId: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: sql<string | null>`max(${taskInteractions.resolvedAt})` })
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId), eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "accepted"), sql`${taskInteractions.payload}->'effect'->>'kind' = 'complete_task'`, sql`${taskInteractions.payload}->'effect'->>'taskId' = ${taskId}`));
  return row?.at ? new Date(row.at) : null;
}

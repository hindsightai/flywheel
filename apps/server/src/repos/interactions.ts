import { and, asc, eq, inArray, lt, lte, or, sql } from "drizzle-orm";
import { taskInteractions, type Executor } from "@hindsight-os/db";
import type { DeliveryStatus, InteractionKind, InteractionStatus, TaskInteraction } from "@hindsight-os/shared";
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

export async function updateInteraction(db: Executor, id: string, changes: Partial<typeof taskInteractions.$inferInsert>): Promise<InteractionRow | null> {
  const [row] = await db
    .update(taskInteractions)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(taskInteractions.id, id))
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

/** Pending rows of the company, oldest first: the inbox's decision list and the blocker recompute. */
export async function listPendingInteractions(db: Executor, companyId: string): Promise<InteractionRow[]> {
  return db
    .select()
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), inArray(taskInteractions.status, [...OPEN_INTERACTION_STATUSES])))
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id));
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

export async function findPendingForTask(db: Executor, companyId: string, taskId: string): Promise<InteractionRow | null> {
  const [row] = await db
    .select()
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId), inArray(taskInteractions.status, [...OPEN_INTERACTION_STATUSES])))
    .orderBy(asc(taskInteractions.createdAt), asc(taskInteractions.id))
    .limit(1);
  return row ?? null;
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

/** Pending `approve` requests a rule held, pending since before `before`, oldest first. The overdue sweep reads them. */
export async function listOverdueRuleRequests(db: Executor, before: Date, limit: number): Promise<InteractionRow[]> {
  return db
    .select()
    .from(taskInteractions)
    .where(
      and(
        eq(taskInteractions.kind, "approve"),
        eq(taskInteractions.status, "pending"),
        lte(taskInteractions.pendingSince, before),
        sql`${taskInteractions.payload}->'effect'->>'kind' = 'send_out'`,
        sql`${taskInteractions.payload}->>'ruleId' is not null`,
      ),
    )
    .orderBy(asc(taskInteractions.pendingSince))
    .limit(limit);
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

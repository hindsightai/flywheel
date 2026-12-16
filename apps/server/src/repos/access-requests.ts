import { declaredAccessNeed, type AccessNeed } from "@hindsight-os/shared";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { accessRequests, agentWakeupRequests, requestThreadSources, requestThreads, runs, tasks, type Executor } from "@hindsight-os/db";
import type { AccessRequest, Actor } from "@hindsight-os/shared";
import { actorPair, toActor } from "../db/actors";

export type AccessRequestRow = typeof accessRequests.$inferSelect;
export type NewAccessRequestRow = typeof accessRequests.$inferInsert;

/** The account as the boss reads it. `account` is the key; an ask of a function that shares its entry shows its name. */
export const shownAccount = (row: Pick<AccessRequestRow, "account" | "shownAs">): string => row.shownAs ?? row.account;

export function toAccessRequest(row: AccessRequestRow): AccessRequest {
  const need = declaredAccessNeed(row.identity, row.target);
  return {
    id: row.id,
    companyId: row.companyId,
    account: shownAccount(row),
    ...(need && { need }),
    ...(row.teamId ? { teamId: row.teamId } : {}),
    ...(row.businessFunctionId ? { businessFunctionId: row.businessFunctionId } : {}),
    ...(row.lastCheck ? { lastCheck: row.lastCheck } : {}),
    purpose: row.purpose,
    ...(row.target ? { target: row.target } : {}),
    ...(row.target || row.handoff?.ready ? { verifying: row.status === "pending" && row.handoff?.ready === true } : {}),
    origins: row.origins,
    requestedBy: toActor(row.requestedByKind, row.requestedById),
    status: row.informationAnswered ? "answered" : row.status,
    connectionId: row.connectionId,
    taskId: row.taskId,
    identity: row.identity,
    kind: (row.kind as AccessRequest["kind"]) ?? null,
    // The service fills these two on the person's read. The agent's read keeps them null.
    ways: null,
    sameLogin: null,
    seenInBrowser: row.seenInBrowser,
    decidedBy: toActor(row.decidedByKind, row.decidedById),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function insertAccessRequest(db: Executor, row: NewAccessRequestRow): Promise<AccessRequestRow> {
  const [inserted] = await db.insert(accessRequests).values(row).returning();
  if (!inserted) throw new Error("insert into access_requests returned no row");
  return inserted;
}

/** Oldest first, like the secret proposals': the ask that has waited longest is the one to answer next. */
export async function listAccessRequests(db: Executor, companyId: string): Promise<AccessRequestRow[]> {
  return db.select().from(accessRequests).where(eq(accessRequests.companyId, companyId)).orderBy(asc(accessRequests.createdAt), asc(accessRequests.id));
}

/** What the inbox and the Chief's desk both read: the asks nobody has answered. */
export async function listPendingAccessRequests(db: Executor, companyId: string): Promise<AccessRequestRow[]> {
  return db
    .select()
    .from(accessRequests)
    .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.status, "pending")))
    .orderBy(asc(accessRequests.createdAt), asc(accessRequests.id));
}

/** The answered requests that a run of the task made, oldest answer first. The next run of the task reads each answer. */
export async function listAnsweredAskedFromTask(db: Executor, companyId: string, taskId: string): Promise<AccessRequestRow[]> {
  return db
    .select()
    .from(accessRequests)
    .where(
      and(
        eq(accessRequests.companyId, companyId),
        ne(accessRequests.status, "pending"),
        inArray(accessRequests.sourceRunId, db.select({ id: runs.id }).from(runs).where(and(eq(runs.companyId, companyId), eq(runs.taskId, taskId)))),
      ),
    )
    .orderBy(asc(accessRequests.decidedAt), asc(accessRequests.id));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findAccessRequest(db: Executor, companyId: string, id: string): Promise<AccessRequestRow | null> {
  const [row] = await db.select().from(accessRequests).where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.id, id))).limit(1);
  return row ?? null;
}

/** `for update`, because a connect and a decline arriving together must not both decide the same ask. */
export async function lockAccessRequest(db: Executor, companyId: string, id: string): Promise<AccessRequestRow | null> {
  const [row] = await db.select().from(accessRequests).where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.id, id))).limit(1).for("update");
  return row ?? null;
}

/** The thread owns visibility even when two teams share the same browser login scope. */
export async function findPendingAccessNeed(tx: Executor, companyId: string, teamId: string | null, recipient: string | null,
  need: AccessNeed, storageKey: string): Promise<AccessRequestRow | undefined> {
  const [match] = await tx.select({ row: accessRequests }).from(accessRequests)
    .leftJoin(requestThreadSources, and(eq(requestThreadSources.companyId, companyId), eq(requestThreadSources.sourceKind, "access_request"),
      sql`${requestThreadSources.sourceId} = ${accessRequests.id}::text`))
    .leftJoin(requestThreads, and(eq(requestThreads.companyId, companyId), eq(requestThreads.id, requestThreadSources.threadId)))
    .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.status, "pending"), eq(accessRequests.identity, need.serviceRef),
      sql`${accessRequests.target}->>'operation' = ${need.operation}`,
      sql`coalesce(${accessRequests.target}->>'scope', 'resource') = ${need.resource.kind}`,
      need.resource.kind === "resource" ? sql`${accessRequests.target}->>'resourceId' = ${need.resource.id}` : undefined,
      sql`(${accessRequests.target}->'requiredAccount') is not distinct from ${need.requiredAccount ? JSON.stringify(need.requiredAccount) : null}::jsonb`,
      sql`((${requestThreads.id} is not null and ${requestThreads.teamId} is not distinct from ${teamId}::uuid
        and ${requestThreads.recipientUserId} is not distinct from ${recipient}::uuid)
        or (${requestThreads.id} is null and ${accessRequests.account} = ${storageKey}))`))
    .orderBy(asc(accessRequests.createdAt), asc(accessRequests.id)).limit(1);
  return match?.row;
}

export async function listPendingInScope(db: Executor, companyId: string, teamId: string | null) {
  return db.select().from(accessRequests).where(and(eq(accessRequests.companyId, companyId),
    teamId ? eq(accessRequests.teamId, teamId) : isNull(accessRequests.teamId), eq(accessRequests.status, "pending")))
    .orderBy(asc(accessRequests.createdAt), asc(accessRequests.id));
}

/** A feedback task and the run woken to handle the same Inbox reply share its message ID. */
export async function accessReplyOfRun(db: Executor, companyId: string, runId: string | null) {
  if (!runId) return null;
  const [row] = await db.select({ note: tasks.noteSourceId, payload: agentWakeupRequests.payload }).from(runs)
    .leftJoin(tasks, and(eq(tasks.id, runs.taskId), eq(tasks.companyId, runs.companyId)))
    .leftJoin(agentWakeupRequests, and(eq(agentWakeupRequests.id, runs.wakeId), eq(agentWakeupRequests.companyId, runs.companyId)))
    .where(and(eq(runs.companyId, companyId), eq(runs.id, runId)));
  const replies = row?.payload?.requestThreadReplies;
  // Coalesced wakes can describe several separate decisions. Only a single reply identifies this decision.
  if (Array.isArray(replies) && replies.length) {
    return replies.length === 1 && typeof replies[0]?.messageId === "string" ? replies[0].messageId as string : null;
  }
  return row?.note?.startsWith("inbox:") ? row.note.slice(6) : null;
}

/**
 * The pending sign-in a connect task carries, locked, so a decline on the task can close it.
 *
 * `for update`, and taken before the lock on the task's request. The decide route locks the sign-in first, so a
 * decline on the task takes the two in the same order, and the two paths cannot deadlock.
 */
export async function lockPendingByTask(db: Executor, companyId: string, taskId: string): Promise<AccessRequestRow | null> {
  const [row] = await db
    .select()
    .from(accessRequests)
    .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.taskId, taskId), eq(accessRequests.status, "pending")))
    .limit(1)
    .for("update");
  return row ?? null;
}

/** Agent asks follow the task of their source run. Cancelling it retires the ask even when it was not setup work. */
export async function lockPendingRunAsksForTask(db: Executor, companyId: string, taskId: string) {
  return db.select().from(accessRequests).where(and(
    eq(accessRequests.companyId, companyId), eq(accessRequests.status, "pending"),
    sql`exists (select 1 from ${runs} where ${runs.companyId} = ${companyId}
      and ${runs.id} = ${accessRequests.sourceRunId} and ${runs.taskId} = ${taskId})`,
  )).orderBy(asc(accessRequests.id)).for("update");
}

export async function updateAccessRequest(db: Executor, id: string, changes: Partial<NewAccessRequestRow>): Promise<AccessRequestRow | null> {
  const [row] = await db.update(accessRequests).set(changes).where(eq(accessRequests.id, id)).returning();
  return row ?? null;
}

/** The one shape of a decided ask: who answered, when, and the connection a `connected` answer names. */
export async function decideAccessRequest(db: Executor, id: string, status: AccessRequestRow["status"], by: Actor | null, connectionId: string | null): Promise<AccessRequestRow | null> {
  const decider = actorPair(by);
  return updateAccessRequest(db, id, { status, connectionId, decidedByKind: decider.kind, decidedById: decider.id, decidedAt: new Date() });
}


/** A run-bound access request can hold work without claiming its source task as a setup task. */
export async function findAgentAccessRequestForTask(db: Executor, companyId: string, taskId: string, agentId: string) {
  const [row] = await db.select({ id: accessRequests.id }).from(accessRequests)
    .innerJoin(runs, eq(runs.id, accessRequests.sourceRunId))
    .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.requestedByKind, "agent"),
      eq(accessRequests.requestedById, agentId), eq(accessRequests.status, "pending"), eq(runs.taskId, taskId)))
    .limit(1);
  return row ?? null;
}

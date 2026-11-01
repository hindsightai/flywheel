import { and, asc, eq } from "drizzle-orm";
import { accessRequests, type Executor } from "@hindsight-os/db";
import type { AccessRequest, Actor } from "@hindsight-os/shared";
import { actorPair, toActor } from "../db/actors";

export type AccessRequestRow = typeof accessRequests.$inferSelect;
export type NewAccessRequestRow = typeof accessRequests.$inferInsert;

export function toAccessRequest(row: AccessRequestRow): AccessRequest {
  return {
    id: row.id,
    companyId: row.companyId,
    account: row.account,
    purpose: row.purpose,
    origins: row.origins,
    requestedBy: toActor(row.requestedByKind, row.requestedById),
    status: row.status,
    connectionId: row.connectionId,
    caseId: row.caseId,
    taskId: row.taskId,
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

/** The sentence behind the 409: the partial unique index is the backstop, this is what names the account. */
export async function findPendingByAccount(db: Executor, companyId: string, account: string): Promise<AccessRequestRow | null> {
  const [row] = await db
    .select()
    .from(accessRequests)
    .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.account, account), eq(accessRequests.status, "pending")))
    .limit(1);
  return row ?? null;
}

/**
 * The pending ask a connect work item carries, locked, so a decline on the work item can close it.
 *
 * `for update`, and taken before the case lock. The decide route locks the ask first and then the case, so a
 * decline on the work item takes the two in the same order, and the two paths cannot deadlock.
 */
export async function lockPendingByCase(db: Executor, companyId: string, caseId: string): Promise<AccessRequestRow | null> {
  const [row] = await db
    .select()
    .from(accessRequests)
    .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.caseId, caseId), eq(accessRequests.status, "pending")))
    .limit(1)
    .for("update");
  return row ?? null;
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

export async function updateAccessRequest(db: Executor, id: string, changes: Partial<NewAccessRequestRow>): Promise<AccessRequestRow | null> {
  const [row] = await db.update(accessRequests).set(changes).where(eq(accessRequests.id, id)).returning();
  return row ?? null;
}

/** The one shape of a decided ask: who answered, when, and the connection a `connected` answer names. */
export async function decideAccessRequest(db: Executor, id: string, status: AccessRequestRow["status"], by: Actor | null, connectionId: string | null): Promise<AccessRequestRow | null> {
  const decider = actorPair(by);
  return updateAccessRequest(db, id, { status, connectionId, decidedByKind: decider.kind, decidedById: decider.id, decidedAt: new Date() });
}

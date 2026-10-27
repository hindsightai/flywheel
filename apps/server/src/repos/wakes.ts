import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { agentWakeupRequests, type Executor } from "@hindsight-os/db";
import type { WakeupRequest } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type WakeRow = typeof agentWakeupRequests.$inferSelect;
export type NewWakeRow = typeof agentWakeupRequests.$inferInsert;

export function toWakeupRequest(row: WakeRow): WakeupRequest {
  return {
    id: row.id,
    companyId: row.companyId,
    agentId: row.agentId,
    taskId: row.taskId,
    reason: row.reason,
    status: row.status,
    requestedBy: toActor(row.requestedByKind, row.requestedById),
    payload: row.payload,
    idempotencyKey: row.idempotencyKey,
    coalescedCount: row.coalescedCount,
    coalescedIntoId: row.coalescedIntoId,
    runId: row.runId,
    refusedCode: row.refusedCode,
    notBefore: row.notBefore ? row.notBefore.toISOString() : null,
    claimedAt: row.claimedAt ? row.claimedAt.toISOString() : null,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * A refused or dropped receipt must not hold its cause's key: once the operator fixes what refused it (sets a harness,
 * resumes the agent, reassigns the task), the same trigger is a new wake, not a silent duplicate (Decisions: idempotency).
 */
export const refusedKey = (key: string, id: string): string => `${key}#refused:${id}`;

/** status → refused with the code, resolved now, and the key released (see refusedKey). */
export async function refuseWake(db: Executor, id: string, code: string, now: Date, extra: Partial<Pick<WakeRow, "claimAttempts">> = {}): Promise<void> {
  await db
    .update(agentWakeupRequests)
    .set({ ...extra, status: "refused", refusedCode: code, resolvedAt: now, idempotencyKey: sql`${agentWakeupRequests.idempotencyKey} || '#refused:' || ${agentWakeupRequests.id}` })
    .where(eq(agentWakeupRequests.id, id));
}

/** ON CONFLICT (company_id, idempotency_key) DO NOTHING: a double-delivered trigger is one wake. Returns null on conflict. */
export async function insertWake(db: Executor, row: NewWakeRow): Promise<WakeRow | null> {
  const [inserted] = await db.insert(agentWakeupRequests).values(row).onConflictDoNothing({ target: [agentWakeupRequests.companyId, agentWakeupRequests.idempotencyKey] }).returning();
  return inserted ?? null;
}

export async function findWake(db: Executor, id: string): Promise<WakeRow | null> {
  const [row] = await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.id, id)).limit(1);
  return row ?? null;
}

export async function findPendingWakeForTask(db: Executor, companyId: string, agentId: string, taskId: string): Promise<WakeRow | null> {
  const [row] = await db
    .select()
    .from(agentWakeupRequests)
    .where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.agentId, agentId), eq(agentWakeupRequests.taskId, taskId), eq(agentWakeupRequests.status, "pending")))
    .orderBy(asc(agentWakeupRequests.createdAt))
    .limit(1);
  return row ?? null;
}

export async function bumpCoalesced(db: Executor, id: string, payload: Record<string, unknown>): Promise<void> {
  await db
    .update(agentWakeupRequests)
    .set({ coalescedCount: sql`${agentWakeupRequests.coalescedCount} + 1`, payload })
    .where(eq(agentWakeupRequests.id, id));
}

export async function updateWake(db: Executor, id: string, changes: Partial<Pick<WakeRow, "status" | "runId" | "refusedCode" | "notBefore" | "claimedAt" | "resolvedAt" | "claimAttempts" | "payload" | "coalescedIntoId">>): Promise<void> {
  await db.update(agentWakeupRequests).set(changes).where(eq(agentWakeupRequests.id, id));
}

/** Due pending wakes, oldest first, locked for this tick only (Decisions: one SQL claim). */
export async function claimDueWakes(tx: Executor, limit: number, now: Date): Promise<WakeRow[]> {
  return tx
    .select()
    .from(agentWakeupRequests)
    .where(and(eq(agentWakeupRequests.status, "pending"), or(isNull(agentWakeupRequests.notBefore), lte(agentWakeupRequests.notBefore, now))))
    .orderBy(asc(agentWakeupRequests.createdAt))
    .limit(limit)
    .for("update", { skipLocked: true });
}

/** Deferred wakes for a task whose run just ended, oldest first; promoted back to pending by the run finalizer. */
export async function listDeferredForTask(db: Executor, companyId: string, taskId: string): Promise<WakeRow[]> {
  return db
    .select()
    .from(agentWakeupRequests)
    .where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.taskId, taskId), eq(agentWakeupRequests.status, "deferred")))
    .orderBy(asc(agentWakeupRequests.createdAt));
}

export async function listWakesForAgent(db: Executor, companyId: string, agentId: string, limit = 100): Promise<WakeRow[]> {
  return db
    .select()
    .from(agentWakeupRequests)
    .where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.agentId, agentId)))
    .orderBy(desc(agentWakeupRequests.createdAt))
    .limit(limit);
}

export async function refusePendingWakesForAgent(db: Executor, companyId: string, agentId: string, code: string): Promise<WakeRow[]> {
  return db
    .update(agentWakeupRequests)
    .set({ status: "refused", refusedCode: code, resolvedAt: new Date(), idempotencyKey: sql`${agentWakeupRequests.idempotencyKey} || '#refused:' || ${agentWakeupRequests.id}` })
    .where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.agentId, agentId), inArray(agentWakeupRequests.status, ["pending", "deferred"])))
    .returning();
}

/**
 * Bring a company's budget-parked wakes forward, so a raised cap starts the work now instead of at the end of
 * the window the refusal was counted in. Only the wakes that budget itself parked: a wake waiting on a daily cap
 * or a throttle is waiting on something this raise did not change.
 */
export async function releaseBudgetParkedWakes(db: Executor, companyId: string): Promise<number> {
  const rows = await db
    .update(agentWakeupRequests)
    .set({ notBefore: null })
    .where(
      and(
        eq(agentWakeupRequests.companyId, companyId),
        eq(agentWakeupRequests.status, "pending"),
        inArray(agentWakeupRequests.refusedCode, ["budget_hard_stop", "budget_would_exceed", "budget_unpriced"]),
      ),
    )
    .returning({ id: agentWakeupRequests.id });
  return rows.length;
}

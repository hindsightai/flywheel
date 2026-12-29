import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, not, or, sql } from "drizzle-orm";
import { agentWakeupRequests, taskInteractions, tasks, type Executor } from "@hindsightai/db";
import type { WakeupRequest } from "@hindsightai/shared";
import { toActor } from "../db/actors";
import { outsideAgentCapacityWait } from "./tasks";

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

/** The stage is finished. A worker that already claimed a reminder checks task status during admission. */
export async function retireStageReminders(db: Executor, companyId: string, taskId: string, at: Date): Promise<void> {
  const reminders = await db.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests).where(and(
    eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.taskId, taskId),
    eq(agentWakeupRequests.reason, "scheduled"), inArray(agentWakeupRequests.status, ["pending", "deferred"]),
  )).for("update", { skipLocked: true });
  for (const reminder of reminders) await refuseWake(db, reminder.id, "task_closed", at);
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

/** A wake the agent booked on the task for a time after `now` (schedule_wake). A wake the scheduler parked carries a refusal and is not one. */
const bookedAfter = (now: Date) => and(eq(agentWakeupRequests.reason, "scheduled"), isNull(agentWakeupRequests.refusedCode), gt(agentWakeupRequests.notBefore, now));

/**
 * The oldest pending wake of the agent on the task.
 *
 * `lock` takes the row for this transaction and skips a row another transaction holds. Run six: a comment held its
 * task's key-share lock and waited for the pending wake. The scheduler held that wake and waited for the task. A
 * caller that folds a wake into the row passes `lock`, and files its own wake when the row is held.
 *
 * `dueBy` leaves out a wake the agent booked for a time after it. A wake folded into that one would wait for its time.
 */
export async function findPendingWakeForTask(db: Executor, companyId: string, agentId: string, taskId: string, options: { lock?: boolean; dueBy?: Date; coverage?: { reason: WakeRow["reason"]; fresh: boolean } } = {}): Promise<WakeRow | null> {
  const query = db
    .select()
    .from(agentWakeupRequests)
    .where(
      and(
        eq(agentWakeupRequests.companyId, companyId),
        eq(agentWakeupRequests.agentId, agentId),
        eq(agentWakeupRequests.taskId, taskId),
        options.coverage ? inArray(agentWakeupRequests.status, ["pending","deferred"]) : eq(agentWakeupRequests.status, "pending"),
        options.coverage ? isNull(agentWakeupRequests.notBefore) : undefined,
        options.coverage ? eq(agentWakeupRequests.reason, options.coverage.reason) : undefined,
        options.coverage?.fresh ? sql`${agentWakeupRequests.payload} @> '{"forceFreshSession":true}'::jsonb` : undefined,
        options.dueBy ? not(bookedAfter(options.dueBy)!) : undefined,
      ),
    )
    .orderBy(asc(agentWakeupRequests.createdAt))
    .limit(1);
  const [row] = options.lock ? await query.for("update", { skipLocked: true }) : await query;
  return row ?? null;
}

/** The pending wakes the agent booked on the task for a time after `now`, oldest first, taken for this transaction. A row another transaction holds is skipped. */
export async function lockBookedWakesForTask(tx: Executor, companyId: string, agentId: string, taskId: string, now: Date): Promise<WakeRow[]> {
  return tx
    .select()
    .from(agentWakeupRequests)
    .where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.agentId, agentId), eq(agentWakeupRequests.taskId, taskId), eq(agentWakeupRequests.status, "pending"), bookedAfter(now)))
    .orderBy(asc(agentWakeupRequests.createdAt))
    .for("update", { skipLocked: true });
}

export async function bumpCoalesced(db: Executor, id: string, payload: Record<string, unknown>): Promise<void> {
  await db
    .update(agentWakeupRequests)
    .set({ coalescedCount: sql`${agentWakeupRequests.coalescedCount} + 1`, payload })
    .where(eq(agentWakeupRequests.id, id));
}

export async function updateWake(db: Executor, id: string, changes: Partial<Pick<WakeRow, "status" | "reason" | "runId" | "refusedCode" | "notBefore" | "claimedAt" | "resolvedAt" | "claimAttempts" | "payload" | "coalescedIntoId">>): Promise<void> {
  await db.update(agentWakeupRequests).set(changes).where(eq(agentWakeupRequests.id, id));
}

/** Keep the original wake and its payload while the task waits. It becomes claimable when capacity returns. */
function dueWake(now: Date) {
  return and(eq(agentWakeupRequests.status, "pending"), isNull(agentWakeupRequests.credentialHold), or(isNull(agentWakeupRequests.notBefore), lte(agentWakeupRequests.notBefore, now)),
    sql`not exists (select 1 from ${tasks} where ${tasks.id} = ${agentWakeupRequests.taskId} and (not ${outsideAgentCapacityWait} or ${tasks.blockedReasonCode} = 'shell_unavailable'))`);
}

/**
 * The due wakes one tick admits: each agent's oldest wake first, and a wake parked by an earlier refusal last.
 *
 * A slot_full refusal keeps its wake with no time on it. Taken oldest first, one busy agent's parked wakes filled
 * every claim, and the wakes behind them were never read. On a live instance 50 of them hid 1,085 others.
 * Postgres refuses a window function beside `FOR UPDATE`, so the order is read first and the rows are locked next.
 */
export async function claimDueWakes(tx: Executor, limit: number, now: Date): Promise<WakeRow[]> {
  const due = dueWake(now);
  const ranked = tx
    .select({
      id: agentWakeupRequests.id,
      createdAt: agentWakeupRequests.createdAt,
      parked: sql<boolean>`${agentWakeupRequests.refusedCode} is not null`.as("parked"),
      place: sql<number>`row_number() over (partition by ${agentWakeupRequests.agentId} order by ${agentWakeupRequests.createdAt})`.as("place"),
    })
    .from(agentWakeupRequests)
    .where(due)
    .as("ranked");
  const picked = await tx.select({ id: ranked.id }).from(ranked).orderBy(ranked.parked, ranked.place, ranked.createdAt).limit(limit);
  if (picked.length === 0) return [];
  return tx
    .select()
    .from(agentWakeupRequests)
    .where(and(inArray(agentWakeupRequests.id, picked.map((row) => row.id)), due))
    .orderBy(asc(agentWakeupRequests.createdAt))
    .for("update", { skipLocked: true });
}

/** `claimDueWakes`, for these wakes only: the scheduler's second pass, after the USAGE slot answered outside the transaction. */
export async function claimDueWakesById(tx: Executor, ids: readonly string[], now: Date): Promise<WakeRow[]> {
  if (ids.length === 0) return [];
  return tx
    .select()
    .from(agentWakeupRequests)
    .where(and(inArray(agentWakeupRequests.id, [...ids]), dueWake(now)))
    .orderBy(asc(agentWakeupRequests.createdAt))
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

/** The refusals a budget parks a wake for. The release and the check that there is something to release read this one list. */
const BUDGET_PARK_CODES = ["budget_hard_stop", "budget_would_exceed", "budget_unpriced"];

/**
 * Bring a company's budget-parked wakes forward, so a raised cap starts the work now instead of at the end of
 * the window the refusal was counted in. Only the wakes that budget itself parked: a wake waiting on a daily cap
 * or a throttle is waiting on something this raise did not change.
 */
export async function releaseBudgetParkedWakes(db: Executor, companyId: string): Promise<number> {
  const rows = await db
    .update(agentWakeupRequests)
    .set({ notBefore: null })
    .where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.status, "pending"), inArray(agentWakeupRequests.refusedCode, BUDGET_PARK_CODES)))
    .returning({ id: agentWakeupRequests.id });
  return rows.length;
}

/**
 * Whether a budget still parks a wake in this company: one row is enough.
 *
 * A raise asks this before it does the work of a resume. A wake the release already brought forward carries
 * `notBefore = null`, so it is not counted: the question is whether anything is left to release.
 */
export async function hasBudgetParkedWakes(db: Executor, companyId: string): Promise<boolean> {
  const rows = await db
    .select({ id: agentWakeupRequests.id })
    .from(agentWakeupRequests)
    .where(
      and(
        eq(agentWakeupRequests.companyId, companyId),
        eq(agentWakeupRequests.status, "pending"),
        isNotNull(agentWakeupRequests.notBefore),
        inArray(agentWakeupRequests.refusedCode, BUDGET_PARK_CODES),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** A feedback run may itself deliver the requested revision before its fallback wake runs.
 * Only retire that exact handoff. Coalesced wakes may carry other work. */
export async function reviewAlreadyReturned(db: Executor, wake: Pick<WakeRow, "companyId" | "agentId" | "taskId" | "reason" | "coalescedCount" | "payload">): Promise<boolean> {
  const { sentBack, requestThreadReplies } = wake.payload;
  if (wake.reason !== "commented" || wake.coalescedCount || !wake.taskId ||
    !sentBack || typeof sentBack !== "object" || !("interactionId" in sentBack) || typeof sentBack.interactionId !== "string" ||
    !Array.isArray(requestThreadReplies) || requestThreadReplies.length !== 1) return false;
  const [reply] = requestThreadReplies;
  if (reply?.intent !== "request_changes" || reply.ownerAgentId !== wake.agentId ||
    !reply.threadId || !reply.attemptId || !reply.messageId) return false;
  const receipt = { threadId: reply.threadId, attemptId: reply.attemptId, ownerMessageId: reply.messageId };
  const [returned] = await db.select({ id: taskInteractions.id }).from(taskInteractions).where(and(
    eq(taskInteractions.companyId, wake.companyId), eq(taskInteractions.taskId, wake.taskId),
    eq(taskInteractions.requestedByAgentId, wake.agentId), eq(taskInteractions.id, sentBack.interactionId),
    sql`${taskInteractions.payload}->'returnedFromReviewHandoff' = ${JSON.stringify(receipt)}::jsonb`,
  ));
  return !!returned;
}

/** A periodic reminder already waiting for sign-in covers subsequent ticks. */
export async function heldReminder(db: Executor, agentId: string, reason: "supervision" | "timer") {
  const [wake] = await db.select().from(agentWakeupRequests).where(and(
    eq(agentWakeupRequests.agentId, agentId), eq(agentWakeupRequests.reason, reason),
    eq(agentWakeupRequests.status, "pending"), isNotNull(agentWakeupRequests.credentialHold),
    isNull(agentWakeupRequests.taskId),
  )).limit(1);
  return wake;
}

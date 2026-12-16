import { agentWakeupRequests, newId, requestThreadAttempts, requestThreads, runs, type Database, type Tx } from "@hindsight-os/db";
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { DELIVERY_MAX_ATTEMPTS, DELIVERY_RETRY_AFTER_MS } from "./interactions";
import { retryOnLockConflict } from "../db/errors";
import { resolveRequestOwner } from "./request-thread-authorship";
import type { WakeService } from "./wakes";
import { lockAccessRequest, updateAccessRequest, type AccessRequestRow } from "../repos/access-requests";
import { appendRequestAttempt, appendRequestMessage, getOpenRequestAttempt, requestContextForSource } from "../repos/request-threads";
import { findTask } from "../repos/tasks";

type Thread = typeof requestThreads.$inferSelect;

export async function currentAccessDelivery(tx: Tx, thread: Thread, attemptId: string, requestId: string) {
  const row = await lockAccessRequest(tx, thread.companyId, requestId);
  if (row?.status !== "pending" || (row.teamId && row.teamId !== thread.teamId)) return null;
  const context = await requestContextForSource(tx, thread.companyId, { kind: "access_request", id: requestId });
  if (context?.threadId !== thread.id || context.attemptId !== attemptId || context.attemptStatus !== "answered" ||
    await getOpenRequestAttempt(tx, thread.id)) return null;
  if (thread.sourceTaskId && (await findTask(tx, thread.companyId, thread.sourceTaskId))?.status === "cancelled") return null;
  return row;
}

/** Retries carry the same binding. A fresh attempt prevents a late run settling the operator's new decision. */
export async function requestAccessRetry(tx: Tx, thread: Thread, row: AccessRequestRow) {
  const source = { kind: "access_request", id: row.id };
  const message = await appendRequestMessage(tx, thread.companyId, thread.id, {
    deliveryKey: newId(), sender: { kind: "system", id: null, team: null, role: "System" },
    body: "The team could not complete the access check after several attempts. Retry when the verifier is available.",
  });
  const attempt = await appendRequestAttempt(tx, { source, threadId: thread.id, messageId: message.id,
    actions: [{ key: "retry_access_check", label: "Retry access check", capability: "decisions:answer", mode: "source" }] });
  await tx.update(requestThreadAttempts).set({ outcome: "retry_required" }).where(and(eq(requestThreadAttempts.threadId, thread.id), eq(requestThreadAttempts.id, attempt.id)));
  if (row.handoff) await updateAccessRequest(tx, row.id, { handoff: { ...row.handoff, ready: false } });
}

/** Sign-in and explicit rechecks do not have a user reply command. The original wake owns their retry generation. */
export async function recoverStandaloneAccessChecks(db: Database, wakes: Pick<WakeService, "enqueue">, now: Date) {
  const into = alias(agentWakeupRequests, "access_delivery_into");
  const status = sql`coalesce(${into.status}, ${agentWakeupRequests.status})`;
  const cutoff = new Date(now.getTime() - DELIVERY_RETRY_AFTER_MS);
  return retryOnLockConflict(() => db.transaction(async tx => {
    const due = tx.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests)
      .leftJoin(into, and(eq(into.companyId, agentWakeupRequests.companyId), eq(into.id, agentWakeupRequests.coalescedIntoId)))
      .leftJoin(runs, and(eq(runs.companyId, agentWakeupRequests.companyId), sql`${runs.id} = coalesce(${into.runId}, ${agentWakeupRequests.runId})`))
      .where(and(eq(agentWakeupRequests.reason, "question_answered"), lte(agentWakeupRequests.createdAt, cutoff),
        sql`jsonb_typeof(${agentWakeupRequests.payload}->'accessVerifications') = 'array'`,
        sql`${agentWakeupRequests.payload}->'accessRetryHandled' is null`,
        sql`(${agentWakeupRequests.idempotencyKey} like '%:access-dispatch:%' or ${agentWakeupRequests.idempotencyKey} like '%:access-request:%'
          or ${agentWakeupRequests.idempotencyKey} like '%:access-retry:%')`,
        sql`(${status} = 'refused' or (${status} in ('claimed','done') and ${runs.status} in ('failed','cancelled','completed'))
          or (${status} = 'done' and ${runs.id} is null))`))
      .orderBy(asc(agentWakeupRequests.createdAt), asc(agentWakeupRequests.id)).limit(40);
    const deliveries = await tx.select().from(agentWakeupRequests).where(and(inArray(agentWakeupRequests.id, due),
      sql`${agentWakeupRequests.payload}->'accessRetryHandled' is null`)).orderBy(asc(agentWakeupRequests.id)).for("update", { skipLocked: true });
    for (const wake of deliveries) {
      const checks = wake.payload.accessVerifications;
      if (Array.isArray(checks)) for (const check of checks) {
        if (typeof check?.threadId !== "string" || typeof check.requestId !== "string" || typeof check.handoffId !== "string") continue;
        const [thread] = await tx.select().from(requestThreads).where(and(eq(requestThreads.companyId, wake.companyId), eq(requestThreads.id, check.threadId)));
        if (!thread) continue;
        const context = await requestContextForSource(tx, wake.companyId, { kind: "access_request", id: check.requestId });
        if (!context) continue;
        const row = await currentAccessDelivery(tx, thread, context.attemptId, check.requestId);
        if (!row || (row.handoff ? !row.handoff.ready || row.handoff.id !== check.handoffId || row.handoff.attemptId !== context.attemptId
          : context.attemptId !== check.handoffId)) continue;
        const generation = typeof wake.payload.accessRetryAttempt === "number" ? wake.payload.accessRetryAttempt : 1;
        const owner = await resolveRequestOwner(tx, wake.companyId, thread.sourceTaskId, thread.ownerAgentId, thread);
        if (generation >= DELIVERY_MAX_ATTEMPTS || !owner || owner.id !== wake.agentId) {
          await requestAccessRetry(tx, thread, row);
          continue;
        }
        await wakes.enqueue(tx, { companyId: wake.companyId, agentId: owner.id, taskId: null,
          reason: "question_answered", requestedBy: null, detail: `access-retry:${row.id}:${check.handoffId}:${generation + 1}`,
          payload: { accessRequestId: row.id, requestThread: context, accessVerifications: [check], accessRetryAttempt: generation + 1 } });
      }
      await tx.update(agentWakeupRequests).set({ payload: { ...wake.payload, accessRetryHandled: true } }).where(eq(agentWakeupRequests.id, wake.id));
    }
  }));
}

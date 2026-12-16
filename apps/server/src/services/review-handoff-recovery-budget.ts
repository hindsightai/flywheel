import { agentWakeupRequests, newId, requestReviewObligations, requestThreadAttempts, requestThreadMessages, requestThreads, runs, supervisorActions, tasks, teams, workProducts, type Database, type Tx } from "@hindsight-os/db";
import { and, desc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import type { WakeService } from "./wakes";

const quietMs = 15 * 60_000;
const maxDeliveries = 2;
type Thread = typeof requestThreads.$inferSelect;

/** Called inside the transaction that enqueues a recovery. All retry producers share the thread lock and budget. */
export async function reserveReviewRecovery(tx: Tx, expected: Pick<Thread, "companyId" | "id" | "ownerAgentId" | "handoff">,
  wakes: Pick<WakeService, "enqueue">, now: Date, undelivered = false) {
  const [thread] = await tx.select().from(requestThreads).where(and(eq(requestThreads.companyId, expected.companyId), eq(requestThreads.id, expected.id))).for("update");
  const handoff = thread?.handoff;
  if (!handoff || !thread.ownerAgentId || thread.ownerAgentId !== expected.ownerAgentId ||
    handoff.attemptId !== expected.handoff?.attemptId || handoff.ownerMessageId !== expected.handoff.ownerMessageId) return null;
  const { ownerMessageId, attemptId } = handoff;
  const agentId = thread.ownerAgentId;
  const saved = handoff.recovery;
  const previous = saved?.agentId === agentId && saved.ownerMessageId === ownerMessageId && saved.attemptId === attemptId ? saved : undefined;
  if (previous?.blocked) return null;

  const [review] = await tx.select({ status: requestReviewObligations.status, taskId: tasks.id, taskStatus: tasks.status,
    sent: workProducts.sentOutAt, closed: workProducts.closedAt }).from(requestReviewObligations)
    .innerJoin(workProducts, eq(workProducts.id, requestReviewObligations.workProductId))
    .leftJoin(tasks, eq(tasks.id, requestReviewObligations.taskId))
    .where(eq(requestReviewObligations.threadId, thread.id));
  if (review && (review.status === "approved" || review.status === "withdrawn" || review.sent || review.closed ||
    (review.taskId && review.taskId !== thread.sourceTaskId && review.taskStatus && !["done", "cancelled"].includes(review.taskStatus)))) return null;
  const [latest] = await tx.select({ id: requestThreadAttempts.id, status: requestThreadAttempts.status }).from(requestThreadAttempts)
    .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
    .where(eq(requestThreadAttempts.threadId, thread.id)).orderBy(desc(requestThreadMessages.sequence)).limit(1);
  if (latest?.id !== attemptId || ["accepted", "refused", "cancelled"].includes(latest.status)) return null;
  const [message] = await tx.select({ at: requestThreadMessages.createdAt }).from(requestThreadMessages)
    .where(and(eq(requestThreadMessages.id, ownerMessageId), eq(requestThreadMessages.threadId, thread.id)));
  if (!message) return null;
  // Count original delivery rows, not every unrelated wake whose payload absorbed a coalesced reply.
  const key = agentWakeupRequests.idempotencyKey;
  const matches = and(eq(agentWakeupRequests.companyId, thread.companyId), eq(agentWakeupRequests.agentId, agentId),
    sql`(position(${":request-thread-reply:" + ownerMessageId + ":"} in ${key}) > 0 or
      position(${":review-handoff:" + ownerMessageId + ":"} in ${key}) > 0 or
      (position(${":review:" + thread.id + ":"} in ${key}) > 0 and position(${":" + ownerMessageId + ":"} in ${key}) > 0))`);
  const [history] = await tx.select({
    deliveries: sql<number>`count(*) filter (where ${key} !~ ${":request-thread-reply:" + ownerMessageId + ":1($|:|@|#)"})::integer`,
    lastAt: sql<string | null>`max(greatest(${agentWakeupRequests.createdAt}, ${agentWakeupRequests.resolvedAt}))`,
    outstanding: sql<boolean>`coalesce(bool_or(${agentWakeupRequests.status} in ('pending','deferred')), false)`,
  }).from(agentWakeupRequests).where(matches);
  // A coalesced carrier keeps the reply in its payload under the recipient wake's own key.
  const ownsReply = or(matches,
    sql`${agentWakeupRequests.payload}->'requestThreadReplies' @> ${JSON.stringify([{ threadId: thread.id, messageId: ownerMessageId }])}::jsonb`,
    sql`${agentWakeupRequests.payload}->'reviewRecovery' @> ${JSON.stringify({ threadId: thread.id, expectedOwnerMessageId: ownerMessageId, expectedAttemptId: attemptId })}::jsonb`);
  const [lastRun] = await tx.select({ id: runs.id, finishedAt: runs.finishedAt }).from(runs)
    .innerJoin(agentWakeupRequests, eq(agentWakeupRequests.id, runs.wakeId))
    .where(and(eq(runs.companyId, thread.companyId), eq(runs.agentId, agentId), ownsReply))
    .orderBy(desc(runs.createdAt), desc(runs.id)).limit(1);
  const reassigned = saved?.ownerMessageId === ownerMessageId && saved.attemptId === attemptId && saved.agentId !== agentId;
  const generation = previous?.generation ?? (reassigned ? newId() : undefined);
  const deliveries = generation ? previous?.deliveries ?? 0 : Math.max(previous?.deliveries ?? 0, history?.deliveries ?? 0);
  const lastAt = Math.max(message.at.getTime(), lastRun?.finishedAt?.getTime() ?? 0, previous ? Date.parse(previous.lastAt) : 0, history?.lastAt ? Date.parse(history.lastAt) : 0);
  // A refused transport never started a worker. Preserve its one-minute delivery fallback
  // while charging the replacement against the same assignment budget.
  if (history?.outstanding || (!undelivered && now.getTime() - lastAt < quietMs)) return null;
  const workIds = [thread.sourceTaskId, review?.taskId].filter((id): id is string => !!id);
  const ownedTasks = tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, thread.companyId),
    inArray(tasks.id, workIds), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, agentId), notInArray(tasks.status, ["done", "cancelled"])));
  const [worker] = await tx.select({ id: runs.id }).from(runs).leftJoin(agentWakeupRequests, eq(agentWakeupRequests.id, runs.wakeId))
    .where(and(eq(runs.companyId, thread.companyId), eq(runs.agentId, agentId), inArray(runs.status, ["running", "queued", "scheduled_retry"]),
      or(ownsReply, inArray(runs.taskId, ownedTasks)))).limit(1);
  if (worker) return null;
  const recovery = { attemptId, ownerMessageId, agentId, deliveries, lastAt: now.toISOString(), ...(generation && { generation }) };
  if (deliveries >= maxDeliveries) {
    const blocked = { id: newId(), lastRunId: lastRun?.id ?? null, reason: "no_disposition" as const };
    await tx.update(requestThreads).set({ handoff: { ...handoff, recovery: { ...recovery, blocked } } }).where(eq(requestThreads.id, thread.id));
    const params = { threadId: thread.id, attemptId, ownerMessageId, agentId, deliveries, blockId: blocked.id };
    await tx.insert(supervisorActions).values({ id: newId(), companyId: thread.companyId, taskId: thread.sourceTaskId,
      agentId, runId: blocked.lastRunId, cause: "review_handoff_exhausted", code: "review_handoff_exhausted", action: "reconciled", params, createdAt: now });
    const [team] = thread.teamId ? await tx.select({ lead: teams.leadAgentId }).from(teams)
      .where(and(eq(teams.companyId, thread.companyId), eq(teams.id, thread.teamId))) : [];
    if (team?.lead) await wakes.enqueue(tx, { companyId: thread.companyId, agentId: team.lead, taskId: null, reason: "supervision",
      detail: `review-handoff-blocked:${blocked.id}`, requestedBy: null,
      payload: { stalls: [{ cause: "review_handoff_exhausted", ...params, lastRunId: blocked.lastRunId }] } });
    return null;
  }
  await tx.update(requestThreads).set({ handoff: { ...handoff, recovery: { ...recovery, deliveries: deliveries + 1 } } }).where(eq(requestThreads.id, thread.id));
  return { delivery: deliveries + 1, generation: recovery.generation };
}

/** Compare and reset one exhausted assignment. A replay cannot reset the newly running generation. */
export async function retryBlockedReviewHandoff(db: Database, input: { companyId: string; threadId: string; expectedAttemptId: string; expectedOwnerMessageId: string; expectedBlockId: string }, dryRun = false) {
  return db.transaction(async tx => {
    const [row] = await tx.select().from(requestThreads).where(and(eq(requestThreads.companyId, input.companyId), eq(requestThreads.id, input.threadId))).for("update");
    const h = row?.handoff;
    const previous = h?.recovery;
    if (!h || h.ownerMessageId !== input.expectedOwnerMessageId || h.attemptId !== input.expectedAttemptId || previous?.agentId !== row.ownerAgentId ||
      previous?.blocked?.id !== input.expectedBlockId) return false;
    if (dryRun) return true;
    await tx.update(requestThreads).set({ handoff: { ...h, recovery: { agentId: previous.agentId, attemptId: h.attemptId,
      ownerMessageId: h.ownerMessageId, generation: newId(), deliveries: 0, lastAt: new Date(0).toISOString() } } }).where(eq(requestThreads.id, row.id));
    return true;
  });
}

import {
  agents, agentWakeupRequests, documents, requestReviewObligations as reviews, requestThreadAttempts,
  requestThreadMessages, requestThreads, runs, supervisorActions, taskInteractions, tasks, workProducts, type Executor,
} from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { and, count, desc, eq, gt, inArray, isNull, notExists, sql } from "drizzle-orm";

const SCAN_SIZE = 100;

export function stalledReviews(db: Executor, retryBefore: Date, filter: { threadId?: string; afterThreadId?: string } = {}) {
  const activeRuns = db.select({ id: runs.id }).from(runs).where(and(
    eq(runs.companyId, reviews.companyId), eq(runs.taskId, reviews.taskId),
    inArray(runs.status, ["queued", "running", "scheduled_retry"]),
  ));
  // A claimed wake stays claimed after its run finishes. Active runs cover claims still being handled.
  const queuedWakes = db.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests).where(and(
    eq(agentWakeupRequests.companyId, reviews.companyId), eq(agentWakeupRequests.taskId, reviews.taskId),
    eq(agentWakeupRequests.agentId, reviews.ownerAgentId), inArray(agentWakeupRequests.status, ["pending", "deferred"]),
  ));
  const openAttempt = db.select({ id: requestThreadAttempts.id }).from(requestThreadAttempts).where(and(
    eq(requestThreadAttempts.threadId, reviews.threadId), eq(requestThreadAttempts.status, "open"),
  ));
  const liveApproval = db.select({ id: taskInteractions.id }).from(taskInteractions).where(and(
    eq(taskInteractions.companyId, reviews.companyId), eq(taskInteractions.taskId, reviews.taskId),
    eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "pending"),
    sql`${taskInteractions.payload}->'effect'->>'kind' = ${reviews.effectKind}`,
  ));
  const recentOrEscalated = db.select({ id: supervisorActions.id }).from(supervisorActions).where(and(
    eq(supervisorActions.companyId, reviews.companyId), eq(supervisorActions.taskId, reviews.taskId),
    sql`${supervisorActions.params}->>'reviewEpisode' = ${reviews.interactionId}::text`,
    sql`(${supervisorActions.createdAt} > ${retryBefore.toISOString()}::timestamptz or ${supervisorActions.action} = 'paged')`,
  ));
  return db.select({
    companyId: reviews.companyId, threadId: reviews.threadId, workProductId: reviews.workProductId,
    revisionId: reviews.revisionId, episode: reviews.interactionId, taskId: tasks.id, ownerAgentId: agents.id,
    teamId: requestThreads.teamId, recipientUserId: requestThreads.recipientUserId, subject: requestThreads.subject, identifier: tasks.identifier,
  }).from(reviews)
    .innerJoin(requestThreads, and(eq(requestThreads.id, reviews.threadId), eq(requestThreads.companyId, reviews.companyId)))
    .innerJoin(tasks, and(eq(tasks.id, reviews.taskId), eq(tasks.companyId, reviews.companyId), eq(tasks.workProductId, reviews.workProductId),
      eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, reviews.ownerAgentId)))
    .innerJoin(agents, and(eq(agents.id, reviews.ownerAgentId), eq(agents.companyId, reviews.companyId),
      sql`(${requestThreads.teamId} is null or ${agents.teamId} = ${requestThreads.teamId})`))
    .innerJoin(workProducts, and(eq(workProducts.id, reviews.workProductId), eq(workProducts.companyId, reviews.companyId)))
    .innerJoin(documents, and(eq(documents.companyId, reviews.companyId), eq(documents.ownerKind, "work_product"),
      eq(documents.ownerId, reviews.workProductId), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY),
      eq(documents.currentRevisionId, reviews.revisionId)))
    .where(and(eq(reviews.status, "ready"), filter.threadId ? eq(reviews.threadId, filter.threadId) : undefined,
      filter.afterThreadId ? gt(reviews.threadId, filter.afterThreadId) : undefined,
      // A task that closed or a product that went out can no longer receive a review.
      inArray(tasks.status, ["todo", "in_progress", "blocked", "in_review", "triage", "backlog"]), eq(tasks.waitsForStage, false),
      isNull(workProducts.sentOutAt), isNull(workProducts.closedAt),
      notExists(activeRuns), notExists(queuedWakes), notExists(openAttempt), notExists(liveApproval), notExists(recentOrEscalated)))
    .orderBy(reviews.threadId).limit(SCAN_SIZE);
}

export async function* scanStalledReviews(db: Executor, retryBefore: Date) {
  let afterThreadId: string | undefined;
  while (true) {
    const batch = await stalledReviews(db, retryBefore, afterThreadId ? { afterThreadId } : {});
    yield* batch;
    if (batch.length < SCAN_SIZE) return;
    afterThreadId = batch.at(-1)!.threadId;
  }
}

export async function lastReviewReply(db: Executor, companyId: string, threadId: string) {
  const [reply] = await db.select({ body: requestThreadMessages.body }).from(requestThreadMessages)
    .where(and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadMessages.threadId, threadId),
      sql`${requestThreadMessages.sender}->>'kind' = 'user'`))
    .orderBy(desc(requestThreadMessages.sequence)).limit(1);
  return reply?.body ?? null;
}

export async function reviewRecoveryAttempts(db: Executor, companyId: string, taskId: string, episode: string) {
  const [row] = await db.select({ attempts: count() }).from(supervisorActions).where(and(
    eq(supervisorActions.companyId, companyId), eq(supervisorActions.taskId, taskId), eq(supervisorActions.action, "retried"),
    sql`${supervisorActions.params}->>'reviewEpisode' = ${episode}`,
  ));
  return row?.attempts ?? 0;
}

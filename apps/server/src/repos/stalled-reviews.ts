import {
  agents, agentWakeupRequests, documents, requestReviewObligations as reviews, requestThreadAttempts,
  requestThreadCommands, requestThreadMessages, requestThreadSources, requestThreads, runs, supervisorActions, taskInteractions, tasks, workProducts, type Executor,
} from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { and, count, desc, eq, gt, inArray, isNull, notExists, or, sql } from "drizzle-orm";
import { outsideAgentCapacityWait } from "./tasks";

const SCAN_SIZE = 100;

export function stalledReviews(db: Executor, retryBefore: Date, filter: { threadId?: string; afterThreadId?: string } = {}) {
  const assignment = sql`jsonb_strip_nulls(jsonb_build_object('threadId', ${reviews.threadId}::text, 'messageId', ${requestThreads.handoff}->>'ownerMessageId'))`;
  const replyPayload = sql`${agentWakeupRequests.payload}->'requestThreadReplies' @> jsonb_build_array(${assignment})`;
  const activeRuns = db.select({ id: runs.id }).from(runs)
    .leftJoin(agentWakeupRequests, eq(agentWakeupRequests.id, runs.wakeId)).where(and(
      eq(runs.companyId, reviews.companyId), eq(runs.agentId, reviews.ownerAgentId), or(eq(runs.taskId, reviews.taskId), replyPayload),
      inArray(runs.status, ["queued", "running", "scheduled_retry"]),
    ));
  // A claimed wake stays claimed after its run finishes. Active runs cover claims still being handled.
  // A wake solely for drafting a legacy notice can carry the recovery prompt in the same run.
  const authoringOnly = sql`${agentWakeupRequests.payload} ? 'legacyRequests' and (${agentWakeupRequests.payload} - 'legacyRequests') = '{}'::jsonb`;
  const queuedWakes = db.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests).where(and(
    eq(agentWakeupRequests.companyId, reviews.companyId),
    or(and(eq(agentWakeupRequests.taskId, reviews.taskId), eq(agentWakeupRequests.agentId, reviews.ownerAgentId), sql`not (${authoringOnly})`), replyPayload),
    inArray(agentWakeupRequests.status, ["pending", "deferred"]),
  ));
  const undeliveredReplies = db.select({ id: requestThreadCommands.deliveryKey }).from(requestThreadCommands)
    .leftJoin(agentWakeupRequests, eq(agentWakeupRequests.id, requestThreadCommands.wakeId)).where(and(
      eq(requestThreadCommands.companyId, reviews.companyId), eq(requestThreadCommands.threadId, reviews.threadId),
      sql`${requestThreadCommands.nextWakeAt} is not null`,
      or(isNull(agentWakeupRequests.id), inArray(agentWakeupRequests.status, ["refused", "coalesced"])),
    ));
  const liveApproval = db.select({ id: requestThreadAttempts.id }).from(requestThreadAttempts)
    .innerJoin(requestThreadSources, and(eq(requestThreadSources.threadId, requestThreadAttempts.threadId),
      eq(requestThreadSources.sourceKind, "interaction"), eq(requestThreadSources.sourceId, requestThreadAttempts.sourceId)))
    .innerJoin(taskInteractions, sql`${taskInteractions.id}::text = ${requestThreadSources.sourceId}`).where(and(
      eq(requestThreadAttempts.threadId, reviews.threadId), eq(requestThreadAttempts.status, "open"),
      eq(requestThreadAttempts.sourceKind, "interaction"), eq(requestThreadSources.companyId, reviews.companyId),
      eq(taskInteractions.companyId, reviews.companyId), eq(taskInteractions.taskId, reviews.taskId),
      eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "pending"),
      sql`${taskInteractions.payload}->'effect'->>'kind' = ${reviews.effectKind}`,
      sql`${taskInteractions.payload}->'effect'->>'taskId' = ${reviews.taskId}::text`,
      sql`${taskInteractions.payload}->>'revisionId' = ${reviews.revisionId}::text`,
      sql`${requestThreadAttempts.review}->>'revisionId' = ${reviews.revisionId}::text`,
      sql`${requestThreadAttempts.review}->>'effectKind' = ${reviews.effectKind}`,
      sql`${requestThreadAttempts.actions} @> '[{"key":"approve"}]'::jsonb`,
    ));
  const episode = sql<string>`coalesce(${requestThreads.handoff}->>'ownerMessageId', ${reviews.interactionId}::text)`;
  const recentRecovery = db.select({ id: supervisorActions.id }).from(supervisorActions).where(and(
    eq(supervisorActions.companyId, reviews.companyId), eq(supervisorActions.taskId, reviews.taskId),
    sql`${supervisorActions.params}->>'reviewEpisode' = ${episode}`,
    sql`${supervisorActions.createdAt} > ${retryBefore.toISOString()}::timestamptz`,
  ));
  return db.select({
    companyId: reviews.companyId, threadId: reviews.threadId, interactionId: reviews.interactionId, workProductId: reviews.workProductId,
    stageId: workProducts.stageId, revisionId: sql<string>`${documents.currentRevisionId}`, episode, handoff: requestThreads.handoff, taskId: tasks.id, ownerAgentId: agents.id,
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
      or(eq(documents.currentRevisionId, reviews.revisionId), sql`${requestThreads.handoff} is not null and ${documents.currentRevisionId} is not null`)))
    .where(and(or(eq(reviews.status, "ready"), and(eq(reviews.status, "revising"), sql`${requestThreads.handoff} is not null`)), filter.threadId ? eq(reviews.threadId, filter.threadId) : undefined,
      filter.afterThreadId ? gt(reviews.threadId, filter.afterThreadId) : undefined,
      // A task that closed or a product that went out can no longer receive a review.
      inArray(tasks.status, ["todo", "in_progress", "blocked", "in_review", "triage", "backlog"]), eq(tasks.waitsForStage, false), outsideAgentCapacityWait,
      isNull(workProducts.sentOutAt), isNull(workProducts.closedAt),
      notExists(activeRuns), notExists(queuedWakes), notExists(undeliveredReplies), notExists(liveApproval), notExists(recentRecovery)))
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

export async function reviewEscalations(db: Executor, companyId: string, taskId: string, episode: string) {
  return db.select({ wakeId: sql<string | null>`${supervisorActions.params}->>'pageWakeId'`, code: supervisorActions.code })
    .from(supervisorActions).where(and(
      eq(supervisorActions.companyId, companyId), eq(supervisorActions.taskId, taskId), eq(supervisorActions.action, "paged"),
      sql`${supervisorActions.params}->>'reviewEpisode' = ${episode}`,
    )).orderBy(desc(supervisorActions.createdAt));
}

export async function failedReviewPage(db: Executor, companyId: string, initialWakeId: string): Promise<boolean> {
  let wakeId = initialWakeId;
  while (true) {
    const [page] = await db.select({
      status: agentWakeupRequests.status, agentId: agentWakeupRequests.agentId, runId: runs.id, runStatus: runs.status, result: runs.result,
    }).from(agentWakeupRequests).leftJoin(runs, eq(runs.id, agentWakeupRequests.runId))
      .where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.id, wakeId)));
    if (page?.status === "refused") return true;
    if (!page || (page.runStatus !== "failed" && page.runStatus !== "cancelled")) return false;
    if (page.result?.retried !== true || !page.runId) return true;
    // A failed run marked retried has handed the page to a successor. Observe that wake before sending another page.
    const [successor] = await db.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests)
      .where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.agentId, page.agentId), eq(agentWakeupRequests.reason, "retry"),
        sql`${agentWakeupRequests.payload}->>'retryOfRunId' = ${page.runId}`))
      .orderBy(desc(agentWakeupRequests.createdAt)).limit(1);
    if (!successor) return true;
    wakeId = successor.id;
  }
}

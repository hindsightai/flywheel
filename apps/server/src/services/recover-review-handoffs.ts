import { reserveReviewRecovery } from "./review-handoff-recovery-budget";
import { agents, agentWakeupRequests, requestReviewObligations, requestThreadAttempts, requestThreadMessages, requestThreads, runs, tasks, workProducts, type Database } from "@hindsight-os/db";
import { and, desc, eq, gt, inArray, isNotNull, isNull, notExists, or, sql } from "drizzle-orm";
import type { WakeService } from "./wakes";

/** A delivered wake (or an agent's progress message) doesn't settle a handoff. Resume the current owner after a quiet interval. */
export async function recoverReviewHandoffs(db: Database, wakes: Pick<WakeService, "enqueue">, now: Date) {
  const before = new Date(now.getTime() - 15 * 60_000);
  // Older stale candidates must not monopolize the first page.
  let afterSequence: number | undefined;
  do {
    afterSequence = await scan(afterSequence);
  } while (afterSequence !== undefined);

  function scan(after: number | undefined): Promise<number | undefined> {
    return db.transaction(async tx => {
      const matchingWake = and(eq(agentWakeupRequests.companyId, requestThreads.companyId),
        eq(agentWakeupRequests.agentId, requestThreads.ownerAgentId),
        sql`${agentWakeupRequests.payload}->'requestThreadReplies' @> jsonb_build_array(jsonb_build_object('messageId', ${requestThreads.handoff}->>'ownerMessageId'))`);
      const recent = tx.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests).where(and(matchingWake, or(
        inArray(agentWakeupRequests.status, ["pending", "deferred"]),
        sql`greatest(${agentWakeupRequests.createdAt}, ${agentWakeupRequests.resolvedAt}) > ${before.toISOString()}::timestamptz`)));
      const busy = tx.select({ id: runs.id }).from(runs).where(and(eq(runs.agentId, requestThreads.ownerAgentId),
        inArray(runs.status, ["queued", "running", "scheduled_retry"])));
      const waiting = await tx.select({ thread: requestThreads, message: requestThreadMessages, attempt: requestThreadAttempts }).from(requestThreads)
        .innerJoin(agents, and(eq(agents.id, requestThreads.ownerAgentId), eq(agents.status, "active"),
          or(isNull(requestThreads.teamId), eq(agents.teamId, requestThreads.teamId))))
        .innerJoin(requestThreadMessages, sql`${requestThreadMessages.threadId} = ${requestThreads.id} and ${requestThreadMessages.id}::text = ${requestThreads.handoff}->>'ownerMessageId'`)
        .innerJoin(requestThreadAttempts, sql`${requestThreadAttempts.threadId} = ${requestThreads.id} and ${requestThreadAttempts.id}::text = ${requestThreads.handoff}->>'attemptId'`)
        .leftJoin(requestReviewObligations, eq(requestReviewObligations.threadId, requestThreads.id))
        .leftJoin(tasks, eq(tasks.id, requestThreads.sourceTaskId))
        .leftJoin(workProducts, sql`${workProducts.id} = coalesce(${requestReviewObligations.workProductId}, ${tasks.workProductId})`)
        .where(and(after !== undefined ? gt(requestThreadMessages.sequence, after) : undefined, isNotNull(requestThreads.handoff), sql`not coalesce((${requestThreads.handoff}->'recovery'->'blocked' is not null
            and ${requestThreads.handoff}->'recovery'->>'agentId' = ${requestThreads.ownerAgentId}::text
            and ${requestThreads.handoff}->'recovery'->>'ownerMessageId' = ${requestThreads.handoff}->>'ownerMessageId'
            and ${requestThreads.handoff}->'recovery'->>'attemptId' = ${requestThreads.handoff}->>'attemptId'), false)`, notExists(recent), notExists(busy),
          sql`${requestThreadMessages.createdAt} <= ${before.toISOString()}::timestamptz`,
          // The supervisor recovers product reviews on live stage tasks, including escalation.
          or(isNull(requestReviewObligations.status), and(eq(requestReviewObligations.status, "revising"),
            inArray(tasks.status, ["done", "cancelled"]))),
          or(isNull(tasks.status), sql`${tasks.status} <> 'cancelled'`, isNotNull(requestReviewObligations.activeGate)),
          isNull(workProducts.closedAt), isNull(workProducts.sentOutAt)))
        .orderBy(requestThreadMessages.sequence).limit(40);
      for (const { thread, attempt, message } of waiting) {
        // Match the review writer's lock order. A revision task belongs to its worker;
        // only the original reviewer's current, runnable source task can host this wake.
        const [source] = thread.sourceTaskId ? await tx.select({
          id: tasks.id, status: tasks.status, assigneeKind: tasks.assigneeKind, assigneeId: tasks.assigneeId, waitsForStage: tasks.waitsForStage,
        }).from(tasks).where(and(eq(tasks.companyId, thread.companyId), eq(tasks.id, thread.sourceTaskId))).for("update", { skipLocked: true }) : [];
        if (thread.sourceTaskId && !source) continue;
        const handoff = thread.handoff!;
        const [locked] = await tx.select({ id: requestThreads.id }).from(requestThreads).where(and(
          eq(requestThreads.id, thread.id), eq(requestThreads.ownerAgentId, thread.ownerAgentId!),
          thread.sourceTaskId ? eq(requestThreads.sourceTaskId, thread.sourceTaskId) : isNull(requestThreads.sourceTaskId),
          sql`${requestThreads.handoff}->>'ownerMessageId' = ${message.id}`,
        )).for("update", { skipLocked: true });
        if (!locked) continue;
        // A poll that began before another recovery committed can still acquire the thread lock.
        // Check its wake and run in a fresh statement while holding that lock.
        const lastWake = tx.select({ id: agentWakeupRequests.id }).from(agentWakeupRequests)
          .where(matchingWake).orderBy(desc(agentWakeupRequests.createdAt), desc(agentWakeupRequests.id)).limit(1);
        const [eligible] = await tx.select({ priorWakeId: sql<string | null>`(${lastWake})` }).from(requestThreads)
          .where(and(eq(requestThreads.id, thread.id), notExists(recent), notExists(busy)));
        if (!eligible) continue;
        const reserved = await reserveReviewRecovery(tx, thread, wakes, now);
        if (!reserved) continue;
        const taskId = source?.assigneeKind === "agent" && source.assigneeId === thread.ownerAgentId && !source.waitsForStage &&
          !["cancelled", "done", "scheduled"].includes(source.status) ? source.id : null;
        await wakes.enqueue(tx, {
          companyId: thread.companyId, agentId: thread.ownerAgentId!, taskId, reason: "question_answered",
          detail: `review-handoff:${message.id}:${eligible.priorWakeId ?? "initial"}${reserved.generation ? ":" + reserved.generation : ""}`, requestedBy: null,
          payload: { requestThreadReplies: [{ threadId: thread.id, subject: thread.subject, sourceTaskId: thread.sourceTaskId,
            messageId: message.id, attemptId: attempt.id, intent: handoff.intent, body: message.body, ...(handoff.documentReview && { documentReview: handoff.documentReview }),
            interactionId: attempt.sourceId, workProductId: attempt.review?.workProductId, documentId: attempt.reviewedDocument?.documentId,
            revisionId: attempt.review?.revisionId ?? attempt.reviewedDocument?.revisionId ?? handoff.payload?.artifactRevisionId ?? handoff.payload?.reviewedDocument?.revisionId ?? handoff.payload?.revisionId }] },
        });
      }
      return waiting.length === 40 ? waiting.at(-1)!.message.sequence : undefined;
    });
  }
}

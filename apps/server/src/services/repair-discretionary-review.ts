import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { agentWakeupRequests, documents, requestReviewObligations, requestThreadAttempts, requestThreadMessages, requestThreads, runs, tasks, workProducts, type Database } from "@hindsight-os/db";
import { ApprovePayload } from "@hindsight-os/shared";
import { ConflictError } from "../errors";
import { retryOnLockConflict } from "../db/errors";
import { lockCompany } from "../repos/companies";
import { lockInteraction, updateInteraction } from "../repos/interactions";

export interface ObsoleteReviewRepair {
  companyId: string;
  obsoleteAttempt: string;
  retainedAttempt: string;
  ownerMessage: string;
}

/** Operator-selected historical pair. Only an effect-free return on finished work qualifies. */
export function repairDiscretionaryReview(db: Database, input: ObsoleteReviewRepair, apply: boolean) {
  const { companyId, obsoleteAttempt, retainedAttempt, ownerMessage } = input;
  return retryOnLockConflict(() => db.transaction(async tx => {
    await lockCompany(tx, companyId);
    const rows = await tx.select({ attempt: requestThreadAttempts, thread: requestThreads })
      .from(requestThreadAttempts).innerJoin(requestThreads, eq(requestThreads.id, requestThreadAttempts.threadId))
      .where(and(eq(requestThreads.companyId, companyId), inArray(requestThreadAttempts.id, [obsoleteAttempt, retainedAttempt])))
      .orderBy(requestThreads.id).for("update");
    const old = rows.find(row => row.attempt.id === obsoleteAttempt);
    const keep = rows.find(row => row.attempt.id === retainedAttempt);
    if (!old || !keep || old.thread.id === keep.thread.id ||
        old.attempt.sourceKind !== "interaction" || !old.attempt.sourceId ||
        keep.attempt.sourceKind !== "interaction" || !keep.attempt.sourceId) throw new ConflictError("Expected two distinct interaction attempts");
    const source = await lockInteraction(tx, companyId, old.attempt.sourceId);
    const current = await lockInteraction(tx, companyId, keep.attempt.sourceId);
    if (old.attempt.status === "cancelled" && source?.status === "withdrawn" &&
        source.result?.reason === "obsolete_review_withdrawn" && source.result.retainedAttempt === retainedAttempt &&
        source.result.ownerMessage === ownerMessage) return "already_withdrawn";
    const payload = ApprovePayload.safeParse(source?.payload).data;
    if (!source?.sourceRunId || source.kind !== "approve" || source.status !== "pending" || current?.status !== "pending" || current.kind !== "approve" ||
        !old.thread.teamId || old.thread.teamId !== keep.thread.teamId || old.thread.ownerAgentId !== keep.thread.ownerAgentId ||
        old.thread.recipientUserId !== keep.thread.recipientUserId || old.thread.readCapability !== keep.thread.readCapability ||
        old.thread.handoff || keep.thread.handoff ||
        old.attempt.status !== "open" || keep.attempt.status !== "open" || old.attempt.review ||
        !payload || payload.effect || payload.ruleId || payload.checkpoint || payload.reviewScope || payload.amendment ||
        "setup" in source.payload || payload.decisionScope !== "direction" || !payload.decisionKey ||
        payload.subject?.kind !== "document" || !old.attempt.reviewedDocument ||
        payload.subject.documentId !== old.attempt.reviewedDocument.documentId || !keep.attempt.review || source.taskId === current.taskId)
      throw new ConflictError("The selected direction request or retained review has changed");

    const [task] = await tx.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, source.taskId))).for("update");
    if (task?.status !== "done" || task.blockedReasonCode) throw new ConflictError("Source work is still active");
    const [retainedTask] = await tx.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, current.taskId))).for("update");
    if (!task.businessFunctionId || task.businessFunctionId !== retainedTask?.businessFunctionId ||
        retainedTask.workProductId !== keep.attempt.review.workProductId || (task.workProductId && task.workProductId !== retainedTask.workProductId))
      throw new ConflictError("These reviews do not concern work in the same function");
    const review = keep.attempt.review;
    const [product] = await tx.select().from(workProducts).where(and(eq(workProducts.companyId, companyId),
      eq(workProducts.id, review.workProductId))).for("update");
    const [material] = await tx.select({ revisionId: documents.currentRevisionId }).from(documents)
      .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "work_product"),
        eq(documents.ownerId, review.workProductId), eq(documents.key, "deliverable"))).for("update");
    if (!product || product.closedAt || product.sentOutAt || material?.revisionId !== review.revisionId ||
        current.payload.revisionId !== review.revisionId || ["cancelled", "done"].includes(retainedTask.status))
      throw new ConflictError("The retained review no longer covers the current work or revision");
    const obligations = await tx.select().from(requestReviewObligations).where(and(eq(requestReviewObligations.companyId, companyId),
      inArray(requestReviewObligations.threadId, [old.thread.id, keep.thread.id]))).for("update");
    if (obligations.length !== 1 || obligations[0]!.threadId !== keep.thread.id || obligations[0]!.interactionId !== current.id ||
        obligations[0]!.status !== "ready" || !obligations[0]!.activeGate ||
        obligations[0]!.revisionId !== keep.attempt.review.revisionId) throw new ConflictError("The separate review no longer owns this gate");

    const [latestOwner] = await tx.select({ id: requestThreadMessages.id }).from(requestThreadMessages)
      .where(and(eq(requestThreadMessages.threadId, old.thread.id),
        // Agent progress can follow the owner without replacing the assignment.
        sql`${requestThreadMessages.sender}->>'kind' = 'user'`)).orderBy(desc(requestThreadMessages.sequence)).limit(1);
    const [wake] = await tx.select({ payload: agentWakeupRequests.payload }).from(runs)
      .innerJoin(agentWakeupRequests, and(eq(agentWakeupRequests.id, runs.wakeId), eq(agentWakeupRequests.companyId, companyId)))
      .where(and(eq(runs.companyId, companyId), eq(runs.id, source.sourceRunId), eq(agentWakeupRequests.reason, "question_answered")));
    const replies = wake?.payload.requestThreadReplies;
    const reply = Array.isArray(replies) && replies.find(r => r?.threadId === old.thread.id && r.messageId === ownerMessage);
    if (latestOwner?.id !== ownerMessage || !reply || typeof reply.attemptId !== "string")
      throw new ConflictError("The proposed repair does not match the current owner's reply");
    const [original] = await tx.select().from(requestThreadAttempts).where(and(eq(requestThreadAttempts.id, reply.attemptId),
      eq(requestThreadAttempts.threadId, old.thread.id), eq(requestThreadAttempts.status, "answered"),
      eq(requestThreadAttempts.sourceKind, "interaction")));
    const prior = original?.sourceId && await lockInteraction(tx, companyId, original.sourceId);
    const previous = prior && ApprovePayload.safeParse(prior.payload).data;
    if (!previous || previous.effect || previous.ruleId || previous.checkpoint || previous.reviewScope || previous.amendment ||
        previous.decisionKey !== payload.decisionKey || previous.subject?.kind !== "document" ||
        prior.taskId !== source.taskId || prior.requestedByAgentId !== source.requestedByAgentId ||
        previous.subject.documentType === payload.subject.documentType)
      throw new ConflictError("The return is not a replacement document for the previous direction decision");

    if (!apply) return "would_withdraw";
    await updateInteraction(tx, source.id, { status: "withdrawn", resolvedAt: new Date(), resolvedByKind: null, resolvedById: null,
      delivery: "not_applicable", result: { repairedBy: "system", reason: "obsolete_review_withdrawn", retainedAttempt, ownerMessage } }, "pending");
    return "withdrawn";
  }));
}

import { authorizeMutation } from "../auth/run-authority";
import { and, eq } from "drizzle-orm";
import { companies, functionPathSteps, requestThreads, requestThreadAttempts, requestThreadMessages, taskInteractions, type Database } from "@hindsightai/db";
import type { RequestMessageDraft } from "@hindsightai/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { retryOnLockConflict } from "../db/errors";
import { lockCompany } from "../repos/companies";
import { lockInteraction } from "../repos/interactions";
import { reviewForThread } from "../repos/request-reviews";
import { appendRequestMessage, getOpenRequestAttempt, requestSourceIsActive } from "../repos/request-threads";
import { assertFeedbackRevision } from "./document-review";
import { activeRequestOwner, fingerprint, type RequestAuthor } from "./request-thread-authorship";

interface Command extends RequestMessageDraft {
  threadId: string;
  disposition?: "answered" | "withdrawn" | undefined;
  replacementThreadId?: string | undefined;
  authorAttemptId?: string | undefined;
  beginRework?: true | undefined;
}

export async function settleAgentReviewHandoff(db: Database, author: RequestAuthor, input: Command) {
  const { companyId, agentId } = author;
  const { threadId, expectedAttemptId, expectedOwnerMessageId, disposition, replacementThreadId } = input;
  if (!expectedAttemptId || !expectedOwnerMessageId || !disposition || input.authorAttemptId || input.beginRework ||
    (replacementThreadId && (disposition !== "withdrawn" || replacementThreadId === threadId)))
    throw new ValidationError("Identify the latest review attempt, owner message and one outcome.");
  const { deliveryKey, ...content } = input;
  const commandHash = fingerprint(content);
  return retryOnLockConflict(() => db.transaction(async tx => {
    await authorizeMutation(tx, { kind: "agent", id: agentId }, { companyId, taskIds: [author.taskId], standing: true });
    await lockCompany(tx, companyId);
    const [attempt] = await tx.select().from(requestThreadAttempts).where(and(eq(requestThreadAttempts.id, expectedAttemptId), eq(requestThreadAttempts.threadId, threadId)));
    const row = attempt?.sourceKind === "interaction" && attempt.sourceId && await lockInteraction(tx, companyId, attempt.sourceId);
    const [thread] = await tx.select().from(requestThreads).where(and(eq(requestThreads.companyId, companyId), eq(requestThreads.id, threadId))).for("update");
    const owner = await activeRequestOwner(tx, companyId, agentId);
    if (!row || row.kind !== "approve" || !thread || !owner || thread.ownerAgentId !== agentId || thread.teamId !== owner.teamId ||
      thread.sourceTaskId !== author.taskId) throw new NotFoundError("Review assignment not found");
    const [collision] = await tx.select().from(requestThreadMessages)
      .where(and(eq(requestThreadMessages.companyId, companyId), eq(requestThreadMessages.deliveryKey, deliveryKey)));
    if (collision && (collision.threadId !== threadId || collision.requestFingerprint !== commandHash ||
      collision.sender.kind !== "agent" || collision.sender.id !== agentId)) throw new ConflictError("Message delivery key already used");
    const [delivered] = await tx.select({ id: requestThreadMessages.id, sender: requestThreadMessages.sender }).from(requestThreadMessages)
      .where(and(eq(requestThreadMessages.threadId, thread.id), eq(requestThreadMessages.requestFingerprint, commandHash)));
    if (delivered?.sender.kind === "agent" && delivered.sender.id === agentId) return { threadId, messageId: delivered.id };
    const handoff = thread.handoff;
    if (handoff?.attemptId !== expectedAttemptId || handoff.ownerMessageId !== expectedOwnerMessageId ||
      !["answered", "change_requested"].includes(row.status) || await getOpenRequestAttempt(tx, threadId))
      throw new ConflictError("This review assignment changed. Read the latest message and decision.");
    const obligation = await reviewForThread(tx, companyId, threadId);
    const [checkpoint] = await tx.select({ id: functionPathSteps.id }).from(functionPathSteps)
      .where(and(eq(functionPathSteps.companyId, companyId), eq(functionPathSteps.checkpointInteractionId, row.id)));
    const required = [handoff.payload, row.payload].some(p => p && (p.effect || p.ruleId || p.checkpoint || p.reviewScope || p.amendment || "setup" in p && p.setup));
    if (required || checkpoint || (obligation && ["ready", "revising"].includes(obligation.status)) || attempt.review ||
      row.requestedByAgentId !== agentId || (disposition === "answered" && (handoff.documentReview || handoff.intent === "request_changes")))
      throw new ConflictError("The review still requires a decision. Return the decision with the answer or revised material.");
    await assertFeedbackRevision(tx, row, attempt, handoff.documentReview?.reviewerRevisionId ?? attempt.reviewedDocument?.revisionId ??
      handoff.payload?.reviewedDocument?.revisionId ?? null);
    let body = input.body;
    if (replacementThreadId) {
      const [other] = await tx.select().from(requestThreads).where(and(eq(requestThreads.companyId, companyId), eq(requestThreads.id, replacementThreadId)));
      const open = other && await getOpenRequestAttempt(tx, other.id);
      if (!other || other.teamId !== thread.teamId || other.recipientUserId !== thread.recipientUserId ||
        other.readCapability !== thread.readCapability || !open || open.sourceKind !== "interaction" || !open.sourceId)
        throw new ConflictError("The replacement must be an active decision for the same audience.");
      const otherDecision = await lockInteraction(tx, companyId, open.sourceId);
      if (otherDecision?.kind !== "approve" || otherDecision.status !== "pending" || !other.ownerAgentId ||
        !await requestSourceIsActive(tx, { companyId, agentId: other.ownerAgentId, userId: other.recipientUserId }, other.id, open.id)) throw new ConflictError("The replacement decision has ended.");
      const [company] = await tx.select({ slug: companies.slug }).from(companies).where(eq(companies.id, companyId));
      body += `\n\n[Open the current review](/c/${company!.slug}/inbox?view=all&item=${other.id})`;
    }
    const message = await appendRequestMessage(tx, companyId, threadId, { deliveryKey, body, requestFingerprint: commandHash,
      sharedDocument: input.document ?? null, sender: { kind: "agent", id: agentId, role: owner.role, team: owner.team } });
    await tx.update(taskInteractions).set({ ...(disposition === "withdrawn" && { status: "withdrawn" as const, resolvedByKind: "agent" as const, resolvedById: agentId, resolvedAt: new Date() }),
      result: { ...row.result, handoffDisposition: { disposition, attemptId: expectedAttemptId, ownerMessageId: expectedOwnerMessageId, agentId,
        messageId: message.id, fingerprint: commandHash, ...(replacementThreadId && { replacementThreadId }) } } }).where(eq(taskInteractions.id, row.id));
    await tx.update(requestThreadAttempts).set({ outcome: disposition === "withdrawn" ? "withdrawn_by_agent" : "answered_by_agent",
      ...(disposition === "withdrawn" && { status: "cancelled" as const }) }).where(eq(requestThreadAttempts.id, attempt.id));
    await tx.update(requestThreads).set({ handoff: null }).where(eq(requestThreads.id, threadId));
    return { threadId, messageId: message.id };
  }));
}

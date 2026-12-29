import { isOptionalInteraction, reviewDecisionLabel } from "@hindsightai/shared";
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { agents, documentRevisions, requestDecisionDeliveries, requestThreadAttachments, requestThreadAttempts, requestThreadMessages, requestThreadSources, requestThreads, tasks, teams, type Executor, type Tx } from "@hindsightai/db";
import type { ApprovePayload, AccessRequest, RequestMessageDraft, RequestMessageSender, RequestReviewEvidence, RequestThreadAction, TaskInteraction } from "@hindsightai/shared";
import { and, asc, desc, eq, isNotNull, lt } from "drizzle-orm";
import { ConflictError, NotFoundError } from "../errors";
import { lockCompany } from "../repos/companies";
import { leadOfFunction } from "../repos/function-of-task";
import { findInteraction } from "../repos/interactions";
import { reviewForThread, reviewGate } from "../repos/request-reviews";
import { mailRecipient } from "../repos/mail-recipient";
import {
  appendRequestAttempt, appendRequestMessage, createRequestThreadWithin, getOpenRequestAttempt, requestSourceIsActive, type NewRequestThread,
} from "../repos/request-threads";

export type RequestAuthor = { companyId: string; agentId: string; taskId: string | null; initiatingAgentId?: string | undefined };

export async function activeRequestOwner(tx: Executor, companyId: string, candidate: string | null) {
  if (!candidate) return null;
  const [owner] = await tx.select({ id: agents.id, role: agents.title, teamId: agents.teamId, team: teams.name }).from(agents)
    .leftJoin(teams, eq(teams.id, agents.teamId))
    .where(and(eq(agents.id, candidate), eq(agents.companyId, companyId), eq(agents.status, "active")));
  return owner ?? null;
}

async function sourceTask(tx: Executor, companyId: string, taskId: string | null) {
  if (!taskId) return null;
  const [task] = await tx.select({
    recipientUserId: mailRecipient, workProductId: tasks.workProductId, conversationAgentId: tasks.conversationAgentId,
    assigneeId: tasks.assigneeId, assigneeKind: tasks.assigneeKind, businessFunctionId: tasks.businessFunctionId,
  }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)));
  if (!task) throw new NotFoundError("Source task not found");
  return task;
}

/** Amendments may be prepared on a later assignment. The accepted receipt supplies the product scope. */
export async function amendmentConversation(tx: Tx, author: RequestAuthor, threadId: string, baselineId: string) {
  const [thread] = await tx.select().from(requestThreads)
    .where(and(eq(requestThreads.companyId, author.companyId), eq(requestThreads.id, threadId))).for("update");
  const task = await sourceTask(tx, author.companyId, author.taskId);
  const owner = await activeRequestOwner(tx, author.companyId, author.agentId);
  if (!thread || !task || !owner || thread.teamId !== owner.teamId || thread.recipientUserId !== task.recipientUserId ||
      task.assigneeKind !== "agent" || task.assigneeId !== owner.id ||
      (task.conversationAgentId && task.conversationAgentId !== owner.id)) throw new NotFoundError("Conversation not found");
  const [receipt] = await tx.select({ receipt: requestThreadMessages.receipt }).from(requestThreadMessages)
    .where(and(eq(requestThreadMessages.companyId, author.companyId), eq(requestThreadMessages.threadId, threadId), eq(requestThreadMessages.id, baselineId)));
  const baseline = receipt?.receipt?.baseline;
  if (!baseline || receipt?.receipt?.kind !== "approval" ||
      (thread.sourceTaskId !== author.taskId && (!baseline.workProductId || baseline.workProductId !== task.workProductId))) {
    throw new NotFoundError("Accepted decision not found on this work");
  }
  return { ...thread, baseline };
}

async function ownedThread(tx: Tx, author: RequestAuthor, threadId: string, review?: RequestReviewEvidence | undefined, decision?: string) {
  const [thread] = await tx.select().from(requestThreads)
    .where(and(eq(requestThreads.companyId, author.companyId), eq(requestThreads.id, threadId)))
    .for("update");
  if (!thread) throw new NotFoundError("Conversation not found");
  const obligation = await reviewForThread(tx, author.companyId, threadId);
  if (review && obligation && (obligation.workProductId !== review.workProductId || obligation.effectKind !== review.effectKind ||
    obligation.status === "approved" || obligation.status === "withdrawn")) {
    throw new ConflictError("This conversation belongs to a different or completed review");
  }
  let sameGate = false;
  if (review && obligation?.gateKey && author.taskId) {
    const gate = await reviewGate(tx, author.companyId, review.workProductId, author.taskId, review.effectKind, decision);
    sameGate = gate?.key === obligation.gateKey;
    if (!gate || gate.recipient !== thread.recipientUserId || (gate.key !== obligation.gateKey && (gate.binding || gate.legacy !== obligation.gateKey) &&
      !(obligation.status === "revising" && obligation.taskId === author.taskId && JSON.parse(obligation.gateKey)[3] === (decision ?? null) && isDeepStrictEqual(JSON.parse(obligation.gateKey)[4] ?? null, gate.binding)))) {
      throw new ConflictError("This conversation belongs to a different review.");
    }
  }
  if (thread.ownerAgentId !== author.agentId || (author.taskId && thread.sourceTaskId !== author.taskId)) {
    const task = await sourceTask(tx, author.companyId, author.taskId);
    if (!review || !obligation || task?.workProductId !== obligation.workProductId ||
      task.assigneeKind !== "agent" || task.assigneeId !== author.agentId || task.recipientUserId !== thread.recipientUserId ||
      (obligation.taskId !== author.taskId && (obligation.status !== "revising" || (!sameGate && obligation.effectKind !== "send_out")))) {
      throw new NotFoundError("Conversation not found");
    }
    await tx.update(requestThreads).set({ ownerAgentId: author.agentId, sourceTaskId: author.taskId }).where(eq(requestThreads.id, threadId));
  }
  return thread;
}

export async function priorAuthoredRequest(tx: Tx, author: RequestAuthor, draft: RequestMessageDraft, sourceKind: string | null, requestInput?: unknown) {
  if (!(await lockCompany(tx, author.companyId))) throw new NotFoundError("Organization not found");
  const seen = await priorDecisionDelivery(tx, author, draft, sourceKind, requestInput);
  if (seen) {
    if (!seen.messageId) throw new ConflictError("Message delivery key already used");
    return { threadId: seen.threadId, messageId: seen.messageId, sourceId: seen.sourceId };
  }
  return priorAuthoredMessage(tx, author, draft, sourceKind, requestInput);
}

/** Read under the company lock. A retry can have a receipt even when it did not append a message. */
export async function priorDecisionDelivery(tx: Tx, author: RequestAuthor, draft: RequestMessageDraft, sourceKind: string | null, requestInput?: unknown) {
  const [seen] = await tx.select({ delivery: requestDecisionDeliveries, thread: requestThreads, messageId: requestThreadAttempts.messageId }).from(requestDecisionDeliveries)
    .leftJoin(requestThreadAttempts, eq(requestThreadAttempts.id, requestDecisionDeliveries.attemptId))
    .innerJoin(requestThreads, eq(requestThreads.id, requestDecisionDeliveries.threadId))
    .where(and(eq(requestDecisionDeliveries.companyId, author.companyId), eq(requestDecisionDeliveries.deliveryKey, draft.deliveryKey)));
  if (!seen) return null;
  const owner = await activeRequestOwner(tx, author.companyId, author.agentId);
  const task = await sourceTask(tx, author.companyId, author.taskId);
  if (!owner || seen.thread.ownerAgentId !== owner.id || seen.thread.teamId !== owner.teamId ||
      seen.thread.sourceTaskId !== author.taskId || seen.thread.recipientUserId !== (task?.recipientUserId ?? null) ||
      seen.delivery.agentId !== (author.initiatingAgentId ?? author.agentId)) throw new NotFoundError("Conversation not found");
  if (sourceKind !== "interaction" || seen.delivery.fingerprint !== fingerprint({ draft, command: requestInput })) throw new ConflictError("Message delivery key already used");
  return { threadId: seen.thread.id, messageId: seen.messageId, sourceId: seen.delivery.interactionId, attemptId: seen.delivery.attemptId };
}

/** Older requests predate the delivery ledger. Preserve their original message fingerprints. */
export async function priorAuthoredMessage(tx: Tx, author: RequestAuthor, draft: RequestMessageDraft, sourceKind: string | null, requestInput?: unknown) {
  const [prior] = await tx.select({ message: requestThreadMessages, attempt: requestThreadAttempts, thread: requestThreads })
    .from(requestThreadMessages)
    .innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
    .leftJoin(requestThreadAttempts, eq(requestThreadAttempts.messageId, requestThreadMessages.id))
    .where(and(eq(requestThreadMessages.companyId, author.companyId), eq(requestThreadMessages.deliveryKey, draft.deliveryKey)));
  if (!prior) return null;
  let originalBody = prior.message.body;
  if (draft.body !== originalBody && prior.attempt) {
    const [edit] = await tx.select({ edit: requestDecisionDeliveries.coverEdit }).from(requestDecisionDeliveries)
      .where(and(eq(requestDecisionDeliveries.attemptId, prior.attempt.id), isNotNull(requestDecisionDeliveries.coverEdit)))
      .orderBy(asc(requestDecisionDeliveries.createdAt)).limit(1);
    originalBody = edit?.edit?.previousBody ?? originalBody;
  }
  const owner = await activeRequestOwner(tx, author.companyId, author.agentId);
  if (!owner || (prior.thread.teamId && owner.teamId !== prior.thread.teamId)) throw new NotFoundError("Conversation not found");
  if (prior.thread.ownerAgentId !== author.agentId || prior.message.sender.kind !== "agent" ||
    prior.message.sender.id !== (author.initiatingAgentId ?? author.agentId) || (author.taskId && prior.thread.sourceTaskId !== author.taskId) ||
    (draft.threadId && prior.thread.id !== draft.threadId) ||
    draft.body !== originalBody || sourceKind !== (prior.attempt?.sourceKind ?? null) ||
    prior.message.requestFingerprint !== draftFingerprint(draft, requestInput)) {
    throw new ConflictError("Message delivery key already used");
  }
  return { threadId: prior.thread.id, messageId: prior.message.id, sourceId: prior.attempt?.sourceId ?? null, attemptId: prior.attempt?.id ?? null };
}

function draftFingerprint(draft: RequestMessageDraft, input: unknown) {
  return fingerprint({ document: draft.document, subject: draft.subject, threadId: draft.threadId, previewUrl: draft.previewUrl,
    revisionId: draft.revisionId, expectedAttemptId: draft.expectedAttemptId, expectedOwnerMessageId: draft.expectedOwnerMessageId, input });
}

export function fingerprint(input: unknown): string {
  const canonical = JSON.stringify(input, (_key, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/** Deliver the owner's draft on the original decision, preserving its actions, evidence and links. */
export async function authorPendingNotice(tx: Tx, author: RequestAuthor, draft: RequestMessageDraft, threadId: string, attemptId: string, reviewCommand?: { input: unknown }) {
  const { companyId, agentId } = author;
  if (!await lockCompany(tx, companyId)) throw new NotFoundError("Organization not found");
  const thread = await ownedThread(tx, author, threadId);
  const owner = await activeRequestOwner(tx, companyId, agentId);
  if (!owner || (thread.teamId && thread.teamId !== owner.teamId)) throw new NotFoundError("Conversation not found");
  const [attempt] = await tx.select().from(requestThreadAttempts)
    .where(and(eq(requestThreadAttempts.id, attemptId), eq(requestThreadAttempts.threadId, threadId))).for("update");
  if (!attempt) throw new ConflictError("This request has changed");
  const input = reviewCommand?.input ?? { authorAttemptId: attemptId };
  const prior = await priorAuthoredRequest(tx, author, draft, attempt.sourceKind, input);
  if (prior) return prior;
  const [opening, later] = await tx.select().from(requestThreadMessages)
    .where(eq(requestThreadMessages.threadId, threadId)).limit(2);
  if (attempt.status !== "open" || later || opening?.id !== attempt.messageId || opening.sender.kind !== "system") {
    throw new ConflictError("This request has already been answered or explained");
  }
  const [assigned] = await tx.select({ id: requestThreadSources.threadId }).from(requestThreadSources).where(and(
    eq(requestThreadSources.threadId, threadId), eq(requestThreadSources.sourceKind, "legacy_authoring"),
    eq(requestThreadSources.sourceId, `${attempt.sourceKind}:${attempt.sourceId}`),
  ));
  if ((!assigned && !(reviewCommand && attempt.review)) || !await requestSourceIsActive(tx, { companyId, agentId, userId: thread.recipientUserId }, threadId, attemptId)) {
    throw new ConflictError("This request has closed");
  }
  const requestFingerprint = draftFingerprint(draft, input);
  const delivered = await appendRequestMessage(tx, companyId, threadId, {
    sender: { kind: "agent", id: agentId, role: owner.role, team: owner.team },
    body: draft.body, sharedDocument: draft.document ?? null, deliveryKey: draft.deliveryKey, requestFingerprint,
  });
  await tx.update(requestThreadAttempts).set({ messageId: delivered.id }).where(eq(requestThreadAttempts.id, attemptId));
  await tx.update(requestThreadAttachments).set({ messageId: delivered.id }).where(eq(requestThreadAttachments.messageId, opening.id));
  await tx.delete(requestThreadMessages).where(eq(requestThreadMessages.id, opening.id));
  await tx.update(requestThreads).set({ subject: draft.subject }).where(eq(requestThreads.id, threadId));
  return { threadId, messageId: delivered.id };
}

export async function publishAuthoredRequest(tx: Tx, author: RequestAuthor, draft: RequestMessageDraft, request?: {
  source: NewRequestThread["source"]; actions: RequestThreadAction[]; input: unknown; decision?: string | undefined; attachments?: string[]; review?: RequestReviewEvidence | undefined; threadId?: string | undefined; systemNotice?: boolean; subject?: string; amendmentBaselineId?: string | undefined;
}) {
  const { companyId, agentId } = author;
  const owner = await activeRequestOwner(tx, companyId, agentId);
  if (!owner) throw new NotFoundError("Request owner not found");
  const writer = author.initiatingAgentId ? await activeRequestOwner(tx, companyId, author.initiatingAgentId) : owner;
  if (!writer || writer.teamId !== owner.teamId) throw new NotFoundError("Request author not found");
  const subject = request?.subject ?? draft.subject;
  const sender: RequestMessageSender = request?.systemNotice
    ? { kind: "system", id: null, role: "System", team: owner.team }
    : { kind: "agent", id: writer.id, role: writer.role, team: writer.team };
  const key = draftFingerprint(draft, request?.input);
  const message = { body: draft.body, sharedDocument: draft.document ?? null, deliveryKey: draft.deliveryKey, sender,
    ...(request?.attachments ? { attachments: request.attachments } : {}), requestFingerprint: key,
  };
  const source = request?.source ?? { kind: "agent_message", id: draft.deliveryKey };
  let threadId = request?.threadId ?? draft.threadId;
  if (!threadId) {
    if (!request) throw new ConflictError("A follow-up needs a conversation");
    const task = await sourceTask(tx, companyId, author.taskId);
    if (task?.conversationAgentId && task.conversationAgentId !== agentId) throw new NotFoundError("Source task not found");
    const thread = await createRequestThreadWithin(tx, {
      companyId, ownerAgentId: agentId, teamId: owner.teamId, recipientUserId: task?.recipientUserId ?? null, readCapability: "company:read",
      sourceTaskId: author.taskId, subject, source, message, attempt: { actions: request.actions, review: request.review },
    });
    threadId = thread.id;
  } else {
    const thread = request?.amendmentBaselineId ? await amendmentConversation(tx, author, threadId, request.amendmentBaselineId)
      : await ownedThread(tx, author, threadId, request?.review, request?.decision);
    if (request?.amendmentBaselineId && (thread.ownerAgentId !== agentId || thread.sourceTaskId !== author.taskId)) {
      await tx.update(requestThreads).set({ ownerAgentId: agentId, sourceTaskId: author.taskId }).where(eq(requestThreads.id, threadId));
    }
    if (request && thread.handoff) {
      const { handoff } = thread;
      if (thread.ownerAgentId !== writer.id || (thread.teamId && thread.teamId !== writer.teamId)) throw new NotFoundError("Conversation not found");
      if (request.systemNotice || draft.threadId !== thread.id || draft.expectedAttemptId !== handoff.attemptId ||
        draft.expectedOwnerMessageId !== handoff.ownerMessageId) {
        throw new ConflictError("Read the latest owner message and return the decision in this conversation.", {
          code: "stale_review_return", threadId, expectedAttemptId: handoff.attemptId, expectedOwnerMessageId: handoff.ownerMessageId,
        });
      }
      const [origin] = await tx.select().from(requestThreadAttempts).where(and(
        eq(requestThreadAttempts.threadId, threadId), eq(requestThreadAttempts.id, handoff.attemptId)));
      const returned = source.kind === "interaction" && await findInteraction(tx, companyId, source.id);
      const rejected = (message: string, reason: string) => new ConflictError(message, {
        code: "inapplicable_review_return", reason, threadId, attemptId: handoff.attemptId, ownerMessageId: handoff.ownerMessageId,
      });
      if (!origin || !returned || returned.kind !== "approve") throw rejected("Return the outstanding approval in this conversation.", "missing_approval");
      const original = origin.sourceKind === "interaction" && origin.sourceId ? await findInteraction(tx, companyId, origin.sourceId) : null;
      if (!original || (original.id !== returned.id && ["accepted", "rejected", "withdrawn"].includes(original.status))) {
        throw rejected("The original decision has ended. Answer or withdraw the handoff with reply_to_request.", "decision_ended");
      }
      const previous = handoff.payload ?? (original.id !== returned.id ? original.payload as ApprovePayload : undefined);
      if (!previous) throw rejected("The original decision terms could not be verified. Answer or withdraw this handoff before opening an independent decision.", "missing_terms");
      const next = returned.payload as ApprovePayload;
      const document = previous?.subject?.kind === "document" ? previous.subject : null;
      const discretionary = !previous.effect && !previous.reviewScope && !origin.review;
      const originalScope = previous?.decisionScope ?? origin.review?.decisionScope ?? (origin.reviewedDocument || origin.review ? "exact_material" : "direction");
      const rejectReturn = (reason: string) => rejected("Return the original outstanding decision and its material. To answer or withdraw it, use reply_to_request with the handoff disposition.", reason);
      if (next.decisionScope && next.decisionScope !== originalScope && !request.review) throw rejectReturn("decision_scope");
      if (previous?.independentPurpose !== next.independentPurpose || !isDeepStrictEqual(previous?.amendment, next.amendment)) throw rejectReturn("decision_identity");
      if (!document && !origin.reviewedDocument && !origin.review && next.reviewedDocument && !request.review) throw rejectReturn("review_material");
      if (discretionary || previous.effect?.kind === "complete_task" || previous.effect?.kind === "send_out") {
        if (discretionary && original.taskId !== returned.taskId) throw rejectReturn("affected_task");
        const [affected] = await tx.select({ status: tasks.status }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, returned.taskId))).for("update");
        if (!affected || ["done", "cancelled"].includes(affected.status)) throw rejectReturn("work_ended");
      }
      if (discretionary && !document && !origin.reviewedDocument && !request.review &&
        (next.subject?.kind === "document" || (!previous.subject && (next.subject || next.title !== previous.title || next.detail !== previous.detail)))) throw rejectReturn("choice_changed");
      // An unpinned historical document can be returned as a canonical review only when its original
      // text belongs to that same document. A response attached to the task proves nothing about this.
      let linkedCheckpoint = false;
      if (document && !previous?.effect && !previous?.reviewScope && !origin.reviewedDocument) {
        const checkpoint = request.review && next.reviewScope?.kind === "product_checkpoint" && author.taskId === thread.sourceTaskId;
        const revisionId = checkpoint ? request.review!.revisionId : next.reviewedDocument?.revisionId;
        const [current] = revisionId ? await tx.select({ documentId: documentRevisions.documentId, number: documentRevisions.revisionNumber })
          .from(documentRevisions).where(and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.id, revisionId))) : [];
        if (current && (!document.documentId || document.documentId === current.documentId)) {
          const [baseline] = await tx.select({ id: documentRevisions.id }).from(documentRevisions).where(and(
            eq(documentRevisions.documentId, current.documentId), eq(documentRevisions.body, document.body),
            handoff.intent === "request_changes" ? lt(documentRevisions.revisionNumber, current.number) : undefined)).limit(1);
          if (!baseline) throw rejectReturn("unrelated_document");
          linkedCheckpoint = !!checkpoint;
        } else throw rejectReturn("unrelated_document");
      }
      const revisionRequested = handoff.intent === "request_changes" || handoff.intent === "feedback";
      if (discretionary && !linkedCheckpoint && !revisionRequested &&
        ((document && (next.subject?.kind !== "document" || next.subject.body !== document.body)) ||
        (origin.reviewedDocument && next.reviewedDocument?.revisionId !== origin.reviewedDocument.revisionId))) throw rejectReturn("choice_changed");
      if (document?.documentType && !linkedCheckpoint &&
        (next.subject?.kind !== "document" || document.documentType !== next.subject.documentType)) throw rejectReturn("document_type");
      const sameCheckpoint = !previous?.reviewScope && next.reviewScope?.kind === "product_checkpoint" &&
        next.reviewScope.workProductId === origin.review?.workProductId;
      if ((!linkedCheckpoint && (!isDeepStrictEqual(previous?.effect, next.effect) || (!sameCheckpoint && !isDeepStrictEqual(previous?.reviewScope, next.reviewScope)))) ||
        previous?.checkpoint !== next.checkpoint || (previous?.reviewScope?.kind !== "task_artifact" && previous?.decisionKey && previous.decisionKey !== next.decisionKey) ||
        (origin.reviewedDocument && origin.reviewedDocument.documentId !== next.reviewedDocument?.documentId) ||
        (!previous?.effect && previous?.subject && previous.subject.kind !== "document" && !isDeepStrictEqual(previous.subject, next.subject)) ||
        (document?.documentId && !linkedCheckpoint && document.documentId !== next.reviewedDocument?.documentId)) {
        throw rejected("The action or material belongs to a different decision.", "consequence_or_material");
      }
      const originalRevision = origin.review?.revisionId ?? origin.reviewedDocument?.revisionId ?? previous?.artifactRevisionId ?? previous?.reviewedDocument?.revisionId ?? previous?.revisionId;
      const revision = request.review?.revisionId ?? next.reviewedDocument?.revisionId ?? next.artifactRevisionId;
      if ((document || originalRevision || revision || handoff.intent === "request_changes") &&
        (!revision || draft.revisionId !== revision)) throw new ConflictError("Identify the current document revision in the review draft.");
      if (handoff.intent === "request_changes" && (revision === originalRevision || revision === previous?.reviewedDocument?.revisionId || revision === previous?.revisionId ||
        (!originalRevision && document && next.subject?.kind === "document" && next.subject.body === document.body))) {
        throw new ConflictError("Submit the revised material before returning the decision.");
      }
      await tx.update(requestThreads).set({ handoff: null }).where(eq(requestThreads.id, threadId));
    } else if (request && draft.expectedOwnerMessageId) {
      throw new ConflictError("This owner handoff has already been returned.", { code: "stale_review_return", threadId, attemptId: draft.expectedAttemptId });
    }
    if (request?.review && draft.expectedAttemptId) {
      const [last] = await tx.select({ id: requestThreadAttempts.id }).from(requestThreadAttempts)
        .innerJoin(requestThreadMessages, eq(requestThreadMessages.id, requestThreadAttempts.messageId))
        .where(eq(requestThreadAttempts.threadId, threadId)).orderBy(desc(requestThreadMessages.sequence)).limit(1);
      if (last?.id !== draft.expectedAttemptId) throw new ConflictError("This review has changed. Read the latest reply.");
    }
    if (thread.teamId && thread.teamId !== owner.teamId) throw new NotFoundError("Conversation not found");
    if (thread.subject !== subject) await tx.update(requestThreads).set({ subject }).where(eq(requestThreads.id, thread.id));
    if (request) {
      if (!request.review && !request.amendmentBaselineId && await reviewForThread(tx, companyId, threadId)) throw new ConflictError("This conversation belongs to a deliverable review");
      const open = await getOpenRequestAttempt(tx, threadId);
      if (open) {
        if (open.sourceKind !== source.kind || open.sourceId !== source.id) {
          const shown = request.review;
          const previous = shown && open.sourceKind === "interaction" && open.sourceId
            ? await findInteraction(tx, companyId, open.sourceId) : null;
          const effect = previous?.payload.effect as { kind?: string; taskId?: string } | undefined;
          const staleReview = shown && previous?.kind === "approve" &&
            (previous.status !== "pending" || previous.payload.revisionId !== shown.revisionId ||
              effect?.kind !== shown.effectKind || effect.taskId !== author.taskId || open.review?.revisionId !== shown.revisionId ||
              open.review.effectKind !== shown.effectKind || !open.actions.some(({ key }) => key === "approve"));
          if (!staleReview) throw new ConflictError("This conversation already has an open request");
        }
        await tx.update(requestThreadAttempts).set({ status: "superseded", outcome: "replaced", closedAt: new Date() })
          .where(eq(requestThreadAttempts.id, open.id));
      }
      const [mapping] = await tx.insert(requestThreadSources).values({
        companyId, threadId, sourceKind: source.kind, sourceId: source.id,
      }).onConflictDoNothing().returning();
      if (!mapping) {
        const [existing] = await tx.select().from(requestThreadSources).where(and(
          eq(requestThreadSources.companyId, companyId), eq(requestThreadSources.sourceKind, source.kind), eq(requestThreadSources.sourceId, source.id),
        ));
        if (existing?.threadId !== threadId) throw new ConflictError("This decision belongs to another conversation");
      }
    }
    const appended = await appendRequestMessage(tx, companyId, threadId, message);
    if (request) await appendRequestAttempt(tx, { threadId, messageId: appended.id, actions: request.actions, review: request.review, source });
    return { threadId, messageId: appended.id };
  }
  const [initial] = await tx.select({ id: requestThreadMessages.id }).from(requestThreadMessages)
    .where(and(eq(requestThreadMessages.threadId, threadId), eq(requestThreadMessages.deliveryKey, draft.deliveryKey)));
  if (!initial) throw new ConflictError("This decision already belongs to a conversation. Include its threadId to follow up.", { threadId });
  return { threadId, messageId: initial.id };
}

const decisions = (key: string, label: string): RequestThreadAction => ({ key, label, capability: "decisions:answer" });

export function interactionRequestActions(interaction: TaskInteraction): RequestThreadAction[] {
  const payload = interaction.payload as Record<string, unknown>;
  const effect = payload.effect as { kind?: string } | undefined;
  const actions = (() => {
    switch (interaction.kind) {
      case "questions": return [decisions("respond", "Answer")];
      case "item_verdicts": return [decisions("verdicts", "Submit verdicts")];
      case "approve":
        if (effect?.kind === "run_tool_call") return [{ ...decisions("held_tool", "Decide tool permission"), mode: "source" as const }];
        return [decisions("approve", reviewDecisionLabel(interaction.payload as ApprovePayload) ?? "Approve"), decisions("refuse", "Decline")];
      case "confirmation":
      case "checkbox_confirmation":
      case "suggested_tasks":
        return [
          decisions("accept", typeof payload.acceptLabel === "string" ? payload.acceptLabel : "Accept"),
          decisions("reject", typeof payload.declineLabel === "string" ? payload.declineLabel : "Decline"),
        ];
    }
  })();
  return actions.map((action) => ({ ...action, ...(isOptionalInteraction(payload) ? { optional: true } : {}) }));
}

/** The original requester owns the reply after reassignment. Use the current assignee or the function lead if the requester is unavailable. */
export async function resolveRequestOwner(tx: Executor, companyId: string, taskId: string | null, preferredId: string | null, scope?: { teamId: string | null; recipientUserId: string | null }) {
  const preferred = await activeRequestOwner(tx, companyId, preferredId);
  if (preferred && (!scope?.teamId || preferred.teamId === scope.teamId)) return preferred;
  const task = await sourceTask(tx, companyId, taskId);
  const assignee = await activeRequestOwner(tx, companyId, task?.assigneeKind === "agent" ? task.assigneeId : null);
  if (scope?.recipientUserId) return null;
  if (assignee && (!scope?.teamId || scope.teamId === assignee.teamId)) return assignee;
  const leadId = task?.businessFunctionId ? await leadOfFunction(tx, companyId, task.businessFunctionId) : null;
  const lead = await activeRequestOwner(tx, companyId, leadId);
  return !scope?.teamId || scope.teamId === lead?.teamId ? lead : null;
}


export function accessRequestActions(request: AccessRequest): RequestThreadAction[] {
  const action = (key: string, label: string): RequestThreadAction => ({ key, label, capability: "tools:configure", mode: "source" });
  return [
    action("sign_in", "Sign in"),
    ...(request.kind || request.identity ? [action("connect", "Connect account")] : []),
    action("decline", "Decline"),
  ];
}

import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { artifacts, type requestThreadAttempts, documentAnnotationComments, documentAnnotations, documentReviewSubmissions, documentRevisions, documents, newId, requestReviewObligations, tasks, type Tx } from "@hindsight-os/db";
import { can, reviewDecisionLabel } from "@hindsight-os/shared";
import type { ApprovePayload, DocumentReviewSubmit, DocumentReviewTarget, TaskInteraction } from "@hindsight-os/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import * as docs from "../repos/documents";
import { lockInteraction, updateInteraction, type InteractionRow } from "../repos/interactions";
import { findRequestThread, findRequestThreadBySource, getOpenRequestAttempt, requestSourceIsActive, type RequestThreadActor } from "../repos/request-threads";
import { mailVisibleTo } from "../repos/mail-recipient";
import { reviewForInteraction } from "../repos/request-reviews";
import { currentDeliverableRevisionOfTask, deliverableMediaOf } from "../repos/work-product-reads";
import { taskReviewDocuments } from "./attached-documents";
import { assertShownFields } from "./owner-review-view";
import { assertWithinLimit } from "./documents";

export type SubmittedDocumentReview = {
  submissionId: string; documentId: string; originalRevisionId: string; reviewerRevisionId: string; reviewerRevisionNumber: number; annotationIds: string[];
};

const changed = () => new ConflictError("The review changed while your draft was open. Reopen the current request to review the changes.");

async function reviewContext(tx: Tx, actor: RequestThreadActor, id: string) {
  const row = await lockInteraction(tx, actor.companyId, id);
  const [visible] = row ? await tx.select({ id: tasks.id }).from(tasks)
    .where(and(eq(tasks.id, row.taskId), eq(tasks.companyId, actor.companyId), mailVisibleTo(actor.userId))) : [];
  if (!row || !visible) throw new NotFoundError("Review request not found");
  const thread = await findRequestThreadBySource(tx, actor.companyId, { kind: "interaction", id });
  if (thread) await findRequestThread(tx, actor, thread.id, { lock: true });
  return { row, thread, actor };
}

/** A plain approval can refer to an attached document or the deliverable of its own task. */
export async function approvalDocument(tx: Tx, companyId: string, taskId: string, documentId?: string | null) {
  if (documentId) {
    const [attached] = await taskReviewDocuments(tx, companyId, taskId, documentId);
    if (attached) return { pin: attached, attached: true };
  }
  const current = await currentDeliverableRevisionOfTask(tx, companyId, taskId, { lock: true });
  if (!current || await deliverableMediaOf(tx, companyId, current.workProductId)) return null;
  const [pin] = await tx.select({ documentId: documents.id, title: documents.title, revisionId: documentRevisions.id,
    revisionNumber: documentRevisions.revisionNumber }).from(documentRevisions)
    .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
    .where(and(eq(documentRevisions.id, current.revisionId), documentId ? eq(documents.id, documentId) : undefined));
  return pin ? { pin, attached: false } : null;
}

/** Check the same material on delivery and again when an agent starts rework. */
export async function assertFeedbackRevision(tx: Tx, row: InteractionRow, attempt: typeof requestThreadAttempts.$inferSelect, seen: string | null) {
  if (!seen) return;
  const payload = row.payload as ApprovePayload;
  const document = payload.reviewedDocument ?? attempt.reviewedDocument;
  if (document) {
    const current = await approvalDocument(tx, row.companyId, row.taskId, document.documentId);
    if (current?.pin.revisionId !== seen) throw changed();
  } else if (attempt.review) {
    await assertShownFields(tx, row.companyId, attempt.review);
    const current = await currentDeliverableRevisionOfTask(tx, row.companyId, row.taskId, { lock: true });
    if (current?.revisionId !== seen) throw changed();
  } else if (payload.reviewScope?.kind === "task_artifact") {
    const [artifact] = await tx.select({ revision: documents.currentRevisionId }).from(artifacts)
      .innerJoin(documents, eq(documents.id, artifacts.documentId)).where(and(eq(artifacts.companyId, row.companyId),
        eq(artifacts.id, payload.reviewScope.artifactId), eq(artifacts.taskId, row.taskId))).for("update");
    if (artifact?.revision !== seen) throw changed();
  }
}

export async function pinApprovalSubject(tx: Tx, companyId: string, taskId: string, payload: ApprovePayload, at?: Date) {
  const subject = payload.subject;
  if (payload.effect || subject?.kind !== "document") return null;
  const source = await approvalDocument(tx, companyId, taskId, subject.documentId);
  if (!source) return null;
  const version = await docs.findRevisionById(tx, companyId, source.pin.revisionId);
  if (!version || version.body !== subject.body || version.mediaArtifactId || (at && version.createdAt > at)) return null;
  return source;
}

type ReviewContext = Awaited<ReturnType<typeof reviewContext>>;

async function targetWithin(tx: Tx, { row, thread, actor }: ReviewContext) {
  let payload = row.payload as unknown as ApprovePayload;
  const effect = payload.effect;
  if (row.kind !== "approve" || row.status !== "pending") return null;
  if (effect && ((effect.kind !== "complete_task" && effect.kind !== "send_out") || effect.taskId !== row.taskId)) return null;
  if (!effect && !payload.reviewedDocument) {
    // An older request may carry only the text visible when it was sent.
    const source = await pinApprovalSubject(tx, row.companyId, row.taskId, payload, row.pendingSince);
    if (!source) return null;
    payload = { ...payload, reviewedDocument: source.pin };
  }
  const attempt = thread && await getOpenRequestAttempt(tx, thread.id);
  if (thread && (!attempt || attempt.sourceId !== row.id || attempt.sourceKind !== "interaction")) return null;
  if (thread && attempt && (!attempt.actions.some(action => action.key === "approve" && !action.mode && can(actor.role, action.capability)) ||
    !await requestSourceIsActive(tx, actor, thread.id, attempt.id))) return null;
  const review = await reviewForInteraction(tx, row.companyId, row.id);
  if (review && (review.status !== "ready" || review.threadId !== thread?.id || review.effectKind !== effect?.kind || review.taskId !== row.taskId)) return null;
  if (attempt?.review?.material === "preview" || attempt?.review?.mediaArtifactId) return null;
  let revisionId: string;
  if (payload.reviewedDocument) {
    if (review || payload.revisionId) return null;
    if (effect && await currentDeliverableRevisionOfTask(tx, row.companyId, row.taskId, { lock: true })) return null;
    const doc = (await approvalDocument(tx, row.companyId, row.taskId, payload.reviewedDocument.documentId))?.pin;
    if (!doc || doc.revisionId !== payload.reviewedDocument.revisionId || (attempt?.reviewedDocument && attempt.reviewedDocument.revisionId !== doc.revisionId)) return null;
    revisionId = doc.revisionId;
  } else {
    const current = await currentDeliverableRevisionOfTask(tx, row.companyId, row.taskId, { lock: true });
    if (!current || current.revisionId !== payload.revisionId || (review && review.revisionId !== current.revisionId) || (attempt?.review && attempt.review.revisionId !== current.revisionId)) return null;
    if (await deliverableMediaOf(tx, row.companyId, current.workProductId)) return null;
    revisionId = current.revisionId;
  }
  const [version] = await tx.select({ doc: documents, revision: documentRevisions }).from(documents)
    .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(and(eq(documents.companyId, row.companyId), eq(documentRevisions.id, revisionId)));
  if (!version || version.revision.mediaArtifactId) return null;
  const chain = and(eq(documentReviewSubmissions.companyId, row.companyId), eq(documentReviewSubmissions.documentId, version.doc.id),
    or(thread ? eq(documentReviewSubmissions.threadId, thread.id) : undefined,
      and(isNull(documentReviewSubmissions.threadId), eq(documentReviewSubmissions.interactionId, row.id))),
    inArray(documentReviewSubmissions.outcome, ["request_revision", "feedback"]));
  const [baseline] = await tx.select({ id: documentRevisions.id, body: documentRevisions.body }).from(documentReviewSubmissions)
    .innerJoin(documentRevisions, eq(documentReviewSubmissions.reviewerRevisionId, documentRevisions.id))
    .where(chain).orderBy(desc(documentReviewSubmissions.createdAt)).limit(1);
  const open = await tx.select({ id: documentAnnotations.id }).from(documentReviewSubmissions)
    .innerJoin(documentAnnotations, eq(documentAnnotations.reviewSubmissionId, documentReviewSubmissions.id))
    .where(and(chain, isNull(documentAnnotations.resolvedAt)));
  const decisionLabel = reviewDecisionLabel(payload);
  const target: DocumentReviewTarget = { documentId: version.doc.id, revisionId, revisionNumber: version.revision.revisionNumber,
    body: version.revision.body, title: version.doc.title, attemptId: attempt?.id ?? null,
    ...(attempt?.review?.authorizationLabel && !/^Approve revision \d+$/.test(attempt.review.authorizationLabel)
      ? { authorizationLabel: attempt.review.authorizationLabel } : decisionLabel ? { authorizationLabel: decisionLabel } : {}),
    previousBody: baseline?.body ?? null, previousReviewerRevisionId: baseline?.id ?? null, priorAnnotationIds: open.map(a => a.id) };
  return { target, doc: version.doc, payload };
}

export async function discoverDocumentReview(tx: Tx, actor: RequestThreadActor, id: string) {
  const context = await reviewContext(tx, actor, id);
  return { target: (await targetWithin(tx, context))?.target ?? null };
}

export async function submitDocumentReview(tx: Tx, actor: RequestThreadActor, id: string, input: Omit<DocumentReviewSubmit, "outcome"> & { outcome: DocumentReviewSubmit["outcome"] | "feedback" },
  decide: (review: SubmittedDocumentReview) => Promise<TaskInteraction>) {
  const context = await reviewContext(tx, actor, id);
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const [prior] = await tx.select().from(documentReviewSubmissions).where(eq(documentReviewSubmissions.id, input.submissionId));
  if (prior) {
    if (prior.interactionId !== id || prior.actorId !== actor.userId || prior.companyId !== actor.companyId || prior.fingerprint !== fingerprint || !prior.decision) throw changed();
    return prior.decision;
  }
  const found = await targetWithin(tx, context);
  if (!found || input.revisionId !== found.target.revisionId || input.attemptId !== found.target.attemptId) throw changed();
  const { target, doc, payload } = found;
  const { companyId, userId } = actor;
  const { taskId } = context.row;
  const accepted = new Set(input.acceptedAnnotationIds);
  if ([...accepted].some(id => !target.priorAnnotationIds.includes(id))) throw changed();
  if (accepted.size) {
    const responses = await tx.selectDistinct({ id: documentAnnotationComments.annotationId }).from(documentAnnotationComments)
      .where(and(inArray(documentAnnotationComments.annotationId, [...accepted]), isNotNull(documentAnnotationComments.responseKind)));
    if (responses.length !== accepted.size) throw new ConflictError("Only comments with an agent response can be accepted.");
  }
  for (const comment of input.comments) {
    const source = comment.source === "draft" ? input.body : target.body;
    if (comment.end - comment.start !== comment.quote.length || (!comment.detached &&
      (source.slice(comment.start, comment.end) !== comment.quote || !source.slice(0, comment.start).endsWith(comment.prefix) || !source.slice(comment.end).startsWith(comment.suffix))))
      throw new ValidationError("The comment no longer matches its selected passage.");
  }
  const annotationIds = target.priorAnnotationIds.filter(id => !accepted.has(id));
  const edited = input.body !== target.body;
  if (input.outcome === "request_revision" && !edited && !input.comments.length && !input.note && !annotationIds.length)
    throw new ValidationError("Add a comment, an edit, or a revision request.");
  let reviewerRevisionId = target.revisionId;
  let reviewerRevisionNumber = target.revisionNumber;
  if (edited) {
    assertWithinLimit(doc, input.body);
    const version = await docs.insertRevision(tx, { id: newId(), companyId, documentId: doc.id, revisionNumber: (await docs.maxRevisionNumber(tx, doc.id)) + 1,
      taskId, authorKind: "user", authorId: userId, body: input.body, summary: "Edited during review" });
    reviewerRevisionId = version.id;
    reviewerRevisionNumber = version.revisionNumber;
    // The original request message stays pinned. Move its active obligation before the ordinary revision
    // write supersedes other outstanding reviews of the former version.
    await tx.update(requestReviewObligations).set({ revisionId: version.id }).where(and(eq(requestReviewObligations.companyId, companyId), eq(requestReviewObligations.interactionId, id)));
    await docs.setCurrentRevision(tx, doc.id, version.id);
  }
  if (edited || (payload.reviewedDocument && !context.row.payload.reviewedDocument)) {
    const pin = payload.reviewedDocument ? { reviewedDocument: { ...payload.reviewedDocument, revisionId: reviewerRevisionId, revisionNumber: reviewerRevisionNumber } } : { revisionId: reviewerRevisionId };
    await updateInteraction(tx, id, { payload: { ...context.row.payload, ...pin } });
  }
  const [submission] = await tx.insert(documentReviewSubmissions).values({ id: input.submissionId, companyId, actorId: userId, interactionId: id, taskId,
    threadId: context.thread?.id ?? null, documentId: doc.id, originalRevisionId: target.revisionId, reviewerRevisionId, fingerprint, outcome: input.outcome, note: input.note ?? null })
    .onConflictDoNothing().returning({ id: documentReviewSubmissions.id });
  if (!submission) throw changed();
  if (accepted.size) await tx.update(documentAnnotations).set({ resolvedAt: new Date(), resolvedByUserId: userId, updatedAt: new Date() })
    .where(inArray(documentAnnotations.id, [...accepted]));
  for (const { quote, body, source, start, end, prefix, suffix, detached } of input.comments) {
    const annotationId = newId();
    annotationIds.push(annotationId);
    await tx.insert(documentAnnotations).values({ id: annotationId, companyId, documentId: doc.id, reviewSubmissionId: input.submissionId,
      quote, revisionId: source === "draft" ? reviewerRevisionId : target.revisionId, anchor: { start, end, prefix, suffix, detached: !!detached, source },
      createdByKind: "user", createdById: userId, ...(input.outcome === "approve" ? { resolvedAt: new Date(), resolvedByUserId: userId } : {}) });
    await tx.insert(documentAnnotationComments).values({ id: newId(), companyId, annotationId, body, authorKind: "user", authorId: userId });
  }
  const decision = await decide({ submissionId: input.submissionId, documentId: doc.id, originalRevisionId: target.revisionId, reviewerRevisionId, reviewerRevisionNumber, annotationIds });
  await tx.update(documentReviewSubmissions).set({ decision }).where(eq(documentReviewSubmissions.id, input.submissionId));
  return decision;
}

import { agentWakeupRequests, documentAnnotationComments, documentAnnotations, documentReviewSubmissions, documentRevisions, newId, type Database, type Executor } from "@hindsight-os/db";
import type { ReviewCommentResponse } from "@hindsight-os/shared";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import type { AgentPrincipal } from "../auth/current-actor";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { AnnotationService } from "./annotations";

/** A task can be moved back to an earlier stage. Its actual change-request wake names the reworker and the comments they received. */
async function assignedReview(tx: Executor, p: AgentPrincipal, interactionId: string) {
  const missing = () => new NotFoundError("Document review not found for this assignment.");
  if (!p.taskId) throw missing();
  const [wake] = await tx.select({
    submissionId: sql<string>`${agentWakeupRequests.payload} #>> '{sentBack,documentReview,submissionId}'`,
    revision: sql<string>`${agentWakeupRequests.payload} #>> '{sentBack,documentReview,reviewerRevisionId}'`,
    annotationIds: sql<string[]>`${agentWakeupRequests.payload} #> '{sentBack,documentReview,annotationIds}'`,
  }).from(agentWakeupRequests).where(and(
    eq(agentWakeupRequests.companyId, p.companyId), eq(agentWakeupRequests.agentId, p.agentId),
    eq(agentWakeupRequests.taskId, p.taskId),
    sql`${agentWakeupRequests.payload} #>> '{sentBack,interactionId}' = ${interactionId}`,
    sql`${agentWakeupRequests.payload} #> '{sentBack,documentReview}' is not null`,
  )).orderBy(desc(agentWakeupRequests.createdAt)).limit(1);
  if (!wake || !Array.isArray(wake.annotationIds)) throw missing();
  const [review] = await tx.select({
    documentId: documentReviewSubmissions.documentId, originalRevisionId: documentReviewSubmissions.originalRevisionId,
    reviewerRevisionId: documentReviewSubmissions.reviewerRevisionId, note: documentReviewSubmissions.note,
    body: documentRevisions.body, revisionNumber: documentRevisions.revisionNumber,
  }).from(documentReviewSubmissions)
    .innerJoin(documentRevisions, eq(documentRevisions.id, documentReviewSubmissions.reviewerRevisionId))
    .where(and(eq(documentReviewSubmissions.id, wake.submissionId), eq(documentReviewSubmissions.companyId, p.companyId), eq(documentReviewSubmissions.interactionId, interactionId),
      eq(documentReviewSubmissions.outcome, "request_revision"), eq(documentReviewSubmissions.reviewerRevisionId, wake.revision)));
  if (!review) throw missing();
  return { ...review, annotationIds: wake.annotationIds };
}

export function createDocumentReviewHandoff(db: Database, annotations: AnnotationService) {
  return {
    async read(p: AgentPrincipal, interactionId: string) {
      const { annotationIds, ...review } = await assignedReview(db, p, interactionId);
      return { ...review, annotations: await annotations.list(p.companyId, review.documentId, annotationIds) };
    },
    async respond(p: AgentPrincipal, interactionId: string, reply: ReviewCommentResponse) {
      return db.transaction(async tx => {
        const review = await assignedReview(tx, p, interactionId);
        const [thread] = await tx.select().from(documentAnnotations).where(and(
          eq(documentAnnotations.companyId, p.companyId), eq(documentAnnotations.documentId, review.documentId),
          eq(documentAnnotations.id, reply.annotationId), inArray(documentAnnotations.id, review.annotationIds),
        )).for("update");
        if (!thread) throw new NotFoundError("Comment not found in this review.");
        if (thread.resolvedAt) throw new ConflictError("The reviewer already accepted this comment.");
        if (reply.responseRevisionId) {
          const [revision] = await tx.select({ id: documentRevisions.id }).from(documentRevisions).where(and(
            eq(documentRevisions.companyId, p.companyId), eq(documentRevisions.documentId, review.documentId),
            eq(documentRevisions.id, reply.responseRevisionId), gt(documentRevisions.revisionNumber, review.revisionNumber),
            eq(documentRevisions.authorKind, "agent"), eq(documentRevisions.authorId, p.agentId),
          ));
          if (!revision) throw new ValidationError("Link your follow-up revision of the reviewed document.");
        }
        const id = newId();
        await tx.insert(documentAnnotationComments).values({ id, companyId: p.companyId, ...reply,
          authorKind: "agent", authorId: p.agentId });
        return { id };
      });
    },
  };
}

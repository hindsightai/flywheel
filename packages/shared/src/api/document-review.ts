import { z } from "zod";
import { Id } from "../domain/slug";

export const DocumentReviewTarget = z.object({
  documentId: Id, revisionId: Id, revisionNumber: z.number().int().positive(),
  title: z.string(), body: z.string(), attemptId: Id.nullable(),
  authorizationLabel: z.string().optional(),
  previousBody: z.string().nullable(), previousReviewerRevisionId: Id.nullable(), priorAnnotationIds: z.array(Id),
});
export type DocumentReviewTarget = z.infer<typeof DocumentReviewTarget>;

export const DocumentReviewTargetResponse = z.object({ target: DocumentReviewTarget.nullable() });
export type DocumentReviewTargetResponse = z.infer<typeof DocumentReviewTargetResponse>;

export const DocumentReviewSubmit = z.object({
  submissionId: Id, revisionId: Id, attemptId: Id.nullable(), outcome: z.enum(["approve", "request_revision"]),
  body: z.string().max(500_000), note: z.string().trim().max(10_000).optional(),
  comments: z.array(z.object({
    source: z.enum(["original", "draft"]), quote: z.string().min(1).max(2000),
    start: z.number().int().nonnegative(), end: z.number().int().positive(),
    prefix: z.string().max(500), suffix: z.string().max(500), detached: z.boolean().optional(),
    body: z.string().trim().min(1).max(10_000),
  })).max(100),
  acceptedAnnotationIds: z.array(Id).max(200).optional(),
});
export type DocumentReviewSubmit = z.infer<typeof DocumentReviewSubmit>;

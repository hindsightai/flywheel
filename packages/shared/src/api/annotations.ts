import { z } from "zod";
import { Actor } from "./actors";
import { Id } from "../domain/slug";

/**
 * A comment anchored to a passage of a document.
 *
 * The passage is quoted rather than pointed at. An offset into a body that has since been revised anchors
 * nothing, and a thread that silently moved to the wrong paragraph is worse than one that says it is stale:
 * the quote is what the reader sees, and `stale` says whether the document still contains it.
 */
export const AnnotationComment = z
  .object({ id: Id, body: z.string(), author: Actor.nullable(), responseRevisionId: Id.nullish(), responseKind: z.enum(["addressed", "needs_decision"]).nullish(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() })
  .meta({ id: "AnnotationComment" });
export type AnnotationComment = z.infer<typeof AnnotationComment>;

export const DocumentAnnotation = z
  .object({
    id: Id,
    documentId: Id,
    reviewSubmissionId: Id.nullish(),
    revisionId: Id.nullish(),
    anchor: z.object({ start: z.number(), end: z.number(), prefix: z.string(), suffix: z.string(), source: z.enum(["original", "draft"]).optional(), detached: z.boolean().optional() }).nullish(),
    revisionNumber: z.number().int().positive().nullable(),
    quote: z.string(),
    /** The quoted passage is no longer in the document's current body. The thread is kept and says so. */
    stale: z.boolean(),
    resolvedAt: z.iso.datetime().nullable(),
    createdBy: Actor.nullable(),
    comments: z.array(AnnotationComment),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "DocumentAnnotation" });
export type DocumentAnnotation = z.infer<typeof DocumentAnnotation>;

export const DocumentAnnotationList = z.object({ items: z.array(DocumentAnnotation) }).meta({ id: "DocumentAnnotationList" });
export type DocumentAnnotationList = z.infer<typeof DocumentAnnotationList>;

/** A thread is created with its first comment, so a thread is never empty. */
export const DocumentAnnotationCreate = z
  .object({ quote: z.string().min(1).max(2000), body: z.string().min(1).max(10_000) })
  .meta({ id: "DocumentAnnotationCreate" });
export type DocumentAnnotationCreate = z.infer<typeof DocumentAnnotationCreate>;

export const AnnotationCommentCreate = z.object({ body: z.string().min(1).max(10_000) }).meta({ id: "AnnotationCommentCreate" });
export type AnnotationCommentCreate = z.infer<typeof AnnotationCommentCreate>;

export const DocumentAnnotationPatch = z.object({ resolved: z.boolean() }).meta({ id: "DocumentAnnotationPatch" });
export type DocumentAnnotationPatch = z.infer<typeof DocumentAnnotationPatch>;


export const ReviewCommentResponse = z.object({
  annotationId: Id,
  responseKind: z.enum(["addressed", "needs_decision"]),
  responseRevisionId: Id.optional(),
  body: z.string().trim().min(1).max(10000),
}).refine(input => input.responseKind !== "addressed" || input.responseRevisionId, {
  message: "An addressed comment needs the document revision containing the change.", path: ["responseRevisionId"],
});
export type ReviewCommentResponse = z.infer<typeof ReviewCommentResponse>;

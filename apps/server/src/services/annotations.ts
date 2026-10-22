import { and, asc, eq, inArray } from "drizzle-orm";
import { documentAnnotationComments, documentAnnotations, documentRevisions, documents, newId, type Database } from "@hindsight-os/db";
import type { Actor, AnnotationComment, AnnotationCommentCreate, DocumentAnnotation, DocumentAnnotationCreate } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { NotFoundError, ValidationError } from "../errors";

export interface AnnotationServiceDeps {
  db: Database;
  now?: () => Date;
}

/**
 * Comment threads anchored to passages of a document.
 *
 * A property of documents rather than of any one owner: routines are the first thing in this product that
 * needed them, and a thread on a routine's description is the same object as a thread on a task's brief.
 */
export function createAnnotationService(deps: AnnotationServiceDeps) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  async function currentBody(companyId: string, documentId: string): Promise<{ body: string; revisionId: string | null; revisionNumber: number | null }> {
    const [row] = await db
      .select({ body: documentRevisions.body, revisionId: documentRevisions.id, revisionNumber: documentRevisions.revisionNumber })
      .from(documents)
      .leftJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
      .where(and(eq(documents.companyId, companyId), eq(documents.id, documentId)))
      .limit(1);
    if (!row) throw new NotFoundError("Document not found", { documentId });
    return { body: row.body ?? "", revisionId: row.revisionId ?? null, revisionNumber: row.revisionNumber ?? null };
  }

  const toComment = (row: typeof documentAnnotationComments.$inferSelect): AnnotationComment => ({
    id: row.id,
    body: row.body,
    author: row.authorKind && row.authorId ? ({ kind: row.authorKind, id: row.authorId } as Actor) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

  const service = {
    /**
     * Every thread on a document, each with its comments and whether the passage is still there.
     *
     * `stale` is computed against the current body on read rather than stored. A stored flag would be wrong
     * the moment the document was revised back, and this is one string search over text already loaded.
     */
    async list(companyId: string, documentId: string): Promise<DocumentAnnotation[]> {
      const current = await currentBody(companyId, documentId);
      // `currentBody` above is what refuses a document in another company — it is company-scoped and throws
      // before this runs — so the company predicate here is belt and braces for a future caller that reaches
      // this query another way. It is not what makes a cross-company read a 404 today.
      const rows = await db
        .select({ annotation: documentAnnotations, revisionNumber: documentRevisions.revisionNumber })
        .from(documentAnnotations)
        .leftJoin(documentRevisions, eq(documentRevisions.id, documentAnnotations.revisionId))
        .where(and(eq(documentAnnotations.companyId, companyId), eq(documentAnnotations.documentId, documentId)))
        .orderBy(asc(documentAnnotations.createdAt));
      if (rows.length === 0) return [];
      const comments = await db
        .select()
        .from(documentAnnotationComments)
        .where(inArray(documentAnnotationComments.annotationId, rows.map((row) => row.annotation.id)))
        .orderBy(asc(documentAnnotationComments.createdAt));
      return rows.map((row) => ({
        id: row.annotation.id,
        documentId: row.annotation.documentId,
        revisionNumber: row.revisionNumber ?? null,
        quote: row.annotation.quote,
        stale: !current.body.includes(row.annotation.quote),
        resolvedAt: row.annotation.resolvedAt?.toISOString() ?? null,
        createdBy: row.annotation.createdByKind && row.annotation.createdById ? ({ kind: row.annotation.createdByKind, id: row.annotation.createdById } as Actor) : null,
        comments: comments.filter((comment) => comment.annotationId === row.annotation.id).map(toComment),
        createdAt: row.annotation.createdAt.toISOString(),
      }));
    },

    async get(companyId: string, documentId: string, annotationId: string): Promise<DocumentAnnotation> {
      const found = (await service.list(companyId, documentId)).find((row) => row.id === annotationId);
      if (!found) throw new NotFoundError("Annotation not found", { annotationId });
      return found;
    },

    /**
     * A thread and its first comment, in one transaction.
     *
     * The quote must be in the document as it stands. A thread created against a passage that is not there
     * is stale before anybody has read it, and the mistake is almost always a stale editor rather than an
     * intention — so it is refused at the door with a sentence saying so.
     */
    async create(companyId: string, documentId: string, input: DocumentAnnotationCreate, actor: RequestActor | null): Promise<DocumentAnnotation> {
      const current = await currentBody(companyId, documentId);
      if (!current.body.includes(input.quote)) throw new ValidationError("That passage is not in the document as it stands", { field: "quote" });
      const id = newId();
      await db.transaction(async (tx) => {
        await tx.insert(documentAnnotations).values({
          id,
          companyId,
          documentId,
          revisionId: current.revisionId,
          quote: input.quote,
          createdByKind: actor?.kind ?? null,
          createdById: actor?.id ?? null,
        });
        await tx.insert(documentAnnotationComments).values({
          id: newId(),
          companyId,
          annotationId: id,
          body: input.body,
          authorKind: actor?.kind ?? null,
          authorId: actor?.id ?? null,
        });
      });
      return service.get(companyId, documentId, id);
    },

    async comment(companyId: string, documentId: string, annotationId: string, input: AnnotationCommentCreate, actor: RequestActor | null): Promise<DocumentAnnotation> {
      await service.get(companyId, documentId, annotationId);
      await db.insert(documentAnnotationComments).values({
        id: newId(),
        companyId,
        annotationId,
        body: input.body,
        authorKind: actor?.kind ?? null,
        authorId: actor?.id ?? null,
      });
      return service.get(companyId, documentId, annotationId);
    },

    /** Resolved, or opened again. Both are states somebody chose, and both are recorded with who chose them. */
    async setResolved(companyId: string, documentId: string, annotationId: string, resolved: boolean, userId: string | null): Promise<DocumentAnnotation> {
      await service.get(companyId, documentId, annotationId);
      await db
        .update(documentAnnotations)
        .set({ resolvedAt: resolved ? now() : null, resolvedByUserId: resolved ? userId : null, updatedAt: now() })
        .where(eq(documentAnnotations.id, annotationId));
      return service.get(companyId, documentId, annotationId);
    },

    async remove(companyId: string, documentId: string, annotationId: string): Promise<void> {
      const deleted = await db
        .delete(documentAnnotations)
        .where(and(eq(documentAnnotations.companyId, companyId), eq(documentAnnotations.documentId, documentId), eq(documentAnnotations.id, annotationId)))
        .returning({ id: documentAnnotations.id });
      if (deleted.length === 0) throw new NotFoundError("Annotation not found", { annotationId });
    },
  };
  return service;
}

export type AnnotationService = ReturnType<typeof createAnnotationService>;

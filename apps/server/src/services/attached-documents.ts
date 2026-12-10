import { and, asc, eq, exists, inArray, notInArray, or, sql } from "drizzle-orm";
import { documentRevisions, documents, taskAttachedDocuments, type Executor } from "@hindsight-os/db";
import type { Actor, AttachedCount, AttachedDocument, DocumentOwnerKind } from "@hindsight-os/shared";
import { toActor } from "../db/actors";
import { DomainError } from "../errors";
import { hiddenFromAgent } from "./trust";

/** The owners whose documents a task takes as attached: a business function, the organization and a task. */
const ATTACHABLE_OWNERS: ReadonlySet<DocumentOwnerKind> = new Set(["pipeline", "company", "task"]);

const refused = (message: string, documentId: string) => new DomainError("validation_failed", 422, message, { field: "documentIds", documentId });

/**
 * The attached documents of a task, in the order of the maker. Each row has the size, the day and the note of the
 * current revision. The query does not read a body.
 */
export async function listAttachedDocuments(db: Executor, companyId: string, taskId: string) {
  return db
    .select({
      id: documents.id,
      key: documents.key,
      title: documents.title,
      ownerKind: documents.ownerKind,
      ownerId: documents.ownerId,
      sourceTrust: documents.sourceTrust,
      purpose: documents.purpose,
      revisionId: documentRevisions.id,
      chars: sql<number>`char_length(${documentRevisions.body})`.mapWith(Number),
      changedAt: documentRevisions.createdAt,
      note: documentRevisions.summary,
      addedByKind: taskAttachedDocuments.addedByKind,
      addedById: taskAttachedDocuments.addedById,
    })
    .from(taskAttachedDocuments)
    .innerJoin(documents, eq(documents.id, taskAttachedDocuments.documentId))
    .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(and(eq(taskAttachedDocuments.taskId, taskId), eq(documents.companyId, companyId)))
    .orderBy(asc(taskAttachedDocuments.position));
}

/** A review may name a document written on the task or one explicitly attached to it. */
export function taskReviewDocuments(tx: Executor, companyId: string, taskId: string, documentId?: string) {
  return tx.select({ documentId: documents.id, title: documents.title, revisionId: documentRevisions.id,
    revisionNumber: documentRevisions.revisionNumber }).from(documents)
    .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(and(eq(documents.companyId, companyId), documentId ? eq(documents.id, documentId) : undefined,
      or(and(eq(documents.ownerKind, "task"), eq(documents.ownerId, taskId)),
        exists(tx.select({ id: taskAttachedDocuments.documentId }).from(taskAttachedDocuments)
          .where(and(eq(taskAttachedDocuments.taskId, taskId), eq(taskAttachedDocuments.documentId, documents.id)))))))
    .orderBy(documents.id).for("update");
}

export function toAttachedDocument(row: Awaited<ReturnType<typeof listAttachedDocuments>>[number]): AttachedDocument {
  return { id: row.id, key: row.key, title: row.title, chars: row.chars, changedOn: row.changedAt.toISOString().slice(0, 10), addedBy: toActor(row.addedByKind, row.addedById) };
}

/** The count of the attached documents of a task. */
export async function attachedCountOf(db: Executor, companyId: string, taskId: string): Promise<AttachedCount> {
  return { count: (await listAttachedDocuments(db, companyId, taskId)).length };
}

/**
 * Refuses each id that a task cannot take as an attached document, with a 422 that gives the id: a document that is
 * not in the organization, a document of another kind of owner, and a document whose body the agent `by` may not read.
 */
export async function requireAttachable(tx: Executor, companyId: string, documentIds: readonly string[], by: Actor | null): Promise<void> {
  const found = documentIds.length > 0 ? await tx.select().from(documents).where(and(eq(documents.companyId, companyId), inArray(documents.id, [...documentIds]))) : [];
  for (const id of documentIds) {
    const document = found.find((row) => row.id === id);
    if (!document || !document.currentRevisionId) throw refused(`The document ${id} is not in this organization.`, id);
    if (!ATTACHABLE_OWNERS.has(document.ownerKind)) throw refused(`A task takes a document of a business function, of the organization or of a task. The document ${id} is none of these.`, id);
    if (by?.kind === "agent" && hiddenFromAgent(document.sourceTrust ?? null, by.id)) throw refused(`The document ${id} is hidden until the boss publishes it. You cannot attach it.`, id);
  }
}

/** The ids of the list that are documents of the organization now, in the order of the list. */
export async function existingDocumentIds(db: Executor, companyId: string, documentIds: readonly string[]): Promise<string[]> {
  if (documentIds.length === 0) return [];
  const found = new Set((await db.select({ id: documents.id }).from(documents).where(and(eq(documents.companyId, companyId), inArray(documents.id, [...documentIds])))).map((row) => row.id));
  return documentIds.filter((id) => found.has(id));
}

/**
 * Makes `documentIds` the attached documents of the task, in that order. A document that stays keeps who attached it.
 * The server checks each new id with `requireAttachable`. `by` is null when a routine attaches.
 */
export async function attachDocumentsWithin(tx: Executor, companyId: string, taskId: string, documentIds: readonly string[], by: Actor | null): Promise<void> {
  const wanted = [...new Set(documentIds)];
  const held = new Set((await tx.select({ documentId: taskAttachedDocuments.documentId }).from(taskAttachedDocuments).where(eq(taskAttachedDocuments.taskId, taskId))).map((row) => row.documentId));
  await requireAttachable(
    tx,
    companyId,
    wanted.filter((id) => !held.has(id)),
    by,
  );
  await tx.delete(taskAttachedDocuments).where(wanted.length > 0 ? and(eq(taskAttachedDocuments.taskId, taskId), notInArray(taskAttachedDocuments.documentId, wanted)) : eq(taskAttachedDocuments.taskId, taskId));
  for (const [position, documentId] of wanted.entries()) {
    await tx
      .insert(taskAttachedDocuments)
      .values({ taskId, documentId, position, addedByKind: by?.kind ?? null, addedById: by?.id ?? null })
      .onConflictDoUpdate({ target: [taskAttachedDocuments.taskId, taskAttachedDocuments.documentId], set: { position } });
  }
}

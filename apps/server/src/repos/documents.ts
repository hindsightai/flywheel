import { ConflictError } from "../errors";
import { directionAccountsForWrite } from "./direction-accounts";
import { refreshWorkMemoryWithin } from "../services/work-product-memory";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsightai/shared";
import { supersedeReviewsForRevision } from "./request-reviews";
import { and, asc, count, desc, eq, getTableColumns, max, sql } from "drizzle-orm";
import { ConflictError } from "../errors";
import { documentRevisions, documents, taskResults, workProductRevisionSources, workProducts, type Executor } from "@hindsightai/db";
import type { Document, DocumentListItem, DocumentOwnerKind, DocumentRevision, DocumentRevisionSummary, SourceTrust } from "@hindsightai/shared";
import { toActor } from "../db/actors";

export type DocumentRow = typeof documents.$inferSelect;
export type NewDocumentRow = typeof documents.$inferInsert;
export type RevisionRow = typeof documentRevisions.$inferSelect;
export type NewRevisionRow = typeof documentRevisions.$inferInsert;

export function toDocument(row: DocumentRow): Document {
  return {
    id: row.id,
    companyId: row.companyId,
    ownerKind: row.ownerKind,
    ownerId: row.ownerId,
    key: row.key,
    title: row.title,
    format: row.format,
    currentRevisionId: row.currentRevisionId,
    sourceTrust: row.sourceTrust ?? null,
    purpose: row.purpose ?? null,
    maxChars: row.maxChars ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toRevision(row: RevisionRow): DocumentRevision {
  return {
    id: row.id,
    companyId: row.companyId,
    documentId: row.documentId,
    revisionNumber: row.revisionNumber,
    body: row.body,
    author: toActor(row.authorKind, row.authorId),
    summary: row.summary,
    taskId: row.taskId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toRevisionSummary(row: RevisionRow): DocumentRevisionSummary {
  return {
    id: row.id,
    documentId: row.documentId,
    revisionNumber: row.revisionNumber,
    author: toActor(row.authorKind, row.authorId),
    summary: row.summary,
    taskId: row.taskId,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The one document of an owner with this key, or null. */
export async function findDocumentByOwnerKey(db: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string, key: string): Promise<DocumentRow | null> {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, ownerKind), eq(documents.ownerId, ownerId), eq(documents.key, key)))
    .limit(1);
  return row ?? null;
}

export async function listDocumentsByOwner(db: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<DocumentRow[]> {
  return db
    .select()
    .from(documents)
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, ownerKind), eq(documents.ownerId, ownerId)))
    .orderBy(asc(documents.title), asc(documents.key));
}

/**
 * Each document of an owner that has a current revision, with the size, the day and the note of that revision.
 * The query does not read the body.
 */
export async function listDocumentLinesByOwner(db: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string) {
  return db
    .select({
      ...getTableColumns(documents),
      revisionId: documentRevisions.id,
      chars: sql<number>`char_length(${documentRevisions.body})`.mapWith(Number),
      changedAt: documentRevisions.createdAt,
      note: documentRevisions.summary,
    })
    .from(documents)
    .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, ownerKind), eq(documents.ownerId, ownerId)))
    .orderBy(asc(documents.title), asc(documents.key));
}

export function toDocumentListItem(row: Awaited<ReturnType<typeof listDocumentLinesByOwner>>[number]): DocumentListItem {
  return { ...toDocument(row), chars: row.chars, changedOn: row.changedAt.toISOString().slice(0, 10), note: row.note };
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findDocument(db: Executor, companyId: string, id: string): Promise<DocumentRow | null> {
  const [row] = await db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.id, id))).limit(1);
  return row ?? null;
}

/** `SELECT ... FOR UPDATE` on the document row: revision numbers are allocated under it (spec §5). */
export async function lockDocument(tx: Executor, companyId: string, id: string): Promise<DocumentRow | null> {
  const [row] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.companyId, companyId), eq(documents.id, id)))
    .for("update");
  return row ?? null;
}

export async function insertDocument(db: Executor, row: NewDocumentRow): Promise<DocumentRow> {
  const [inserted] = await db.insert(documents).values(row).returning();
  if (!inserted) throw new Error("insert into documents returned no row");
  return inserted;
}

/** Moves the current pointer; called in the same transaction as the revision insert (spec §5). */
export async function setCurrentRevision(tx: Executor, id: string, revisionId: string): Promise<DocumentRow | null> {
  const [row] = await tx.update(documents).set({ currentRevisionId: revisionId, updatedAt: sql`now()` }).where(eq(documents.id, id)).returning();
  if (row?.ownerKind === "work_product") await refreshWorkMemoryWithin(tx, row.ownerId);
  if (row?.ownerKind === "work_product" && row.key === WORK_PRODUCT_DELIVERABLE_KEY) {
    await supersedeReviewsForRevision(tx, row.companyId, row.ownerId, revisionId);
  }
  return row ?? null;
}

export async function updateDocumentTitle(db: Executor, companyId: string, id: string, title: string): Promise<DocumentRow | null> {
  const [row] = await db
    .update(documents)
    .set({ title, updatedAt: sql`now()` })
    .where(and(eq(documents.companyId, companyId), eq(documents.id, id)))
    .returning();
  return row ?? null;
}

// Let PostgreSQL enforce the pin atomically. Older databases have no such FK.
// PostgreSQL truncates the generated constraint name to 63 bytes.
function deletionFailure(error: unknown): never {
  const cause = error instanceof Error ? error.cause : undefined;
  if (cause instanceof Error && "code" in cause && cause.code === "23503"
    && "constraint_name" in cause && cause.constraint_name === "work_products_first_delivered_revision_id_document_revisions_id") {
    throw new ConflictError("This document preserves the first delivered version of a work product.");
  }
  throw error;
}

/** Revisions go with the document through the FK cascade. */
export async function deleteDocument(db: Executor, companyId: string, id: string): Promise<boolean> {
  const [pin] = await db.select({ id: documentRevisions.id }).from(documentRevisions)
    .where(and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.documentId, id),
      sql`(exists (select 1 from ${workProductRevisionSources} e where e.source_revision_id=${documentRevisions.id})
        or exists (select 1 from ${taskResults} b where b.referenced_revision_id=${documentRevisions.id})
        or exists (select 1 from ${workProducts} w where w.approved_revision_id=${documentRevisions.id}))`)).limit(1);
  if (pin) throw new ConflictError("A revision supporting a result cannot be deleted.");
  const rows = await db
    .delete(documents)
    .where(and(eq(documents.companyId, companyId), eq(documents.id, id)))
    .returning({ id: documents.id, ownerKind: documents.ownerKind, ownerId: documents.ownerId }).catch(deletionFailure);
  if (rows[0]?.ownerKind === "work_product") await refreshWorkMemoryWithin(db, rows[0].ownerId);
  return rows.length > 0;
}

/** Removes every document an entity owns. The delete of the owner calls it. */
export async function deleteDocumentsByOwner(tx: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string): Promise<void> {
  await tx.delete(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, ownerKind), eq(documents.ownerId, ownerId))).catch(deletionFailure);
  if (ownerKind === "work_product") await refreshWorkMemoryWithin(tx, ownerId);
}

/**
 * A new revision. A revision that names no file copies the file of the revision before it, so the pointer carries
 * forward row to row. Only a hand-over with `deliverable: true` gives a revision a new file (MYORGA-818).
 */
export async function insertRevision(db: Executor, row: NewRevisionRow): Promise<RevisionRow> {
  if (row.mediaArtifactId === undefined && row.revisionNumber > 1) {
    const [before] = await db
      .select({ mediaArtifactId: documentRevisions.mediaArtifactId })
      .from(documentRevisions)
      .where(and(eq(documentRevisions.documentId, row.documentId), eq(documentRevisions.revisionNumber, row.revisionNumber - 1)))
      .limit(1);
    row = { ...row, mediaArtifactId: before?.mediaArtifactId ?? null };
  }
  const directionAccounts = await directionAccountsForWrite(db, row);
  const [inserted] = await db.insert(documentRevisions).values({ ...row, directionAccounts }).returning();
  if (!inserted) throw new Error("insert into document_revisions returned no row");
  return inserted;
}

export async function findRevisionById(db: Executor, companyId: string, id: string): Promise<RevisionRow | null> {
  const [row] = await db
    .select()
    .from(documentRevisions)
    .where(and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findRevisionByNumber(db: Executor, companyId: string, documentId: string, revisionNumber: number): Promise<RevisionRow | null> {
  const [row] = await db
    .select()
    .from(documentRevisions)
    .where(and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.documentId, documentId), eq(documentRevisions.revisionNumber, revisionNumber)))
    .limit(1);
  return row ?? null;
}

export async function listRevisions(db: Executor, companyId: string, documentId: string): Promise<RevisionRow[]> {
  return db
    .select()
    .from(documentRevisions)
    .where(and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.documentId, documentId)))
    .orderBy(desc(documentRevisions.revisionNumber));
}

/** Revisions a run wrote on any document of the owner (document_revisions.run_id): the executor's effects count. */
export async function countRevisionsForRun(db: Executor, companyId: string, ownerKind: DocumentOwnerKind, ownerId: string, runId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(documentRevisions)
    .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, ownerKind), eq(documents.ownerId, ownerId), eq(documentRevisions.runId, runId)));
  return row?.n ?? 0;
}

/** Call under `lockDocument`; 0 for a document with no revisions yet. */
export async function maxRevisionNumber(tx: Executor, documentId: string): Promise<number> {
  const [row] = await tx.select({ n: max(documentRevisions.revisionNumber) }).from(documentRevisions).where(eq(documentRevisions.documentId, documentId));
  return row?.n ?? 0;
}

/** P3 trust: the quarantine stamp lives on the document, not the revision, so one decision covers the current body. */
export async function setDocumentSourceTrust(db: Executor, companyId: string, id: string, sourceTrust: SourceTrust | null): Promise<void> {
  const [row] = await db
    .update(documents)
    .set({ sourceTrust, updatedAt: new Date() })
    .where(and(eq(documents.companyId, companyId), eq(documents.id, id))).returning();
  if (row?.ownerKind === "work_product") await refreshWorkMemoryWithin(db, row.ownerId);
}

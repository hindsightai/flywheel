import { and, desc, eq } from "drizzle-orm";
import { documentAnnotations, type Executor } from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY, type ApprovalSubject } from "@hindsight-os/shared";
import { findDocument, findDocumentByOwnerKey, findRevisionById, findRevisionByNumber, type RevisionRow } from "../repos/documents";
import { findTask } from "../repos/tasks";
import { findWorkProduct } from "../repos/work-products";

/** How much of a version a verdict quotes when the person marked no passage. */
export const EXCERPT_CHARS = 600;

/** Plan Part B, Task B1: the version a verdict is about, and the part of it the note is about. */
export interface VerdictSubject {
  workProductTitle: string;
  revisionNumber: number;
  excerpt: string;
}

/**
 * The version and the excerpt of a decided request, or null when the request is about no document.
 *
 * It runs after the commit, so it reads the database with no transaction. A `plan` subject names its version.
 * A task with a work product reads the deliverable's current version. A `document` subject reads its document's
 * current version. The excerpt is the newest passage the deciding person marked on that version. With no mark,
 * it is the start of the version.
 */
export async function verdictSubject(db: Executor, companyId: string, row: { taskId: string; payload: unknown }, personId: string): Promise<VerdictSubject | null> {
  const subject = (row.payload as { subject?: ApprovalSubject } | null)?.subject;
  if (subject?.kind === "plan") {
    const revision = await findRevisionByNumber(db, companyId, subject.documentId, subject.revisionNumber);
    if (revision) return { workProductTitle: subject.title, revisionNumber: revision.revisionNumber, excerpt: await excerptOf(db, companyId, revision, personId) };
  }
  const task = await findTask(db, companyId, row.taskId);
  const workProduct = task?.workProductId ? await findWorkProduct(db, companyId, task.workProductId) : null;
  if (workProduct) {
    const doc = await findDocumentByOwnerKey(db, companyId, "work_product", workProduct.id, WORK_PRODUCT_DELIVERABLE_KEY);
    const revision = doc?.currentRevisionId ? await findRevisionById(db, companyId, doc.currentRevisionId) : null;
    if (revision) return { workProductTitle: workProduct.title, revisionNumber: revision.revisionNumber, excerpt: await excerptOf(db, companyId, revision, personId) };
  }
  if (subject?.kind === "document" && subject.documentId) {
    const doc = await findDocument(db, companyId, subject.documentId);
    const revision = doc?.currentRevisionId ? await findRevisionById(db, companyId, doc.currentRevisionId) : null;
    if (revision) return { workProductTitle: subject.title, revisionNumber: revision.revisionNumber, excerpt: await excerptOf(db, companyId, revision, personId) };
  }
  return null;
}

async function excerptOf(db: Executor, companyId: string, revision: RevisionRow, personId: string): Promise<string> {
  const [mark] = await db
    .select({ quote: documentAnnotations.quote })
    .from(documentAnnotations)
    .where(and(eq(documentAnnotations.companyId, companyId), eq(documentAnnotations.revisionId, revision.id), eq(documentAnnotations.createdByKind, "user"), eq(documentAnnotations.createdById, personId)))
    .orderBy(desc(documentAnnotations.createdAt))
    .limit(1);
  return mark?.quote ?? revision.body.slice(0, EXCERPT_CHARS);
}

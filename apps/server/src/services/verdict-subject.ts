import { and, desc, eq, isNull } from "drizzle-orm";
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
 * The subject of the payload chooses the document. A `plan` subject names its version. A `document` subject
 * with a document reads that document. A held send-out reads the deliverable of the task's work product. A request
 * with no subject counts as a request about that deliverable. A held preview gives null, because the person
 * approved a page and the deliverable body is other text. Any other subject gives null. The excerpt is the newest open passage the deciding
 * person marked on that version. With no mark, it is the start of the version.
 */
export async function verdictSubject(db: Executor, companyId: string, row: { taskId: string; payload: unknown }, personId: string): Promise<VerdictSubject | null> {
  const payload = row.payload as { subject?: ApprovalSubject; effect?: { kind: string } | null; previewWorkProductId?: string } | null;
  if (payload?.previewWorkProductId) return null;
  const subject = payload?.subject;
  if (subject?.kind === "plan") {
    const revision = await findRevisionByNumber(db, companyId, subject.documentId, subject.revisionNumber);
    return revision ? { workProductTitle: subject.title, revisionNumber: revision.revisionNumber, excerpt: await excerptOf(db, companyId, revision, personId) } : null;
  }
  if (payload?.effect?.kind === "send_out" || !subject || subject.kind === "unrenderable") {
    const task = await findTask(db, companyId, row.taskId);
    const workProduct = task?.workProductId ? await findWorkProduct(db, companyId, task.workProductId) : null;
    if (!workProduct) return null;
    const doc = await findDocumentByOwnerKey(db, companyId, "work_product", workProduct.id, WORK_PRODUCT_DELIVERABLE_KEY);
    return doc ? currentOf(db, companyId, doc.currentRevisionId, workProduct.title, personId) : null;
  }
  if (subject.kind === "document" && subject.documentId) {
    const doc = await findDocument(db, companyId, subject.documentId);
    return doc ? currentOf(db, companyId, doc.currentRevisionId, subject.title, personId) : null;
  }
  return null;
}

/** The lookup runs after the commit and reads the current version, so a version written in between can show. */
async function currentOf(db: Executor, companyId: string, revisionId: string | null, title: string, personId: string): Promise<VerdictSubject | null> {
  const revision = revisionId ? await findRevisionById(db, companyId, revisionId) : null;
  return revision ? { workProductTitle: title, revisionNumber: revision.revisionNumber, excerpt: await excerptOf(db, companyId, revision, personId) } : null;
}

async function excerptOf(db: Executor, companyId: string, revision: RevisionRow, personId: string): Promise<string> {
  const [mark] = await db
    .select({ quote: documentAnnotations.quote })
    .from(documentAnnotations)
    .where(and(eq(documentAnnotations.companyId, companyId), eq(documentAnnotations.revisionId, revision.id), eq(documentAnnotations.createdByKind, "user"), eq(documentAnnotations.createdById, personId), isNull(documentAnnotations.resolvedAt)))
    .orderBy(desc(documentAnnotations.createdAt))
    .limit(1);
  return mark?.quote ?? revision.body.slice(0, EXCERPT_CHARS);
}

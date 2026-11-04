import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { Actor } from "./actors";
import { SourceTrust } from "./trust";

/**
 * W10 added `routine` and W11 `pipeline`: each owns documents like anything else, rather than needing a table
 * of its own. Task 3.19 removed `case` with the cases. Spec 2026-11-03 added `work_product`: each work product owns
 * one document, its deliverable.
 */
export const DocumentOwnerKind = z.enum(["company", "agent", "task", "routine", "pipeline", "work_product"]);
export type DocumentOwnerKind = z.infer<typeof DocumentOwnerKind>;

export const DocumentFormat = z.enum(["markdown"]);
export type DocumentFormat = z.infer<typeof DocumentFormat>;

/** Slug-like, unique per owner, immutable; the last segment of the Hindsight document id in §7a. */
export const DocumentKey = Slug;
export type DocumentKey = z.infer<typeof DocumentKey>;

const DocumentTitle = z.string().trim().min(1).max(200);
const DocumentBody = z.string().max(500000);
const RevisionSummary = z.string().trim().min(1).max(500);

const documentShape = {
  id: Id,
  companyId: Id,
  ownerKind: DocumentOwnerKind,
  ownerId: Id,
  key: DocumentKey,
  title: DocumentTitle,
  format: DocumentFormat,
  /** Null only inside the transaction that inserts revision 1 (spec §5); the API never returns null. */
  currentRevisionId: Id.nullable(),
  /** P3: set when a low-trust agent wrote it — quarantined until the operator publishes it. Null for everything else. */
  sourceTrust: SourceTrust.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

export const Document = z.object(documentShape).meta({ id: "Document" });
export type Document = z.infer<typeof Document>;

export const DocumentRevision = z
  .object({
    id: Id,
    companyId: Id,
    documentId: Id,
    revisionNumber: z.number().int().min(1),
    body: DocumentBody,
    author: Actor.nullable(),
    summary: z.string().nullable(),
    /** The task the revision was written for. Null or absent when no task is known. */
    taskId: Id.nullable().optional(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "DocumentRevision" });
export type DocumentRevision = z.infer<typeof DocumentRevision>;

/** The revision list omits bodies; `GET .../revisions/{n}` returns one in full. */
export const DocumentRevisionSummary = z
  .object({ id: Id, documentId: Id, revisionNumber: z.number().int().min(1), author: Actor.nullable(), summary: z.string().nullable(), taskId: Id.nullable().optional(), createdAt: z.iso.datetime() })
  .meta({ id: "DocumentRevisionSummary" });
export type DocumentRevisionSummary = z.infer<typeof DocumentRevisionSummary>;

/** Spec §6 document `get`: the current body and the author of the current revision. */
export const DocumentDetail = z.object({ ...documentShape, currentRevision: DocumentRevision }).meta({ id: "DocumentDetail" });
export type DocumentDetail = z.infer<typeof DocumentDetail>;

/** Creates the document and revision 1 in one transaction. The author is the resolved current user. */
export const DocumentCreate = z
  .object({
    ownerKind: DocumentOwnerKind,
    ownerId: Id,
    /** Derived from the title with `slugify` when omitted. */
    key: DocumentKey.optional(),
    title: DocumentTitle,
    body: DocumentBody.default(""),
    summary: RevisionSummary.optional(),
  })
  .meta({ id: "DocumentCreate" });
export type DocumentCreate = z.infer<typeof DocumentCreate>;
export type DocumentCreateInput = z.input<typeof DocumentCreate>;

/** `PUT .../documents/{id}`: a new revision; nothing is edited in place. */
export const DocumentRevise = z.object({ body: DocumentBody, summary: RevisionSummary.optional() }).meta({ id: "DocumentRevise" });
export type DocumentRevise = z.infer<typeof DocumentRevise>;

/** `PATCH .../documents/{id}`: title only, no revision (spec §5). */
export const DocumentPatch = z.object({ title: DocumentTitle }).strict().meta({ id: "DocumentPatch" });
export type DocumentPatch = z.infer<typeof DocumentPatch>;

export const DocumentList = z.object({ items: z.array(Document) }).meta({ id: "DocumentList" });
export type DocumentList = z.infer<typeof DocumentList>;

export const DocumentRevisionList = z.object({ items: z.array(DocumentRevisionSummary) }).meta({ id: "DocumentRevisionList" });
export type DocumentRevisionList = z.infer<typeof DocumentRevisionList>;

/** `GET .../documents?ownerKind=&ownerId=`; both are required. No `.meta`: it is a query object. */
export const DocumentOwnerQuery = z.object({ ownerKind: DocumentOwnerKind, ownerId: Id });
export type DocumentOwnerQuery = z.infer<typeof DocumentOwnerQuery>;

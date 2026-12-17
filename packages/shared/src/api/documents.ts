import { z } from "zod";
import { CalendarDate } from "../domain/dates";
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
/** The most characters of the body of a document. */
export const DOCUMENT_MAX_CHARS = 500000;
const DocumentBody = z.string().max(DOCUMENT_MAX_CHARS);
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
  /** What belongs in it, from the entry that made it. Null: it says nothing. */
  purpose: z.string().nullable(),
  /** The most characters its body may hold. Null: no cap but the general one. */
  maxChars: z.number().int().nullable(),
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
export const DocumentRevise = z.object({ baseRevisionId: Id.optional(), body: DocumentBody, summary: RevisionSummary.optional() }).meta({ id: "DocumentRevise" });
export type DocumentRevise = z.infer<typeof DocumentRevise>;

/** `PATCH .../documents/{id}`: title only, no revision (spec §5). */
export const DocumentPatch = z.object({ title: DocumentTitle }).strict().meta({ id: "DocumentPatch" });
export type DocumentPatch = z.infer<typeof DocumentPatch>;

/** A document as a list gives it: with the size, the day and the note of its current revision, and with no body. */
export const DocumentListItem = z
  .object({
    ...documentShape,
    /** The characters of the current revision. */
    chars: z.number().int().min(0),
    /** The day of the current revision. */
    changedOn: CalendarDate,
    /** The note of the current revision. Null when it has none, or when the reader may not read it. */
    note: z.string().nullable(),
  })
  .meta({ id: "DocumentListItem" });
export type DocumentListItem = z.infer<typeof DocumentListItem>;

export const DocumentList = z.object({ items: z.array(DocumentListItem) }).meta({ id: "DocumentList" });
export type DocumentList = z.infer<typeof DocumentList>;

/** 1 heading of a document, as the outline lists it. */
export const DocumentHeading = z
  .object({
    heading: z.string(),
    /** 1 for `#`, to 6 for `######`. */
    level: z.number().int().min(1).max(6),
    /** The characters of its section: what a read of the section returns. */
    chars: z.number().int().min(0),
  })
  .meta({ id: "DocumentHeading" });
export type DocumentHeading = z.infer<typeof DocumentHeading>;

/** `GET .../documents/{id}/outline`: the headings of the current revision, and no body. */
export const DocumentOutline = z.object({ id: Id, key: DocumentKey, title: DocumentTitle, chars: z.number().int().min(0), outline: z.array(DocumentHeading) }).meta({ id: "DocumentOutline" });
export type DocumentOutline = z.infer<typeof DocumentOutline>;

/** The text under 1 heading: from the heading line to the next heading of the same or a higher level. */
export const DocumentSection = z.object({ heading: z.string(), level: z.number().int().min(1).max(6), body: z.string() }).meta({ id: "DocumentSection" });
export type DocumentSection = z.infer<typeof DocumentSection>;

/** `GET .../documents/{id}/sections?heading=`: each section whose heading has that text, in the order of the document. */
export const DocumentSections = z.object({ id: Id, key: DocumentKey, title: DocumentTitle, sections: z.array(DocumentSection) }).meta({ id: "DocumentSections" });
export type DocumentSections = z.infer<typeof DocumentSections>;

/** What a change of 1 part of a document answers: the new revision with its size, and no body. */
export const DocumentEdited = z
  .object({ id: Id, key: DocumentKey, title: DocumentTitle, revisionNumber: z.number().int().min(1), chars: z.number().int().min(0), changedOn: CalendarDate, note: z.string() })
  .meta({ id: "DocumentEdited" });
export type DocumentEdited = z.infer<typeof DocumentEdited>;

/** The query of a section read. No `.meta`: it is a query object. */
export const DocumentSectionQuery = z.object({ heading: z.string().trim().min(1).max(500) });

export const DocumentRevisionList = z.object({ items: z.array(DocumentRevisionSummary) }).meta({ id: "DocumentRevisionList" });
export type DocumentRevisionList = z.infer<typeof DocumentRevisionList>;

/** `GET .../documents?ownerKind=&ownerId=`; both are required. No `.meta`: it is a query object. */
export const DocumentOwnerQuery = z.object({ ownerKind: DocumentOwnerKind, ownerId: Id });
export type DocumentOwnerQuery = z.infer<typeof DocumentOwnerQuery>;

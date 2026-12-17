import { z } from "zod";
import { Asset } from "./attachments";
import { Id } from "../domain/slug";

export const ARTIFACT_KINDS = ["image", "video", "document", "text", "file"] as const;
export const ArtifactKind = z.enum(ARTIFACT_KINDS);
export type ArtifactKind = z.infer<typeof ArtifactKind>;

/**
 * One thing an agent produced.
 *
 * Three sources, exactly one set: an uploaded `asset` for images, videos and files; a `documentId` for a
 * written report, which has its own revisions; and `body` for text short enough that pointing somewhere else
 * would be indirection for its own sake.
 *
 * `producedByRunId` is why the gallery is worth having: an artifact is evidence a run did something, and
 * being able to look at the output and reach the run that made it is the whole point.
 */
export const Artifact = z
  .object({
    id: Id,
    kind: ArtifactKind,
    title: z.string(),
    asset: Asset.nullable(),
    documentId: Id.nullable(),
    body: z.string().nullable(),
    /**
     * The opening of the document this artifact points at, for the card to show. Null for everything else.
     *
     * Every artifact a company makes here is a document, and a document artifact carries only a title and an
     * id, so the gallery drew the same grey glyph on every card. A text artifact already shows its own first
     * lines; a document had nothing to show and the Boss could not tell one card from another.
     */
    preview: z.string().nullable(),
    taskId: Id.nullable(),
    taskIdentifier: z.string().nullable(),
    taskTitle: z.string().nullable(),
    /** The work product the artifact belongs to. Null for an artifact of a one-off task. The default reads an older answer. */
    workProductId: Id.nullable().default(null),
    producedByRunId: Id.nullable(),
    producedByAgentId: Id.nullable(),
    producedByAgentName: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Artifact" });
export type Artifact = z.infer<typeof Artifact>;

/**
 * The gallery, grouped by the task that produced the work.
 *
 * Grouped on the server rather than in the page, because the group header carries a count and a newest-at
 * that the page would otherwise have to recompute from a flat list — and get subtly wrong once paging
 * arrives.
 */
export const ArtifactGroup = z
  .object({
    taskId: Id.nullable(),
    taskIdentifier: z.string().nullable(),
    taskTitle: z.string().nullable(),
    count: z.number().int().positive(),
    newestAt: z.iso.datetime(),
    items: z.array(Artifact),
  })
  .meta({ id: "ArtifactGroup" });
export type ArtifactGroup = z.infer<typeof ArtifactGroup>;

export const ArtifactGallery = z
  .object({ items: z.array(Artifact), groups: z.array(ArtifactGroup), total: z.number().int().nonnegative() })
  .meta({ id: "ArtifactGallery" });
export type ArtifactGallery = z.infer<typeof ArtifactGallery>;

export const ArtifactCreate = z
  .object({
    kind: ArtifactKind,
    title: z.string().min(1).max(200),
    assetId: Id.nullable().default(null),
    documentId: Id.nullable().default(null),
    body: z.string().max(50000).nullable().default(null),
    taskId: Id.nullable().default(null),
  })
  .meta({ id: "ArtifactCreate" });
export type ArtifactCreate = z.infer<typeof ArtifactCreate>;

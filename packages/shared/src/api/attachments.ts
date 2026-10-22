import { z } from "zod";
import { Actor } from "./actors";
import { Id, Slug } from "../domain/slug";

export const LABEL_COLORS = ["neutral", "info", "success", "warning", "danger", "primary"] as const;
export const LabelColor = z.enum(LABEL_COLORS);
export type LabelColor = z.infer<typeof LabelColor>;

/**
 * A colour from the design system's own names, not a hex value.
 *
 * A free-text colour is how a product ends up with forty near-identical greens, none of which survive a
 * theme change — and this product has a dark theme that a stored `#16a34a` would ignore.
 */
export const Label = z.object({ id: Id, name: z.string().min(1).max(60), color: LabelColor }).meta({ id: "Label" });
export type Label = z.infer<typeof Label>;

export const LabelList = z.object({ items: z.array(Label) }).meta({ id: "LabelList" });
export type LabelList = z.infer<typeof LabelList>;

export const LabelCreate = z.object({ name: z.string().min(1).max(60), color: LabelColor.default("neutral") }).meta({ id: "LabelCreate" });
export type LabelCreate = z.infer<typeof LabelCreate>;

export const SetTaskLabels = z.object({ labelIds: z.array(Id).max(20) }).meta({ id: "SetTaskLabels" });
export type SetTaskLabels = z.infer<typeof SetTaskLabels>;

/**
 * An uploaded file, as the product talks about one.
 *
 * `filename` is what the uploader called it and is rendered as a label. It never reaches the filesystem:
 * a request names an asset id and the server resolves where the bytes are, so a filename of `../../etc`
 * is a strange-looking label and nothing more.
 */
export const Asset = z
  .object({
    id: Id,
    filename: z.string().nullable(),
    contentType: z.string(),
    byteSize: z.number().int().nonnegative(),
    createdBy: Actor.nullable(),
    createdAt: z.iso.datetime(),
    /** Where to fetch it: always `/api/v1/assets/<id>/content`, never a provider path. */
    url: z.string(),
  })
  .meta({ id: "Asset" });
export type Asset = z.infer<typeof Asset>;

export const TaskAttachment = z.object({ id: Id, taskId: Id, commentId: Id.nullable(), asset: Asset }).meta({ id: "TaskAttachment" });
export type TaskAttachment = z.infer<typeof TaskAttachment>;

export const TaskAttachmentList = z.object({ items: z.array(TaskAttachment) }).meta({ id: "TaskAttachmentList" });
export type TaskAttachmentList = z.infer<typeof TaskAttachmentList>;

export const FOLDER_KINDS = ["tasks", "documents", "artifacts", "routines", "cases", "skills"] as const;
export const FolderKind = z.enum(FOLDER_KINDS);
export type FolderKind = z.infer<typeof FolderKind>;

export const Folder = z
  .object({
    id: Id,
    kind: FolderKind,
    parentId: Id.nullable(),
    name: z.string(),
    slug: Slug,
    /** Set on the folders the product makes. A folder with one cannot be renamed away or deleted. */
    systemKey: z.string().nullable(),
    position: z.number().int(),
    ownerUserId: Id.nullable(),
    itemCount: z.number().int().nonnegative(),
  })
  .meta({ id: "Folder" });
export type Folder = z.infer<typeof Folder>;

export const FolderList = z.object({ items: z.array(Folder) }).meta({ id: "FolderList" });
export type FolderList = z.infer<typeof FolderList>;

export const FolderCreate = z
  .object({ kind: FolderKind, name: z.string().min(1).max(80), parentId: Id.nullable().default(null) })
  .meta({ id: "FolderCreate" });
export type FolderCreate = z.infer<typeof FolderCreate>;

export const FolderPatch = z
  .object({ name: z.string().min(1).max(80).optional(), parentId: Id.nullable().optional(), position: z.number().int().min(0).optional() })
  .meta({ id: "FolderPatch" });
export type FolderPatch = z.infer<typeof FolderPatch>;

export const MoveFolderItems = z
  .object({ itemIds: z.array(Id).min(1).max(200), toFolderId: Id.nullable() })
  .meta({ id: "MoveFolderItems" });
export type MoveFolderItems = z.infer<typeof MoveFolderItems>;

import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { assets, folderItems, folders, labels, newId, taskAttachments, taskLabels, tasks, type Database } from "@hindsight-os/db";
import { slugify, type Actor, type Asset, type Folder, type FolderCreate, type FolderKind, type FolderPatch, type Label, type LabelCreate, type TaskAttachment } from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";

/**
 * What a browser is allowed to be handed back.
 *
 * An allowlist, not a denylist. The attack this stops is an uploaded `.html` or `.svg` served from the
 * product's own origin: it would run script with the session cookie attached. SVG is the one that catches
 * people out — it is an image to a user and a script host to a browser — so it is not here.
 */
const ALLOWED_CONTENT_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "application/pdf",
  "text/plain",
  "text/csv",
  "text/markdown",
  "application/json",
  "application/zip",
]);

/** 25 MB. Large enough for a screenshot or a report, small enough that one upload cannot fill a disk. */
export const MAX_ASSET_BYTES = 25 * 1024 * 1024;

/**
 * What a company hands over is not what a person drops on a task, so it has its own ceiling and its own list.
 *
 * One company's single deliverable was a 31 MB print-ready PDF, which the 25 MB attachment ceiling refuses, and
 * the kind of thing these companies are asked for next is a video, which the attachment list does not carry.
 * The two limits answer different questions and are kept apart on purpose: raising the attachment ceiling to fit
 * a deliverable would let any upload fill a disk.
 *
 * The allowlist rule is unchanged and is the reason this is a list and not a flag: no `.html`, no `.svg`,
 * nothing a browser will run with the session cookie attached.
 */
export const MAX_DELIVERABLE_BYTES = 250 * 1024 * 1024;
export const DELIVERABLE_CONTENT_TYPES = new Set([...ALLOWED_CONTENT_TYPES, "video/mp4", "video/webm", "video/quicktime", "audio/mpeg", "audio/mp4", "audio/wav"]);

/** The deliverable kinds a file maps onto, by extension. Anything else is a `file`, which the gallery draws as its mark. */
export const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav",
  txt: "text/plain", csv: "text/csv", md: "text/markdown", json: "application/json", zip: "application/zip",
};

export interface AttachmentServiceDeps {
  db: Database;
  /** Where the bytes go. Under the instance directory, never inside the repository. */
  dataDir: string;
  now?: () => Date;
}

export function createAttachmentService(deps: AttachmentServiceDeps) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  const toLabel = (row: typeof labels.$inferSelect): Label => ({ id: row.id, name: row.name, color: row.color as Label["color"] });

  const toAsset = (row: typeof assets.$inferSelect): Asset => ({
    id: row.id,
    filename: row.originalFilename,
    contentType: row.contentType,
    byteSize: row.byteSize,
    createdBy: row.createdByKind && row.createdById ? ({ kind: row.createdByKind, id: row.createdById } as Actor) : null,
    createdAt: row.createdAt.toISOString(),
    // Always this shape. Nothing anywhere returns a provider path, so nothing can be made to serve one.
    url: `/api/v1/assets/${row.id}/content`,
  });

  return {
    async listLabels(companyId: string): Promise<Label[]> {
      await requireCompany(companyId);
      return (await db.select().from(labels).where(eq(labels.companyId, companyId)).orderBy(asc(labels.name))).map(toLabel);
    },

    async createLabel(companyId: string, input: LabelCreate): Promise<Label> {
      await requireCompany(companyId);
      try {
        const [row] = await db.insert(labels).values({ id: newId(), companyId, name: input.name.trim(), color: input.color }).returning();
        if (!row) throw new Error("the label vanished after insert");
        return toLabel(row);
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError("A label with that name already exists", { field: "name" });
        throw err;
      }
    },

    async deleteLabel(companyId: string, labelId: string): Promise<void> {
      const deleted = await db.delete(labels).where(and(eq(labels.companyId, companyId), eq(labels.id, labelId))).returning({ id: labels.id });
      if (deleted.length === 0) throw new NotFoundError("Label not found", { labelId });
    },

    /**
     * Replaces the whole set rather than adding one, because that is what the control does: a label picker
     * is a multi-select, and an add-one endpoint makes the page compute a diff it should not have to.
     */
    async setTaskLabels(companyId: string, taskId: string, labelIds: string[]): Promise<Label[]> {
      const [task] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId))).limit(1);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      const wanted = [...new Set(labelIds)];
      if (wanted.length > 0) {
        const found = await db.select({ id: labels.id }).from(labels).where(and(eq(labels.companyId, companyId), inArray(labels.id, wanted)));
        // A label from another company would otherwise attach silently and show a name nobody here chose.
        if (found.length !== wanted.length) throw new ValidationError("One of those labels is not in this company", { field: "labelIds" });
      }
      await db.transaction(async (tx) => {
        await tx.delete(taskLabels).where(eq(taskLabels.taskId, taskId));
        if (wanted.length > 0) await tx.insert(taskLabels).values(wanted.map((labelId) => ({ taskId, labelId })));
      });
      return this.taskLabels(companyId, taskId);
    },

    async taskLabels(companyId: string, taskId: string): Promise<Label[]> {
      const rows = await db
        .select({ label: labels })
        .from(taskLabels)
        .innerJoin(labels, eq(labels.id, taskLabels.labelId))
        .where(and(eq(taskLabels.taskId, taskId), eq(labels.companyId, companyId)))
        .orderBy(asc(labels.name));
      return rows.map((row) => toLabel(row.label));
    },

    /**
     * Stores bytes and returns the asset.
     *
     * The object key is random and has no relation to the filename: a client-supplied name must never
     * decide a path, and a random key also means two uploads called `report.pdf` cannot collide. The
     * content type is checked against an allowlist before anything is written, so a rejected upload costs
     * no disk at all.
     */
    async upload(companyId: string, input: { filename: string | null; contentType: string; bytes: Uint8Array; by: Actor | null; as?: "attachment" | "deliverable" }): Promise<Asset> {
      await requireCompany(companyId);
      // An attachment by default, so every existing caller keeps the ceiling and the list it had.
      const deliverable = input.as === "deliverable";
      const allowed = deliverable ? DELIVERABLE_CONTENT_TYPES : ALLOWED_CONTENT_TYPES;
      const maxBytes = deliverable ? MAX_DELIVERABLE_BYTES : MAX_ASSET_BYTES;
      if (!allowed.has(input.contentType)) throw new ValidationError("That kind of file cannot be uploaded here", { field: "contentType", contentType: input.contentType });
      if (input.bytes.byteLength > maxBytes) throw new ValidationError("That file is too large", { field: "file", maxBytes });
      const id = newId();
      const objectKey = `${companyId}/${randomBytes(16).toString("hex")}`;
      const directory = join(deps.dataDir, "assets", companyId);
      await mkdir(directory, { recursive: true });
      await writeFile(join(deps.dataDir, "assets", objectKey), input.bytes);
      const [row] = await db
        .insert(assets)
        .values({
          id,
          companyId,
          objectKey,
          contentType: input.contentType,
          byteSize: input.bytes.byteLength,
          sha256: createHash("sha256").update(input.bytes).digest("hex"),
          // Kept as a label only. It is never joined into a path, here or anywhere.
          originalFilename: input.filename,
          createdByKind: input.by?.kind ?? null,
          createdById: input.by?.id ?? null,
        })
        .returning();
      if (!row) throw new Error("the asset vanished after insert");
      return toAsset(row);
    },

    /** The bytes, by id. The key comes from the row, never from the request. */
    async content(assetId: string): Promise<{ bytes: Buffer; contentType: string; filename: string | null }> {
      const [row] = await db.select().from(assets).where(eq(assets.id, assetId)).limit(1);
      if (!row) throw new NotFoundError("File not found", { assetId });
      const bytes = await readFile(join(deps.dataDir, "assets", row.objectKey)).catch(() => {
        throw new NotFoundError("File not found", { assetId });
      });
      return { bytes, contentType: row.contentType, filename: row.originalFilename };
    },

    async attach(companyId: string, taskId: string, assetId: string, commentId: string | null): Promise<TaskAttachment> {
      const [task] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId))).limit(1);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      const [asset] = await db.select().from(assets).where(and(eq(assets.companyId, companyId), eq(assets.id, assetId))).limit(1);
      if (!asset) throw new NotFoundError("File not found", { assetId });
      const id = newId();
      try {
        await db.insert(taskAttachments).values({ id, companyId, taskId, assetId, commentId });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError("That file is already attached somewhere");
        throw err;
      }
      return { id, taskId, commentId, asset: toAsset(asset) };
    },

    async listAttachments(companyId: string, taskId: string): Promise<TaskAttachment[]> {
      const rows = await db
        .select({ attachment: taskAttachments, asset: assets })
        .from(taskAttachments)
        .innerJoin(assets, eq(assets.id, taskAttachments.assetId))
        .where(and(eq(taskAttachments.companyId, companyId), eq(taskAttachments.taskId, taskId)))
        .orderBy(asc(taskAttachments.createdAt));
      return rows.map(({ attachment, asset }) => ({ id: attachment.id, taskId: attachment.taskId, commentId: attachment.commentId, asset: toAsset(asset) }));
    },

    async detach(companyId: string, attachmentId: string): Promise<void> {
      const deleted = await db
        .delete(taskAttachments)
        .where(and(eq(taskAttachments.companyId, companyId), eq(taskAttachments.id, attachmentId)))
        .returning({ id: taskAttachments.id });
      if (deleted.length === 0) throw new NotFoundError("Attachment not found", { attachmentId });
    },

    // ---- folders ----

    async listFolders(companyId: string, kind: FolderKind): Promise<Folder[]> {
      await requireCompany(companyId);
      const rows = await db
        .select({ folder: folders, itemCount: sql<number>`(select count(*)::int from ${folderItems} where ${folderItems.folderId} = ${folders.id})` })
        .from(folders)
        .where(and(eq(folders.companyId, companyId), eq(folders.kind, kind)))
        .orderBy(asc(folders.position), asc(folders.name));
      return rows.map(({ folder, itemCount }) => ({
        id: folder.id,
        kind: folder.kind,
        parentId: folder.parentId,
        name: folder.name,
        slug: folder.slug,
        systemKey: folder.systemKey,
        position: folder.position,
        ownerUserId: folder.ownerUserId,
        itemCount,
      }));
    },

    async createFolder(companyId: string, input: FolderCreate, ownerUserId: string | null = null): Promise<Folder> {
      await requireCompany(companyId);
      const slug = slugify(input.name) || `folder-${randomBytes(3).toString("hex")}`;
      try {
        await db.insert(folders).values({ id: newId(), companyId, kind: input.kind, parentId: input.parentId, name: input.name.trim(), slug, ownerUserId });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError("A folder with that name already exists here", { field: "name" });
        throw err;
      }
      const all = await this.listFolders(companyId, input.kind);
      const created = all.find((folder) => folder.slug === slug);
      if (!created) throw new Error("the folder vanished after insert");
      return created;
    },

    async patchFolder(companyId: string, folderId: string, input: FolderPatch): Promise<Folder> {
      const [existing] = await db.select().from(folders).where(and(eq(folders.companyId, companyId), eq(folders.id, folderId))).limit(1);
      if (!existing) throw new NotFoundError("Folder not found", { folderId });
      // A folder the product made is a fixture of the product, not of somebody's filing.
      if (existing.systemKey && input.name !== undefined) throw new ConflictError("That folder cannot be renamed", { field: "name" });
      if (input.parentId === folderId) throw new ValidationError("A folder cannot be inside itself", { field: "parentId" });
      if (input.parentId) {
        // Walk up from the proposed parent: if we meet this folder, the move would make a ring that no
        // listing could render and no delete could ever empty.
        let cursor: string | null = input.parentId;
        for (let depth = 0; cursor && depth < 64; depth += 1) {
          if (cursor === folderId) throw new ValidationError("That would put the folder inside itself", { field: "parentId" });
          const [parent] = await db.select({ parentId: folders.parentId }).from(folders).where(eq(folders.id, cursor)).limit(1);
          cursor = parent?.parentId ?? null;
        }
      }
      const changes: Record<string, unknown> = { updatedAt: now() };
      if (input.name !== undefined) {
        changes.name = input.name.trim();
        changes.slug = slugify(input.name) || existing.slug;
      }
      if (input.parentId !== undefined) changes.parentId = input.parentId;
      if (input.position !== undefined) changes.position = input.position;
      await db.update(folders).set(changes).where(eq(folders.id, folderId));
      const all = await this.listFolders(companyId, existing.kind);
      const updated = all.find((folder) => folder.id === folderId);
      if (!updated) throw new Error("the folder vanished after update");
      return updated;
    },

    async deleteFolder(companyId: string, folderId: string): Promise<void> {
      const [existing] = await db.select().from(folders).where(and(eq(folders.companyId, companyId), eq(folders.id, folderId))).limit(1);
      if (!existing) throw new NotFoundError("Folder not found", { folderId });
      if (existing.systemKey) throw new ConflictError("That folder cannot be deleted");
      const [child] = await db.select({ id: folders.id }).from(folders).where(eq(folders.parentId, folderId)).limit(1);
      // Loudly, rather than taking an unknown amount of somebody's filing with it.
      if (child) throw new ConflictError("That folder still has folders in it");
      await db.delete(folders).where(eq(folders.id, folderId));
    },

    /** Moving to `null` takes the items out of every folder of that kind, which is what "unfile" means. */
    async moveItems(companyId: string, itemIds: string[], toFolderId: string | null): Promise<void> {
      await requireCompany(companyId);
      let kind: FolderKind | null = null;
      if (toFolderId) {
        const [target] = await db.select().from(folders).where(and(eq(folders.companyId, companyId), eq(folders.id, toFolderId))).limit(1);
        if (!target) throw new NotFoundError("Folder not found", { folderId: toFolderId });
        kind = target.kind;
      }
      await db.transaction(async (tx) => {
        const ours = await tx.select({ id: folders.id }).from(folders).where(and(eq(folders.companyId, companyId), ...(kind ? [eq(folders.kind, kind)] : [])));
        const ids = ours.map((row) => row.id);
        if (ids.length > 0) await tx.delete(folderItems).where(and(inArray(folderItems.folderId, ids), inArray(folderItems.itemId, itemIds)));
        if (toFolderId) await tx.insert(folderItems).values(itemIds.map((itemId) => ({ folderId: toFolderId, itemId }))).onConflictDoNothing();
      });
    },
  };
}

export type AttachmentService = ReturnType<typeof createAttachmentService>;

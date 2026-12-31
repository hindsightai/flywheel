import type { Logger } from "../log";
import { inspectDeliverable, matchesRequiredMedia } from "./artifact-inspection";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { link, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { assets, folderItems, folders, labels, newId, taskAttachments, taskLabels, tasks, type Executor, type Database } from "@hindsightai/db";
import { slugify, type Actor, type Asset, type Folder, type FolderCreate, type FolderKind, type FolderPatch, type Label, type LabelCreate, type TaskAttachment } from "@hindsightai/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, RangeNotSatisfiableError, ValidationError } from "../errors";
import { findDeliverableType } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";

/**
 * What a browser is allowed to be handed back.
 *
 * An allowlist, not a denylist. The attack this stops is an uploaded `.html` or `.svg` served from the
 * product's own origin: it would run script with the session cookie attached. SVG is the one that catches
 * people out: a source SVG attachment is stored as an opaque download and never served as image/svg+xml.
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

export { CONTENT_TYPE_BY_EXTENSION } from "./artifact-inspection";

/** `start` and `end` are both inclusive, the way a `Range` header and a `Content-Range` state them. */
export interface ByteRange {
  start: number;
  end: number;
}

/**
 * One `Range` header, read against the length of the file.
 *
 * A `<video>` element seeks by asking for a byte range. A server that answers no range makes the player pull
 * 250 MB before it shows a frame. There are three answers, and they differ on purpose:
 *
 * - `null`: no range to serve, so the whole file goes out as a 200. A header in another unit, or one naming more
 *   than one range, lands here, because RFC 7233 says a server ignores a range unit it does not understand and
 *   this product serves one part per response.
 * - a range: the bytes to serve as a 206.
 * - a throw: the unit is bytes and the numbers are nonsense or outside the file, which is a 416.
 */
export function parseByteRange(header: string | null | undefined, totalBytes: number): ByteRange | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!/^bytes=/i.test(trimmed)) return null;
  const spec = trimmed.slice("bytes=".length).trim();
  if (spec.includes(",")) return null;
  const unsatisfiable = () => new RangeNotSatisfiableError("That part of the file does not exist", totalBytes);
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) throw unsatisfiable();
  const [, rawStart = "", rawEnd = ""] = match;
  if (rawStart === "" && rawEnd === "") throw unsatisfiable();
  if (totalBytes === 0) throw unsatisfiable();
  // `bytes=-500` asks for the last 500 bytes, which is how a player reads a trailing index.
  if (rawStart === "") {
    const length = Number(rawEnd);
    if (length === 0) throw unsatisfiable();
    return { start: Math.max(0, totalBytes - length), end: totalBytes - 1 };
  }
  const start = Number(rawStart);
  // `bytes=1000-` asks for everything from there on, and an end past the last byte is clamped rather than refused.
  const end = rawEnd === "" ? totalBytes - 1 : Math.min(Number(rawEnd), totalBytes - 1);
  if (start >= totalBytes || start > end) throw unsatisfiable();
  return { start, end };
}

/** The bytes of one asset, as a stream. `range` is null when the whole file is going out. */
export interface AssetContent {
  stream: ReadableStream<Uint8Array>;
  contentType: string;
  filename: string | null;
  /** The whole file, whatever `range` carries. This is the number `Content-Range` ends with. */
  totalBytes: number;
  range: ByteRange | null;
}

/** The whole file, when the caller already holds it. The agent's `hand_over` reads a file off disk and arrives here. */
interface UploadBytes {
  bytes: Uint8Array;
}

/** The file as it arrives. `byteSize` is the length the sender declared, checked before any byte is written. */
interface UploadStream {
  stream: ReadableStream<Uint8Array>;
  byteSize: number;
}

export type UploadInput = {
  filename: string | null;
  contentType: string;
  by: Actor | null;
  /** Selects the upload ceiling and allowed content types. Defaults to attachment. */
  as?: "attachment" | "deliverable" | "task-file";
  signal?: AbortSignal;
  /** The deliverable type this file is for. Its own `maxBytes` narrows the ceiling. */
  deliverableTypeId?: string | null;
} & (UploadBytes | UploadStream);

export interface AttachmentServiceDeps {
  log?: Logger;
  db: Database;
  /** Where the bytes go. Under the instance directory, never inside the repository. */
  dataDir: string;
  sharedAssetDir?: string | undefined;
  now?: () => Date;
}

export function createAttachmentService(deps: AttachmentServiceDeps) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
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

  type AssetRow = typeof assets.$inferSelect;
  const writeProvider = deps.sharedAssetDir ? "shared" : "local";
  function storageRoot(provider: string): string {
    if (provider === "local") return join(deps.dataDir, "assets");
    if (provider === "shared" && deps.sharedAssetDir) return deps.sharedAssetDir;
    throw new Error(`No asset storage configured for provider ${provider}`);
  }

  /** How long the stored file is. Read from the store rather than the row, so a truncated file cannot be mis-served. */
  async function sizeOf(row: AssetRow): Promise<number> {
    const stats = await stat(join(storageRoot(row.provider), row.objectKey)).catch(() => null);
    if (!stats) throw new NotFoundError("File not found", { assetId: row.id });
    return stats.size;
  }

  function openObject(row: AssetRow, range: ByteRange | null): ReadableStream<Uint8Array> {
    const path = join(storageRoot(row.provider), row.objectKey);
    const node = range ? createReadStream(path, { start: range.start, end: range.end }) : createReadStream(path);
    return Readable.toWeb(node) as ReadableStream<Uint8Array>;
  }

  /**
   * Writes the bytes and returns their length and digest.
   *
   * The stream arm hashes and counts as the bytes go past, so nothing holds a second copy of a 250 MB video. A
   * body that runs past the ceiling is cut off and the part-written file is removed. The declared length was
   * already checked against the ceiling, so a longer body means the sender declared the wrong length.
   */
  async function putObject(objectKey: string, body: UploadBytes | UploadStream, maxBytes: number): Promise<{ byteSize: number; sha256: string }> {
    const path = join(storageRoot(writeProvider), objectKey);
    const hash = createHash("sha256");
    if ("bytes" in body) {
      hash.update(body.bytes);
      await writeFile(path, body.bytes);
      return { byteSize: body.bytes.byteLength, sha256: hash.digest("hex") };
    }
    let byteSize = 0;
    let overrun = false;
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        byteSize += chunk.byteLength;
        if (byteSize > maxBytes) {
          overrun = true;
          done(new Error("the body is longer than it said"));
          return;
        }
        hash.update(chunk);
        done(null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(body.stream as Parameters<typeof Readable.fromWeb>[0]), measure, createWriteStream(path));
    } catch (err) {
      await rm(path, { force: true });
      if (overrun) throw new ValidationError("That file is too large", { field: "file", maxBytes });
      throw err;
    }
    return { byteSize, sha256: hash.digest("hex") };
  }

  /**
   * The ceiling this upload is held to.
   *
   * A deliverable type's own `maxBytes` only narrows it. One global number cannot be right for both a 58-second
   * video and a PDF invoice, which is why the number is per type, but a type must not be able to raise what one
   * upload may cost the disk.
   */
  async function uploadPolicy(companyId: string, deliverable: boolean, deliverableTypeId: string | null) {
    const ceiling = deliverable ? MAX_DELIVERABLE_BYTES : MAX_ASSET_BYTES;
    if (!deliverableTypeId) return {maxBytes: ceiling, required: null};
    const type = await findDeliverableType(db, companyId, deliverableTypeId);
    if (!type) throw new NotFoundError("Deliverable type not found", { field: "deliverableTypeId", deliverableTypeId });
    return {maxBytes: type.maxBytes === null ? ceiling : Math.min(ceiling, type.maxBytes), required: type.deliverableMedia};
  }

  /** Stage private bytes. The asset becomes visible only when its caller commits. */
  async function stageUpload(companyId: string, input: UploadInput) {
    await requireCompany(companyId);
    // An attachment by default, so every existing caller keeps the ceiling and the list it had. Naming a
    // deliverable type is also asking for the deliverable treatment: the type is what the file is for.
    const deliverableTypeId = input.deliverableTypeId ?? null;
    const deliverable = input.as === "deliverable" || deliverableTypeId !== null;
    const largeFile = deliverable || input.as === "task-file";
    const allowed = largeFile ? DELIVERABLE_CONTENT_TYPES : ALLOWED_CONTENT_TYPES;
    // SVG is editable source. Store it as an opaque download so every serving path,
    // including download tickets and request threads, gets the same safe MIME type.
    const svgSource = !deliverable && input.contentType === "image/svg+xml" && input.filename?.toLowerCase().endsWith(".svg");
    const contentType = svgSource ? "application/octet-stream" : input.contentType;
    // HTML deliverables remain downloads. Never serve agent-authored markup as same-origin HTML.
    const htmlDownload = largeFile && input.by?.kind === "agent" && contentType === "application/octet-stream" &&
      /\.html?$/i.test(input.filename ?? "");
    const {maxBytes, required} = await uploadPolicy(companyId, largeFile, deliverableTypeId);
    if (!matchesRequiredMedia(required, contentType))
      throw new ValidationError(`This work product requires a ${required} file.`, {field: "path", contentType});
    if (!svgSource && !htmlDownload && !allowed.has(contentType)) throw new ValidationError("That kind of file cannot be uploaded here", { field: "contentType", contentType: input.contentType });
    const declared = "bytes" in input ? input.bytes.byteLength : input.byteSize;
    if (declared > maxBytes) throw new ValidationError("That file is too large", { field: "file", maxBytes });
    const id = newId();
    const objectKey = `${companyId}/${randomBytes(16).toString("hex")}`;
    await mkdir(join(storageRoot(writeProvider), companyId), { recursive: true });
    const discard = () => rm(join(storageRoot(writeProvider), objectKey), { force: true });
    const path = join(storageRoot(writeProvider), objectKey);
    const stage = async () => {
      const stored = await putObject(objectKey, input, maxBytes);
      if (stored.byteSize !== declared)
        throw new ValidationError("The uploaded file length does not match its declared size.", { field: "file" });
      const staged = await stat(path);
      const unchanged = async () => {
        const current = await stat(path).catch(() => null);
        if (!current?.isFile() || current.size !== declared || current.ino !== staged.ino || current.ctimeMs !== staged.ctimeMs)
          throw new ConflictError("The staged file changed before it was saved.");
      };
      const started = Date.now();
      const inspection = deliverable ? await inspectDeliverable({
        path, filename: input.filename, candidateType: contentType, signal: input.signal,
      }).catch(error => {
        deps.log?.warn("Deliverable inspection failed", { contentType, byteSize: declared, elapsedMs: Date.now() - started, code: error.code });
        throw error;
      }) : null;
      if (inspection) {
        await unchanged();
        deps.log?.debug("Deliverable inspected", { contentType, byteSize: declared, elapsedMs: Date.now() - started });
      }
      return {stored, inspection, unchanged};
    };
    const {stored, inspection, unchanged} = await stage().catch(async error => { await discard(); throw error; });
    return {
      sha256: stored.sha256,
      async commit(tx: Executor) {
        await unchanged();
        const [row] = await tx.insert(assets).values({
          id,
          companyId,
          objectKey,
          provider: writeProvider,
          contentType,
          byteSize: stored.byteSize,
          inspection,
          sha256: stored.sha256,
          // Kept as a label only. It is never joined into a path, here or anywhere.
          originalFilename: input.filename,
          createdByKind: input.by?.kind ?? null,
          createdById: input.by?.id ?? null,
        }).returning();
        if (!row) throw new Error("the asset vanished after insert");
        return toAsset(row);
      },
      async discardUnused() {
        // A database commit can succeed even when the client loses its reply.
        const [persisted] = await db.select({ id: assets.id }).from(assets).where(eq(assets.id, id));
        if (!persisted) await discard();
      },
    };
  }

  async function attachWithin(tx: Executor, companyId: string, taskId: string, assetId: string, commentId: string | null): Promise<TaskAttachment> {
    const [task] = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId))).limit(1);
    if (!task) throw new NotFoundError("Task not found", { taskId });
    const [asset] = await tx.select().from(assets).where(and(eq(assets.companyId, companyId), eq(assets.id, assetId))).limit(1).for("update");
    if (!asset || asset.requestThreadOnly) throw new NotFoundError("File not found", { assetId });
    const id = newId();
    try {
      await tx.insert(taskAttachments).values({ id, companyId, taskId, assetId, commentId });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("That file is already attached somewhere");
      throw err;
    }
    return { id, taskId, commentId, asset: toAsset(asset) };
  }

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
        if (found.length !== wanted.length) throw new ValidationError("One of those labels is not in this organization", { field: "labelIds" });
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

    stageUpload,
    async upload(companyId: string, input: UploadInput): Promise<Asset> {
      const staged = await stageUpload(companyId, input);
      try {
        return await staged.commit(db);
      } catch (error) {
        await staged.discardUnused();
        throw error;
      }
    },

    /** The historic event ID makes replay idempotent and records which attempted handoff supplied the file. */
    async restoreFile(tx: Executor, file: { companyId: string; sourceId: string; eventId: string; agentId: string; filename: string; sha256: string; bytes: Buffer }) {
      const { companyId, sourceId, eventId, filename, sha256, bytes } = file;
      const objectKey = `${companyId}/${eventId}`;
      await mkdir(join(storageRoot(writeProvider), companyId), { recursive: true });
      await writeFile(join(storageRoot(writeProvider), objectKey), bytes, { mode: 0o600 });
      await tx.insert(assets).values({ id: eventId, companyId, provider: writeProvider, objectKey, originalFilename: filename,
        byteSize: bytes.length, sha256, contentType: "application/octet-stream", createdByKind: "agent", createdById: file.agentId });
      await tx.insert(taskAttachments).values({ id: eventId, companyId, taskId: sourceId, assetId: eventId });
    },

    // Private tool results have no public asset row. Only the invocation owner can fetch them.
    async saveNarrationTake(companyId: string, invocationId: string, data: unknown) {
      const directory = join(storageRoot(writeProvider), companyId, "narration");
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const path = join(directory, invocationId);
      const pending = path + "." + newId();
      try {
        await writeFile(pending, JSON.stringify(data), { mode: 0o600, flag: "wx" });
        await link(pending, path).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== "EEXIST") throw err;
        });
      } finally {
        await rm(pending, { force: true });
      }
    },
    async hasNarrationTake(companyId: string, invocationId: string) {
      return stat(join(storageRoot(writeProvider), companyId, "narration", invocationId))
        .then(file => file.isFile()).catch((err: NodeJS.ErrnoException) => {
          if (err.code === "ENOENT") return false;
          throw err;
        });
    },
    async readNarrationTake(companyId: string, invocationId: string) {
      return readFile(join(storageRoot(writeProvider), companyId, "narration", invocationId)).catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") throw new NotFoundError("Narration take unavailable");
        throw err;
      });
    },

    async companyOfPublicAsset(assetId: string): Promise<string> {
      const [row] = await db.select({ companyId: assets.companyId }).from(assets)
        .where(and(eq(assets.id, assetId), eq(assets.requestThreadOnly, false))).limit(1);
      if (!row) throw new NotFoundError("File not found", { assetId });
      return row.companyId;
    },

    /**
     * The bytes, by id, as a stream. The key comes from the row, never from the request.
     *
     * A range is read off the header here rather than by the route, because the length of the file is known here
     * and a range is only meaningful against it. One read of the store serves both a whole file and one part of
     * it, so a video that seeks costs the same as a video that plays from the start.
     */
    async openContent(assetId: string, rangeHeader?: string | null, options?: { requestScoped: boolean }): Promise<AssetContent> {
      const [row] = await db.select().from(assets).where(eq(assets.id, assetId)).limit(1);
      if (!row || (row.requestThreadOnly && options?.requestScoped !== true)) throw new NotFoundError("File not found", { assetId });
      const totalBytes = await sizeOf(row);
      const range = parseByteRange(rangeHeader, totalBytes);
      return { stream: openObject(row, range), contentType: row.contentType, filename: row.originalFilename, totalBytes, range };
    },

    /** The whole file in memory, for the one caller that hands a small file straight back: the download ticket. */
    async content(assetId: string): Promise<{ bytes: Buffer; contentType: string; filename: string | null }> {
      const { stream, contentType, filename } = await this.openContent(assetId);
      const chunks: Buffer[] = [];
      for await (const chunk of Readable.fromWeb(stream as Parameters<typeof Readable.fromWeb>[0])) chunks.push(chunk as Buffer);
      return { bytes: Buffer.concat(chunks), contentType, filename };
    },

    attachWithin,
    async attach(companyId: string, taskId: string, assetId: string, commentId: string | null): Promise<TaskAttachment> {
      return db.transaction(tx => attachWithin(tx, companyId, taskId, assetId, commentId));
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

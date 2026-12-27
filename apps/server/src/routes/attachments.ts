import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Asset, Folder, FolderCreate, FolderKind, FolderList, FolderPatch, Label, LabelCreate, LabelList, MoveFolderItems, SetTaskLabels, TaskAttachment, TaskAttachmentList } from "@hindsightai/shared";
import { requireCapability, type CapabilityDeps } from "../auth/capabilities";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { Context } from "hono";
import type { AppEnv } from "../env";
import { ValidationError } from "../errors";
import type { AttachmentService } from "../services/attachments";
import { MAX_ASSET_BYTES, MAX_DELIVERABLE_BYTES } from "../services/attachments";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface AttachmentRouteDeps {
  attachments: AttachmentService;
  capabilities: CapabilityDeps;
  currentActor: CurrentActorResolver;
}

const tags = ["Attachments"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });

const LabelParam = z.object({ companyId: z.uuid(), labelId: z.uuid() });
const AssetParam = z.object({ assetId: z.uuid() });
const AttachParam = z.object({ companyId: z.uuid(), id: z.uuid(), attachmentId: z.uuid() });

const r = {
  listLabels: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/labels", tags, summary: "Every label in this organization", request: { params: CompanyIdParam }, responses: { 200: json("Labels", LabelList), 404: errorResponse("Organization not found") } }),
  createLabel: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/labels", tags, summary: "Make a label", request: { params: CompanyIdParam, ...body(LabelCreate) }, responses: { 201: json("Label", Label), 409: errorResponse("That name is taken"), 404: errorResponse("Organization not found") } }),
  deleteLabel: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/labels/{labelId}", tags, summary: "Delete a label, and remove it from every task", request: { params: LabelParam }, responses: { 204: { description: "Deleted" }, 404: errorResponse("Label not found") } }),
  taskLabels: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/tasks/{id}/labels", tags, summary: "A task's labels", request: { params: CompanyScopedIdParam }, responses: { 200: json("Labels", LabelList), 404: errorResponse("Task not found") } }),
  setTaskLabels: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/tasks/{id}/labels", tags, summary: "Set a task's labels", request: { params: CompanyScopedIdParam, ...body(SetTaskLabels) }, responses: { 200: json("Labels", LabelList), 400: errorResponse("A label from another organization"), 404: errorResponse("Task not found") } }),

  upload: createRoute({
    method: "post",
    path: "/api/v1/companies/{companyId}/assets",
    tags,
    summary: "Upload a file",
    description:
      "`multipart/form-data` with the file under `file`. Two optional fields go beside it. `as` is `attachment` or `deliverable`, and a deliverable gets the deliverable ceiling and the video and audio content types. `deliverableTypeId` names the type the file is for, and narrows the ceiling to that type's own `maxBytes`.",
    request: { params: CompanyIdParam },
    responses: { 201: json("Asset", Asset), 400: errorResponse("Too large, or a kind we will not serve"), 404: errorResponse("Organization or deliverable type not found") },
  }),
  content: createRoute({
    method: "get",
    path: "/api/v1/assets/{assetId}/content",
    tags,
    summary: "The bytes",
    description: "Answers a `Range` header with a 206 and a `Content-Range`, which is how a `<video>` element seeks.",
    request: { params: AssetParam },
    responses: { 200: { description: "The file" }, 206: { description: "The part of the file the request named" }, 404: errorResponse("Not found"), 416: errorResponse("That part of the file does not exist") },
  }),
  listAttachments: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/tasks/{id}/attachments", tags, summary: "What is attached to a task", request: { params: CompanyScopedIdParam }, responses: { 200: json("Attachments", TaskAttachmentList), 404: errorResponse("Task not found") } }),
  attach: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tasks/{id}/attachments", tags, summary: "Attach an uploaded file to a task", request: { params: CompanyScopedIdParam, ...body(z.object({ assetId: z.uuid(), commentId: z.uuid().nullable().default(null) })) }, responses: { 201: json("Attachment", TaskAttachment), 404: errorResponse("Task or file not found"), 409: errorResponse("Already attached") } }),
  detach: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/tasks/{id}/attachments/{attachmentId}", tags, summary: "Take a file off a task", request: { params: AttachParam }, responses: { 204: { description: "Detached" }, 404: errorResponse("Attachment not found") } }),

  listFolders: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/folders", tags, summary: "Folders of one kind", request: { params: CompanyIdParam, query: z.object({ kind: FolderKind.default("tasks") }) }, responses: { 200: json("Folders", FolderList), 404: errorResponse("Organization not found") } }),
  createFolder: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/folders", tags, summary: "Make a folder", request: { params: CompanyIdParam, ...body(FolderCreate) }, responses: { 201: json("Folder", Folder), 409: errorResponse("That name is taken"), 404: errorResponse("Organization not found") } }),
  patchFolder: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/folders/{id}", tags, summary: "Rename or move a folder", request: { params: CompanyScopedIdParam, ...body(FolderPatch) }, responses: { 200: json("Folder", Folder), 400: errorResponse("That would put the folder inside itself"), 409: errorResponse("A system folder"), 404: errorResponse("Folder not found") } }),
  deleteFolder: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/folders/{id}", tags, summary: "Delete an empty folder", request: { params: CompanyScopedIdParam }, responses: { 204: { description: "Deleted" }, 409: errorResponse("It still has folders in it"), 404: errorResponse("Folder not found") } }),
  moveItems: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/folders/items/move", tags, summary: "Put things in a folder, or take them out of every folder", request: { params: CompanyIdParam, ...body(MoveFolderItems) }, responses: { 204: { description: "Moved" }, 404: errorResponse("Folder not found") } }),
};

export function attachmentRoutes(deps: AttachmentRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const { attachments } = deps;

  app.openapi(r.listLabels, async (c) => c.json({ items: await attachments.listLabels(c.req.valid("param").companyId) }, 200));
  app.openapi(r.createLabel, async (c) => c.json(await attachments.createLabel(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(r.deleteLabel, async (c) => {
    const { companyId, labelId } = c.req.valid("param");
    await attachments.deleteLabel(companyId, labelId);
    return c.body(null, 204);
  });
  app.openapi(r.taskLabels, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await attachments.taskLabels(companyId, id) }, 200);
  });
  app.openapi(r.setTaskLabels, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await attachments.setTaskLabels(companyId, id, c.req.valid("json").labelIds) }, 200);
  });

  /**
   * Upload, as `multipart/form-data`.
   *
   * Not base64 in a JSON body: a 25 MB file becomes 34 MB of string that has to be held in memory twice,
   * and every proxy in the path logs the first kilobyte of it.
   *
   * `as` says which ceiling and which content type list. Without it a video is refused on its content type,
   * which is what blocked the review screen: the Boss watches a video and approves it, so the web has to be
   * able to send one. The service holds the file to the deliverable type's own `maxBytes` after that.
   */
  app.openapi(r.upload, async (c) => {
    const { companyId } = c.req.valid("param");
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new ValidationError("Send the file as multipart/form-data under `file`", { field: "file" });
    const asked = form?.get("as");
    if (asked !== null && asked !== undefined && asked !== "attachment" && asked !== "deliverable") {
      throw new ValidationError("`as` is either attachment or deliverable", { field: "as" });
    }
    const as = asked === "deliverable" ? "deliverable" : "attachment";
    const typeId = form?.get("deliverableTypeId");
    const deliverableTypeId = typeof typeId === "string" && typeId !== "" ? typeId : null;
    // The declared size, checked before the body is read, so a file over the ceiling costs no disk and no heap.
    const ceiling = as === "deliverable" || deliverableTypeId !== null ? MAX_DELIVERABLE_BYTES : MAX_ASSET_BYTES;
    if (file.size > ceiling) throw new ValidationError("That file is too large", { field: "file", maxBytes: ceiling });
    const actor = await deps.currentActor(c);
    const asset = await attachments.upload(companyId, {
      filename: file.name || null,
      contentType: file.type,
      stream: file.stream(),
      signal: c.req.raw.signal,
      byteSize: file.size,
      by: actor,
      as,
      deliverableTypeId,
    });
    return c.json(asset, 201);
  });

  app.openapi(r.content, async (c) => {
    const { assetId } = c.req.valid("param");
    const companyId = await attachments.companyOfPublicAsset(assetId);
    await requireCapability(deps.capabilities, c, companyId, "company:read");
    return serveAssetContent(c, attachments, assetId);
  });

  app.openapi(r.listAttachments, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await attachments.listAttachments(companyId, id) }, 200);
  });
  app.openapi(r.attach, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const { assetId, commentId } = c.req.valid("json");
    return c.json(await attachments.attach(companyId, id, assetId, commentId), 201);
  });
  app.openapi(r.detach, async (c) => {
    const { companyId, attachmentId } = c.req.valid("param");
    await attachments.detach(companyId, attachmentId);
    return c.body(null, 204);
  });

  app.openapi(r.listFolders, async (c) => c.json({ items: await attachments.listFolders(c.req.valid("param").companyId, c.req.valid("query").kind) }, 200));
  app.openapi(r.createFolder, async (c) => c.json(await attachments.createFolder(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(r.patchFolder, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await attachments.patchFolder(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(r.deleteFolder, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await attachments.deleteFolder(companyId, id);
    return c.body(null, 204);
  });
  app.openapi(r.moveItems, async (c) => {
    const { companyId } = c.req.valid("param");
    const { itemIds, toFolderId } = c.req.valid("json");
    await attachments.moveItems(companyId, itemIds, toFolderId);
    return c.body(null, 204);
  });

  return app;
}

/**
 * The bytes.
 *
 * `Content-Disposition: attachment` on everything, and a `Content-Security-Policy` of `sandbox` beside
 * it: between them a file served from the product's own origin cannot execute as a page, whatever the
 * content type says. A browser applies neither to a `<video src>`, so a video still plays. The filename in
 * the header is quoted and stripped of anything that could end the quoting. A header is parsed, and a name
 * is a thing somebody chose.
 *
 * `Accept-Ranges` and the 206 are what let a player seek. Without them a `<video>` element has to pull the
 * whole file before it shows a frame, and the scrub bar does nothing.
 */
export async function serveAssetContent(c: Context<AppEnv>, attachments: AttachmentService, assetId: string, requestScoped = false) {
  if (requestScoped) c.header("cache-control", "private, no-store");
  const { stream, contentType, filename, totalBytes, range } = await attachments.openContent(assetId, c.req.header("range") ?? null, { requestScoped });
  const safe = (filename ?? "file").replace(/[^\w.\- ]+/g, "_").slice(0, 120);
  c.header("content-type", contentType);
  c.header("content-disposition", `attachment; filename="${safe}"`);
  c.header("content-security-policy", "sandbox; default-src 'none'");
  c.header("x-content-type-options", "nosniff");
  c.header("accept-ranges", "bytes");
  if (!range) {
    c.header("content-length", String(totalBytes));
    return c.body(stream, 200);
  }
  c.header("content-range", `bytes ${range.start}-${range.end}/${totalBytes}`);
  c.header("content-length", String(range.end - range.start + 1));
  return c.body(stream, 206);
}

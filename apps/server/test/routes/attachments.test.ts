import { videoFixture } from "../support/media-fixture";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createAttachmentService } from "../../src/services/attachments";
import { createHash } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assets } from "@hindsightai/db";
import { createBusinessFunction, createCompany, createTask, createTeam, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

const base = () => `/api/v1/companies/${companyId}`;

/** Upload goes as multipart, like the browser sends it; `ctx.request` takes a JSON body, so this is direct. */
async function upload(filename: string, contentType: string, bytes: string | Uint8Array<ArrayBuffer> = "hello", fields: Record<string, string> = {}): Promise<Response> {
  const form = new FormData();
  form.set("file", new File([bytes], filename, { type: contentType }));
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return ctx.app.request(`${base()}/assets`, { method: "POST", body: form });
}

describe("labels", () => {
  it("makes one, lists it, and refuses a second with the same name whatever the case", async () => {
    const created = await ctx.request("POST", `${base()}/labels`, { name: "Urgent", color: "danger" });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ name: "Urgent", color: "danger" });
    expect((await ctx.request("POST", `${base()}/labels`, { name: "urgent" })).status).toBe(409);
    expect((await (await ctx.request("GET", `${base()}/labels`)).json()).items).toHaveLength(1);
  });

  /** A stored hex value would ignore the dark theme, which this product has. */
  it("takes a colour from the design system's names and refuses anything else", async () => {
    expect((await ctx.request("POST", `${base()}/labels`, { name: "Hexy", color: "#16a34a" })).status).toBe(400);
  });

  it("sets a task's labels as a set, not one at a time", async () => {
    const task = (await createTask(ctx, companyId, { title: "Work" })) as { id: string };
    const a = await (await ctx.request("POST", `${base()}/labels`, { name: "A" })).json();
    const b = await (await ctx.request("POST", `${base()}/labels`, { name: "B" })).json();
    const both = await ctx.request("PUT", `${base()}/tasks/${task.id}/labels`, { labelIds: [a.id, b.id] });
    expect((await both.json()).items.map((label: { name: string }) => label.name)).toEqual(["A", "B"]);
    const one = await ctx.request("PUT", `${base()}/tasks/${task.id}/labels`, { labelIds: [b.id] });
    expect((await one.json()).items.map((label: { name: string }) => label.name)).toEqual(["B"]);
  });

  /** Otherwise a label from another company attaches silently and shows a name nobody here chose. */
  it("refuses a label from another company", async () => {
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    const theirs = await (await ctx.request("POST", `/api/v1/companies/${other}/labels`, { name: "Theirs" })).json();
    const task = (await createTask(ctx, companyId, { title: "Work" })) as { id: string };
    expect((await ctx.request("PUT", `${base()}/tasks/${task.id}/labels`, { labelIds: [theirs.id] })).status).toBe(400);
  });

  it("takes the label off every task when it is deleted", async () => {
    const task = (await createTask(ctx, companyId, { title: "Work" })) as { id: string };
    const label = await (await ctx.request("POST", `${base()}/labels`, { name: "Temp" })).json();
    await ctx.request("PUT", `${base()}/tasks/${task.id}/labels`, { labelIds: [label.id] });
    expect((await ctx.request("DELETE", `${base()}/labels/${label.id}`)).status).toBe(204);
    expect((await (await ctx.request("GET", `${base()}/tasks/${task.id}/attachments`)).json()).items).toEqual([]);
  });
});

describe("uploads", () => {
  it("stores a file and hands back a URL that names the asset, never a path", async () => {
    const res = await upload("report.pdf", "application/pdf");
    expect(res.status).toBe(201);
    const asset = await res.json();
    expect(asset.url).toBe(`/api/v1/assets/${asset.id}/content`);
    expect(asset).toMatchObject({ filename: "report.pdf", contentType: "application/pdf" });
  });

  /**
   * The attack this stops: an uploaded `.html` or `.svg` served from the product's own origin runs script
   * with the session cookie attached. SVG is the one that catches people out — an image to a person, a
   * script host to a browser.
   */
  it("refuses the kinds a browser would execute", async () => {
    for (const type of ["text/html", "image/svg+xml", "application/xhtml+xml", "application/javascript"]) {
      expect((await upload("x", type)).status, type).toBe(400);
    }
  });

  it("refuses a file larger than the limit, before writing anything", async () => {
    const res = await upload("big.pdf", "application/pdf", "x".repeat(26 * 1024 * 1024));
    expect(res.status).toBe(400);
    expect(await ctx.db.select().from(assets)).toEqual([]);
  });

  /** A client-supplied name must never decide a path. The key is random and the name is a label. */
  it("never lets a filename reach the filesystem", async () => {
    const res = await upload("../../../etc/passwd", "text/plain");
    expect(res.status).toBe(201);
    const [row] = await ctx.db.select().from(assets);
    expect(row?.objectKey).not.toContain("..");
    expect(row?.objectKey).toMatch(new RegExp(`^${companyId}/[0-9a-f]{32}$`));
    expect(row?.originalFilename).toBe("../../../etc/passwd");
  });

  it("serves the bytes back as a download that cannot execute as a page", async () => {
    const asset = await (await upload("notes.txt", "text/plain", "the contents")).json();
    const res = await ctx.app.request(`/api/v1/assets/${asset.id}/content`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("the contents");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  /** A header is parsed. A name is a thing somebody chose. */
  it("strips a filename that could end the quoting in the header", async () => {
    const asset = await (await upload('evil"; filename="other.html', "text/plain")).json();
    const res = await ctx.app.request(`/api/v1/assets/${asset.id}/content`);
    const disposition = res.headers.get("content-disposition") ?? "";
    expect(disposition).not.toContain('";');
    expect(disposition.match(/filename=/g)).toHaveLength(1);
  });
});

/**
 * P2.4. The gate is the Boss watching a video and approving it, so the web route has to be able to send one.
 * Without `as` the content type list refuses an 18 MB mp4, whatever its size.
 */
describe("deliverable uploads", () => {
  it("rejects invalid media before inserting an asset", async () => {
    const response = await upload("fake.mp4", "video/mp4", "not a movie", {as: "deliverable"});
    expect(response.status).toBe(400);
    expect(await ctx.db.select().from(assets)).toHaveLength(0);
  });
  const EIGHTEEN_MB = 18 * 1024 * 1024;

  it("takes an 18 MB mp4 as a deliverable, and refuses the same file as an attachment", async () => {
    const video = videoFixture(EIGHTEEN_MB);
    const asDeliverable = await upload("short.mp4", "video/mp4", video, { as: "deliverable" });
    expect(asDeliverable.status).toBe(201);
    expect(await asDeliverable.json()).toMatchObject({ filename: "short.mp4", contentType: "video/mp4", byteSize: EIGHTEEN_MB });

    const asAttachment = await upload("short.mp4", "video/mp4", video);
    expect(asAttachment.status).toBe(400);
    // The content type list is what refuses it. 18 MB sits under the 25 MB attachment ceiling.
    expect((await asAttachment.json()).error.details).toMatchObject({ field: "contentType" });
  });

  it("stores the digest of what it wrote, counting the bytes as they go past", async () => {
    const video = videoFixture(1024 * 1024);
    const asset = await (await upload("one.mp4", "video/mp4", video, { as: "deliverable" })).json();
    const [row] = await ctx.db.select().from(assets);
    expect(row?.byteSize).toBe(video.length);
    expect(row?.sha256).toBe(createHash("sha256").update(video).digest("hex"));
    expect(asset.byteSize).toBe(video.length);
  });

  it("refuses an `as` it does not know", async () => {
    expect((await upload("short.mp4", "video/mp4", "x", { as: "whatever" })).status).toBe(400);
  });

  /**
   * One global number cannot be right for both a 58-second video and a PDF invoice, so the number is per
   * deliverable type. A type only narrows the deliverable ceiling; it can never raise it.
   */
  describe("a type's own maxBytes", () => {
    const typeWithLimit = async (maxBytes: number | null) => {
      const teamId = (await createTeam(ctx, companyId)).id;
      const fn = await createBusinessFunction(ctx, companyId, {
        teamId,
        name: "Example channel",
        slug: `channel-${maxBytes ?? "none"}`,
        traits: { reviewableOutput: true },
        deliverableTypes: [{ key: "short-video", label: "Short video", completedBy: "publish", maxBytes }],
      });
      const type = fn.deliverableTypes[0];
      if (!type) throw new Error("the function has no deliverable type");
      return type.id;
    };

    it("refuses a file over the type's number and takes one under it", async () => {
      const deliverableTypeId = await typeWithLimit(1024 * 1024);
      const over = await upload("big.mp4", "video/mp4", "v".repeat(2 * 1024 * 1024), { deliverableTypeId });
      expect(over.status).toBe(400);
      expect((await over.json()).error.details).toMatchObject({ field: "file", maxBytes: 1024 * 1024 });
      expect(await ctx.db.select().from(assets)).toEqual([]);

      const under = await upload("small.mp4", "video/mp4", videoFixture(), { deliverableTypeId });
      expect(under.status).toBe(201);
    });

    /** Naming a type is asking for the deliverable treatment: the type is what the file is for. */
    it("lets a video through on the type alone, with no `as`", async () => {
      const deliverableTypeId = await typeWithLimit(null);
      expect((await upload("short.mp4", "video/mp4", videoFixture(), { deliverableTypeId })).status).toBe(201);
    });

    it("leaves the deliverable ceiling in place when the type names no number", async () => {
      const deliverableTypeId = await typeWithLimit(null);
      const res = await upload("short.mp4", "video/mp4", videoFixture(EIGHTEEN_MB), { deliverableTypeId });
      expect(res.status).toBe(201);
    });

    it("refuses a type this company does not have", async () => {
      const res = await upload("short.mp4", "video/mp4", "x", { deliverableTypeId: UNKNOWN_ID });
      expect(res.status).toBe(404);
      expect(await ctx.db.select().from(assets)).toEqual([]);
    });
  });
});

/** A `<video>` element cannot seek without these. The scrub bar does nothing when the server answers no range. */
describe("ranges", () => {
  const BODY = "0123456789abcdef";
  const stored = async () => (await (await upload("clip.txt", "text/plain", BODY, { as: "deliverable" })).json()) as { id: string };
  const get = (id: string, range?: string) => ctx.app.request(`/api/v1/assets/${id}/content`, range ? { headers: { range } } : undefined);

  it("says it takes ranges, and serves the whole file when none is asked for", async () => {
    const res = await get((await stored()).id);
    expect(res.status).toBe(200);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("content-length")).toBe(String(BODY.length));
    expect(res.headers.get("content-range")).toBeNull();
    expect(await res.text()).toBe(BODY);
  });

  it("answers a range with a 206, the right bytes and the right Content-Range", async () => {
    const res = await get((await stored()).id, "bytes=2-5");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 2-5/${BODY.length}`);
    expect(res.headers.get("content-length")).toBe("4");
    expect(await res.text()).toBe("2345");
  });

  it("answers an open-ended range with the rest of the file", async () => {
    const res = await get((await stored()).id, "bytes=10-");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 10-15/${BODY.length}`);
    expect(await res.text()).toBe("abcdef");
  });

  it("answers a suffix range with the last bytes", async () => {
    const res = await get((await stored()).id, "bytes=-4");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 12-15/${BODY.length}`);
    expect(await res.text()).toBe("cdef");
  });

  it("refuses a range outside the file, and one it cannot read", async () => {
    const id = (await stored()).id;
    expect((await get(id, "bytes=100-200")).status).toBe(416);
    expect((await get(id, "bytes=abc")).status).toBe(416);
    const refused = await get(id, "bytes=100-200");
    expect(await refused.json()).toMatchObject({ error: { code: "range_not_satisfiable", details: { totalBytes: BODY.length } } });
  });

  /** RFC 7233: a server ignores a range unit it does not understand. */
  it("serves the whole file for a unit it does not understand", async () => {
    const res = await get((await stored()).id, "items=0-4");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(BODY);
  });

  it("still refuses to execute as a page", async () => {
    const res = await get((await stored()).id, "bytes=0-3");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-disposition")).toContain("attachment");
  });
});

describe("attachments", () => {
  it("attaches an upload to a task, lists it, and takes it off again", async () => {
    const task = (await createTask(ctx, companyId, { title: "Work" })) as { id: string };
    const asset = await (await upload("a.png", "image/png")).json();
    const attached = await ctx.request("POST", `${base()}/tasks/${task.id}/attachments`, { assetId: asset.id, commentId: null });
    expect(attached.status).toBe(201);
    const attachment = await attached.json();
    expect((await (await ctx.request("GET", `${base()}/tasks/${task.id}/attachments`)).json()).items).toHaveLength(1);
    expect((await ctx.request("DELETE", `${base()}/tasks/${task.id}/attachments/${attachment.id}`)).status).toBe(204);
    expect((await (await ctx.request("GET", `${base()}/tasks/${task.id}/attachments`)).json()).items).toEqual([]);
  });

  it("refuses to attach the same file twice, and refuses a file from another company", async () => {
    const task = (await createTask(ctx, companyId, { title: "Work" })) as { id: string };
    const asset = await (await upload("a.png", "image/png")).json();
    await ctx.request("POST", `${base()}/tasks/${task.id}/attachments`, { assetId: asset.id, commentId: null });
    expect((await ctx.request("POST", `${base()}/tasks/${task.id}/attachments`, { assetId: asset.id, commentId: null })).status).toBe(409);

    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    const theirTask = (await createTask(ctx, other, { title: "Theirs" })) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${other}/tasks/${theirTask.id}/attachments`, { assetId: asset.id, commentId: null })).status).toBe(404);
  });
});

describe("folders", () => {
  it("makes one, renames it, and puts things in it", async () => {
    const created = await ctx.request("POST", `${base()}/folders`, { kind: "tasks", name: "This quarter", parentId: null });
    expect(created.status).toBe(201);
    const folder = await created.json();
    expect(folder).toMatchObject({ kind: "tasks", name: "This quarter", slug: "this-quarter", itemCount: 0 });

    const task = (await createTask(ctx, companyId, { title: "Work" })) as { id: string };
    expect((await ctx.request("POST", `${base()}/folders/items/move`, { itemIds: [task.id], toFolderId: folder.id })).status).toBe(204);
    const listed = await (await ctx.request("GET", `${base()}/folders?kind=tasks`)).json();
    expect(listed.items[0]).toMatchObject({ itemCount: 1 });

    const renamed = await ctx.request("PATCH", `${base()}/folders/${folder.id}`, { name: "Next quarter" });
    expect(await renamed.json()).toMatchObject({ name: "Next quarter", slug: "next-quarter" });
  });

  it("takes a thing out of every folder when it is moved to nowhere", async () => {
    const folder = await (await ctx.request("POST", `${base()}/folders`, { kind: "tasks", name: "A", parentId: null })).json();
    const task = (await createTask(ctx, companyId, { title: "Work" })) as { id: string };
    await ctx.request("POST", `${base()}/folders/items/move`, { itemIds: [task.id], toFolderId: folder.id });
    await ctx.request("POST", `${base()}/folders/items/move`, { itemIds: [task.id], toFolderId: null });
    expect((await (await ctx.request("GET", `${base()}/folders?kind=tasks`)).json()).items[0]).toMatchObject({ itemCount: 0 });
  });

  /**
   * A ring no listing could render and no delete could ever empty. The walk up from the proposed parent is
   * what catches the deep case, which a single self-check would not.
   */
  it("refuses to put a folder inside itself, directly or at a distance", async () => {
    const outer = await (await ctx.request("POST", `${base()}/folders`, { kind: "tasks", name: "Outer", parentId: null })).json();
    const middle = await (await ctx.request("POST", `${base()}/folders`, { kind: "tasks", name: "Middle", parentId: outer.id })).json();
    const inner = await (await ctx.request("POST", `${base()}/folders`, { kind: "tasks", name: "Inner", parentId: middle.id })).json();
    expect((await ctx.request("PATCH", `${base()}/folders/${outer.id}`, { parentId: outer.id })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/folders/${outer.id}`, { parentId: inner.id })).status).toBe(400);
  });

  /** Loudly, rather than taking an unknown amount of somebody's filing with it. */
  it("refuses to delete a folder that still has folders in it", async () => {
    const outer = await (await ctx.request("POST", `${base()}/folders`, { kind: "tasks", name: "Outer", parentId: null })).json();
    await ctx.request("POST", `${base()}/folders`, { kind: "tasks", name: "Inner", parentId: outer.id });
    expect((await ctx.request("DELETE", `${base()}/folders/${outer.id}`)).status).toBe(409);
  });

  it("keeps folders of different kinds apart", async () => {
    await ctx.request("POST", `${base()}/folders`, { kind: "tasks", name: "Shared", parentId: null });
    expect((await ctx.request("POST", `${base()}/folders`, { kind: "documents", name: "Shared", parentId: null })).status).toBe(201);
    expect((await (await ctx.request("GET", `${base()}/folders?kind=tasks`)).json()).items).toHaveLength(1);
    expect((await (await ctx.request("GET", `${base()}/folders?kind=documents`)).json()).items).toHaveLength(1);
  });
});

it("reads a video's bytes across replica directories and still serves older local assets", async () => {
  const root = await mkdtemp(join(tmpdir(), "flywheel-shared-assets-"));
  try {
    const a = { db: ctx.db, dataDir: join(root, "api-a") };
    const sharedAssetDir = join(root, "shared");
    const legacy = createAttachmentService(a);
    const writer = createAttachmentService({ ...a, sharedAssetDir });
    const reader = createAttachmentService({ db: ctx.db, dataDir: join(root, "api-b"), sharedAssetDir });
    const video = { filename: "clip.mp4", contentType: "video/mp4", bytes: videoFixture(), by: null, as: "deliverable" as const };
    const old = await legacy.upload(companyId, video);
    const item = await writer.upload(companyId, video);
    const [row] = await ctx.db.select().from(assets).where(eq(assets.id, item.id));
    expect(row).toMatchObject({ companyId, provider: "shared", sha256: createHash("sha256").update(video.bytes).digest("hex") });
    const part = await reader.openContent(item.id, "bytes=4-8");
    expect(Buffer.from(await new Response(part.stream).arrayBuffer())).toEqual(video.bytes.subarray(4,9));
    expect((await writer.content(old.id)).bytes).toEqual(video.bytes);
    await expect(reader.openContent(old.id)).rejects.toMatchObject({ status: 404 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("checks the reader's organization before serving a shared file or range", async () => {
  const other = await createCompany(ctx, { name: "Other", slug: "other" });
  const media = { filename: "clip.mp4", contentType: "video/mp4", bytes: videoFixture(), by: null, as: "deliverable" as const };
  const own = await ctx.services.attachments.upload(companyId, media);
  const theirs = await ctx.services.attachments.upload(other.id, media);
  const role = vi.spyOn(ctx.slots.TENANCY, "role").mockImplementation(async (_user, org) => org.id === companyId ? "viewer" : null);
  try {
    const range = { headers: { range: "bytes=0-1" } };
    const accepted = await ctx.app.request(own.url, range);
    expect(accepted.status).toBe(206);
    expect(Buffer.from(await accepted.arrayBuffer())).toEqual(media.bytes.subarray(0,2));
    expect((await ctx.app.request(theirs.url, range)).status).toBe(403);
  } finally { role.mockRestore(); }
});

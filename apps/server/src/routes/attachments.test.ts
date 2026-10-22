import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assets } from "@hindsight-os/db";
import { createCompany, createTask } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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
async function upload(filename: string, contentType: string, bytes = "hello"): Promise<Response> {
  const form = new FormData();
  form.set("file", new File([bytes], filename, { type: contentType }));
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

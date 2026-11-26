import { eq } from "drizzle-orm";
import { documentRevisions, documents } from "@hindsight-os/db";
import { asAgent, createCompany, createTask, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let task: { id: string };
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  task = await createTask(ctx, companyId, { title: "Script task" });
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/documents`;

async function post(body: Record<string, unknown>) {
  const res = await ctx.request("POST", base(), body);
  return { res, body: await res.json() };
}

const forTask = (extra: Record<string, unknown> = {}) => ({ ownerKind: "task", ownerId: task.id, title: "Script", body: "# v1", ...extra });

describe("POST .../documents", () => {
  it("creates the document and revision 1 in one step, points current at it, and records the current user as author", async () => {
    const { res, body } = await post(forTask({ summary: "first draft" }));
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ companyId, ownerKind: "task", ownerId: task.id, key: "script", title: "Script", format: "markdown" });
    expect(body.currentRevisionId).toBe(body.currentRevision.id);
    expect(body.currentRevision).toMatchObject({
      companyId,
      documentId: body.id,
      revisionNumber: 1,
      body: "# v1",
      author: { kind: "user", id: ctx.operator.id },
      summary: "first draft",
    });
  });

  it("accepts company and agent owners and 404s for an owner outside the company", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    expect((await post({ ownerKind: "company", ownerId: companyId, title: "Direction" })).res.status).toBe(201);
    expect((await post({ ownerKind: "agent", ownerId: agent.id, title: "Charter notes" })).res.status).toBe(201);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const wrongCompany = await post({ ownerKind: "company", ownerId: other.id, title: "Doc X" });
    expect(wrongCompany.res.status).toBe(404);
    expect(wrongCompany.body.error.details).toMatchObject({ field: "ownerId", ownerKind: "company" });
    const foreignTask = await createTask(ctx, other.id, { title: "f" });
    expect((await post({ ownerKind: "task", ownerId: foreignTask.id, title: "Doc X" })).res.status).toBe(404);
    expect((await post({ ownerKind: "agent", ownerId: UNKNOWN_ID, title: "Doc X" })).res.status).toBe(404);
  });

  it("rejects a duplicate key per owner with 409, allows it for another owner, and 400s on a bad or underivable key or owner kind", async () => {
    await post(forTask());
    const dupe = await post(forTask());
    expect(dupe.res.status).toBe(409);
    expect(dupe.body.error.details.field).toBe("key");
    expect((await post(forTask({ title: "Other", key: "script" }))).res.status).toBe(409);
    expect((await post({ ownerKind: "company", ownerId: companyId, title: "Script" })).res.status).toBe(201);
    expect((await post(forTask({ key: "Bad Key" }))).res.status).toBe(400);
    const noKey = await post(forTask({ title: "!!!" }));
    expect(noKey.res.status).toBe(400);
    expect(noKey.body.error.details.fields[0].path).toBe("key");
    const shortKey = await post(forTask({ title: "X" }));
    expect(shortKey.res.status).toBe(400);
    expect(shortKey.body.error.details.fields[0].message).toContain('"x" derived from the title is not valid');
    expect((await post({ ownerKind: "project", ownerId: task.id, title: "x" })).res.status).toBe(400);
  });
});

describe("GET .../documents", () => {
  it("lists an owner's documents by title, requires the owner query, and 404s for an owner outside the company", async () => {
    await post(forTask({ title: "Zeta" }));
    await post(forTask({ title: "Alpha" }));
    await post({ ownerKind: "company", ownerId: companyId, title: "Direction" });
    const res = await ctx.request("GET", `${base()}?ownerKind=task&ownerId=${task.id}`);
    expect(res.status).toBe(200);
    expect((await res.json()).items.map((d: { title: string }) => d.title)).toEqual(["Alpha", "Zeta"]);
    // Every organization starts with its mission document, so the company owns two.
    expect((await (await ctx.request("GET", `${base()}?ownerKind=company&ownerId=${companyId}`)).json()).items.map((d: { title: string }) => d.title)).toEqual(["Direction", "The organization's mission"]);
    expect((await ctx.request("GET", base())).status).toBe(400);
    expect((await ctx.request("GET", `${base()}?ownerKind=task&ownerId=${UNKNOWN_ID}`)).status).toBe(404);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/documents?ownerKind=task&ownerId=${task.id}`)).status).toBe(404);
  });
});

describe("GET .../documents/{id}", () => {
  it("returns the current body and its author, scoped to the company", async () => {
    const created = (await post(forTask())).body;
    const res = await ctx.request("GET", `${base()}/${created.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(created);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/documents/${created.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/nope`)).status).toBe(400);
  });
});

describe("PUT .../documents/{id}", () => {
  it("writes a new numbered revision with author and summary and moves the current pointer", async () => {
    const created = (await post(forTask())).body;
    const res = await ctx.request("PUT", `${base()}/${created.id}`, { body: "# v2", summary: "tightened" });
    expect(res.status).toBe(200);
    const revised = await res.json();
    expect(revised.currentRevision).toMatchObject({ revisionNumber: 2, body: "# v2", summary: "tightened", author: { kind: "user", id: ctx.operator.id } });
    expect(revised.currentRevisionId).toBe(revised.currentRevision.id);
    expect(revised.currentRevisionId).not.toBe(created.currentRevisionId);
    const third = await (await ctx.request("PUT", `${base()}/${created.id}`, { body: "# v3" })).json();
    expect(third.currentRevision).toMatchObject({ revisionNumber: 3, summary: null });
    expect((await ctx.request("PUT", `${base()}/${created.id}`, {})).status).toBe(400);
    expect((await ctx.request("PUT", `${base()}/${UNKNOWN_ID}`, { body: "x" })).status).toBe(404);
  });

  it("numbers revisions without gaps or duplicates under concurrent writes and leaves current at the latest", async () => {
    const created = (await post(forTask())).body;
    // Warm the connection pool so the writes start together.
    await Promise.all(Array.from({ length: 4 }, () => ctx.request("GET", `${base()}/${created.id}`)));
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => ctx.request("PUT", `${base()}/${created.id}`, { body: `v${i + 2}` })));
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(200));
    const rows = await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, created.id));
    expect(rows.map((r) => r.revisionNumber).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const detail = await (await ctx.request("GET", `${base()}/${created.id}`)).json();
    expect(detail.currentRevision.revisionNumber).toBe(7);
  });
});

describe("GET .../documents/{id}/revisions and .../revisions/{n}", () => {
  it("lists revisions newest first without bodies and returns one by number", async () => {
    const created = (await post(forTask())).body;
    await ctx.request("PUT", `${base()}/${created.id}`, { body: "# v2", summary: "second" });
    const list = await (await ctx.request("GET", `${base()}/${created.id}/revisions`)).json();
    expect(list.items.map((r: { revisionNumber: number; summary: string | null }) => [r.revisionNumber, r.summary])).toEqual([[2, "second"], [1, null]]);
    expect(list.items[0]).not.toHaveProperty("body");
    expect(list.items[0].author).toEqual({ kind: "user", id: ctx.operator.id });
    const one = await ctx.request("GET", `${base()}/${created.id}/revisions/1`);
    expect(one.status).toBe(200);
    expect(await one.json()).toMatchObject({ documentId: created.id, revisionNumber: 1, body: "# v1" });
    expect((await ctx.request("GET", `${base()}/${created.id}/revisions/9`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${created.id}/revisions/0`)).status).toBe(400);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}/revisions`)).status).toBe(404);
  });
});

describe("POST .../documents/{id}/revisions/{n}/restore", () => {
  it("writes a new revision with the old body, the person as author, and a summary that names the revision", async () => {
    const created = (await post(forTask())).body;
    for (const body of ["# v2", "# v3", "# v4"]) await ctx.request("PUT", `${base()}/${created.id}`, { body, summary: `wrote ${body}` });
    const res = await ctx.request("POST", `${base()}/${created.id}/revisions/2/restore`);
    expect(res.status).toBe(200);
    const restored = await res.json();
    expect(restored.currentRevision).toMatchObject({ revisionNumber: 5, body: "# v2", summary: "Restored revision 2.", author: { kind: "user", id: ctx.operator.id } });
    const list = await (await ctx.request("GET", `${base()}/${created.id}/revisions`)).json();
    expect(list.items.map((r: { revisionNumber: number }) => r.revisionNumber)).toEqual([5, 4, 3, 2, 1]);
  });

  it("refuses the current revision and a revision that does not exist, each with a plain sentence", async () => {
    const created = (await post(forTask())).body;
    await ctx.request("PUT", `${base()}/${created.id}`, { body: "# v2" });
    const current = await ctx.request("POST", `${base()}/${created.id}/revisions/2/restore`);
    expect(current.status).toBe(400);
    expect((await current.json()).error.message).toBe("Revision 2 is the current text. Pick an earlier revision.");
    const missing = await ctx.request("POST", `${base()}/${created.id}/revisions/9/restore`);
    expect(missing.status).toBe(404);
    expect((await missing.json()).error.message).toBe("Revision 9 does not exist.");
    expect((await ctx.request("POST", `${base()}/${created.id}/revisions/0/restore`)).status).toBe(400);
  });

  it("is not found in another organization", async () => {
    const created = (await post(forTask())).body;
    await ctx.request("PUT", `${base()}/${created.id}`, { body: "# v2" });
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("POST", `/api/v1/companies/${other.id}/documents/${created.id}/revisions/1/restore`)).status).toBe(404);
    expect((await ctx.request("POST", `${base()}/${UNKNOWN_ID}/revisions/1/restore`)).status).toBe(404);
    const detail = await (await ctx.request("GET", `${base()}/${created.id}`)).json();
    expect(detail.currentRevision.revisionNumber).toBe(2);
  });
});

describe("PATCH and DELETE .../documents/{id}", () => {
  it("renames without a revision, rejects anything but the title, and deletes the document with its revisions", async () => {
    const created = (await post(forTask())).body;
    const res = await ctx.request("PATCH", `${base()}/${created.id}`, { title: "Final script" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ key: "script", title: "Final script", currentRevisionId: created.currentRevisionId });
    expect((await ctx.request("PATCH", `${base()}/${created.id}`, { body: "x" })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/${created.id}`, { title: "" })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/${UNKNOWN_ID}`, { title: "x" })).status).toBe(404);
    // The organization's mission document is in every organization, so the counts look at this document only.
    const revisionsOf = () => ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, created.id));
    expect(await revisionsOf()).toHaveLength(1);
    expect((await ctx.request("DELETE", `${base()}/${created.id}`)).status).toBe(204);
    expect((await ctx.request("GET", `${base()}/${created.id}`)).status).toBe(404);
    expect(await ctx.db.select().from(documents).where(eq(documents.id, created.id))).toHaveLength(0);
    expect(await revisionsOf()).toHaveLength(0);
    expect((await ctx.request("DELETE", `${base()}/${created.id}`)).status).toBe(404);
  });
});

describe("the operator's document routes and an agent key", () => {
  /**
   * These routes have no run binding, no claim and no boundary, and the agent's own door
   * (`POST /agents/me/documents`) has all three. So an agent key writes nothing here: it reads, because another
   * reviewed agent's unpublished body is hidden on exactly these reads, and writes through its own door.
   */
  it("refuses every write and still answers the reads an agent is meant to make", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const key = asAgent(agent.apiKey.token);
    const created = (await post(forTask())).body;
    for (const [method, path, payload] of [
      ["POST", base(), forTask({ key: "other" })],
      ["PUT", `${base()}/${created.id}`, { body: "# v2" }],
      ["PATCH", `${base()}/${created.id}`, { title: "Renamed" }],
      ["DELETE", `${base()}/${created.id}`, undefined],
      ["POST", `${base()}/${created.id}/revisions/1/restore`, undefined],
    ] as const) {
      const res = await ctx.request(method, path, payload, key);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect((await res.json()).error.code).toBe("operator_only");
    }
    // Nothing was written: one document, one revision, the operator's title.
    expect((await (await ctx.request("GET", `${base()}/${created.id}`, undefined, key)).json())).toMatchObject({ title: "Script", currentRevision: { revisionNumber: 1, body: "# v1" } });
    expect((await ctx.request("GET", `${base()}?ownerKind=task&ownerId=${task.id}`, undefined, key)).status).toBe(200);
    expect((await ctx.request("GET", `${base()}/${created.id}/revisions`, undefined, key)).status).toBe(200);
    expect((await ctx.request("GET", `${base()}/${created.id}/revisions/1`, undefined, key)).status).toBe(200);
  });
});

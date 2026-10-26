import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { artifacts } from "@hindsight-os/db";
import { ArtifactCreate } from "@hindsight-os/shared";
import { boundAgent, createCompany, createTask, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

const base = () => `/api/v1/companies/${companyId}`;

async function upload(filename = "shot.png", contentType = "image/png"): Promise<{ id: string }> {
  const form = new FormData();
  form.set("file", new File(["bytes"], filename, { type: contentType }));
  return (await ctx.app.request(`${base()}/assets`, { method: "POST", body: form })).json();
}

describe("the artifact gallery", () => {
  it("records a file, a document and a piece of text, and shows all three", async () => {
    const asset = await upload();
    const file = await ctx.request("POST", `${base()}/artifacts`, { kind: "image", title: "A screenshot", assetId: asset.id, documentId: null, body: null, taskId: null });
    expect(file.status).toBe(201);
    const text = await ctx.request("POST", `${base()}/artifacts`, { kind: "text", title: "The answer", assetId: null, documentId: null, body: "42", taskId: null });
    expect(text.status).toBe(201);
    const gallery = await (await ctx.request("GET", `${base()}/artifacts`)).json();
    expect(gallery.total).toBe(2);
    expect(gallery.items.map((item: { kind: string }) => item.kind).sort()).toEqual(["image", "text"]);
  });

  /**
   * What an agent writes is what the company made.
   *
   * The gallery said "Nothing produced yet. What your agents make will appear here." on a company with fifteen
   * documents on its tasks: the only writer of an artifact row was `POST /artifacts`, which is not on the agent
   * surface. A company whose agents work by writing documents had an empty gallery for good.
   */
  it("shows a document an agent wrote, on the task it wrote it on", async () => {
    const agent = await hireAgent(ctx, companyId, { role: "researcher", name: "Reader" });
    const task = await createTask(ctx, companyId, { title: "Find out what is true" });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const written = await ctx.request(
      "POST",
      `/api/v1/agents/me/documents`,
      { ownerKind: "task", ownerId: task.id, key: "what-i-found", title: "What I found", body: "Two facts and a guess." },
      boundAgent(agent.apiKey.token, run.id),
    );
    expect(written.status).toBe(200);
    const gallery = await (await ctx.request("GET", `${base()}/artifacts`)).json();
    expect(gallery.total).toBe(1);
    expect(gallery.items[0]).toMatchObject({ kind: "document", title: "What I found", taskIdentifier: task.identifier, producedByAgentId: agent.id, producedByRunId: run.id });
  });

  it("does not put a person's own document in the gallery", async () => {
    const task = await createTask(ctx, companyId, { title: "My notes" });
    await ctx.request("POST", `${base()}/documents`, { ownerKind: "task", ownerId: task.id, key: "notes-to-self", title: "Notes to self", body: "Mine." });
    expect((await (await ctx.request("GET", `${base()}/artifacts`)).json()).total).toBe(0);
  });

  /**
   * A row with both an asset and a body is a row two parts of the product would render differently, which is
   * the kind of thing discovered by a user seeing the wrong thing rather than by a test.
   */
  it("refuses an artifact with two sources, or none, and says which field is wrong", async () => {
    const asset = await upload();
    const both = await ctx.request("POST", `${base()}/artifacts`, { kind: "image", title: "x", assetId: asset.id, documentId: null, body: "also text", taskId: null });
    expect(both.status).toBe(400);
    expect((await both.json()).error.details.field).toBeTruthy();
    expect((await ctx.request("POST", `${base()}/artifacts`, { kind: "image", title: "x", assetId: null, documentId: null, body: null, taskId: null })).status).toBe(400);
  });

  it("refuses a kind whose source does not match it", async () => {
    const asset = await upload();
    expect((await ctx.request("POST", `${base()}/artifacts`, { kind: "text", title: "x", assetId: asset.id, documentId: null, body: null, taskId: null })).status).toBe(400);
    expect((await ctx.request("POST", `${base()}/artifacts`, { kind: "image", title: "x", assetId: null, documentId: null, body: "words", taskId: null })).status).toBe(400);
  });

  /** The constraint is the guarantee; the validation is the sentence. Both, so neither is the only line. */
  it("has a database constraint behind the validation", async () => {
    await expect(
      ctx.db.insert(artifacts).values({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f71", companyId, kind: "image", title: "Bad", assetId: null, documentId: null, body: null }),
    ).rejects.toThrow();
  });

  it("groups by the task that produced the work, newest group first", async () => {
    const older = (await createTask(ctx, companyId, { title: "Older task" })) as { id: string; identifier: string };
    const newer = (await createTask(ctx, companyId, { title: "Newer task" })) as { id: string; identifier: string };
    await ctx.request("POST", `${base()}/artifacts`, { kind: "text", title: "One", assetId: null, documentId: null, body: "a", taskId: older.id });
    await ctx.request("POST", `${base()}/artifacts`, { kind: "text", title: "Two", assetId: null, documentId: null, body: "b", taskId: older.id });
    await ctx.request("POST", `${base()}/artifacts`, { kind: "text", title: "Three", assetId: null, documentId: null, body: "c", taskId: newer.id });
    const gallery = await (await ctx.request("GET", `${base()}/artifacts`)).json();
    expect(gallery.groups).toHaveLength(2);
    expect(gallery.groups[0]).toMatchObject({ taskIdentifier: newer.identifier, count: 1 });
    expect(gallery.groups[1]).toMatchObject({ taskIdentifier: older.identifier, count: 2 });
  });

  it("filters by kind, taking either of two", async () => {
    await ctx.request("POST", `${base()}/artifacts`, { kind: "text", title: "Words", assetId: null, documentId: null, body: "a", taskId: null });
    const asset = await upload();
    await ctx.request("POST", `${base()}/artifacts`, { kind: "image", title: "Picture", assetId: asset.id, documentId: null, body: null, taskId: null });
    expect((await (await ctx.request("GET", `${base()}/artifacts?kind=text`)).json()).total).toBe(1);
    expect((await (await ctx.request("GET", `${base()}/artifacts?kind=text&kind=image`)).json()).total).toBe(2);
  });

  it("searches the title, the task's title and the text itself", async () => {
    const task = (await createTask(ctx, companyId, { title: "Quarterly report" })) as { id: string };
    await ctx.request("POST", `${base()}/artifacts`, { kind: "text", title: "Summary", assetId: null, documentId: null, body: "revenue was up", taskId: task.id });
    expect((await (await ctx.request("GET", `${base()}/artifacts?q=summary`)).json()).total).toBe(1);
    expect((await (await ctx.request("GET", `${base()}/artifacts?q=quarterly`)).json()).total).toBe(1);
    expect((await (await ctx.request("GET", `${base()}/artifacts?q=revenue`)).json()).total).toBe(1);
    expect((await (await ctx.request("GET", `${base()}/artifacts?q=nothing`)).json()).total).toBe(0);
  });

  /**
   * Provenance is not something an artifact's creator gets to assert, and the contract is what guarantees
   * it: `ArtifactCreate` has no provenance fields, so a body carrying them is stripped before any handler
   * sees it. Asserting the shape rather than the behaviour, because the shape is the defence — a route test
   * passes whatever the handler does while the schema holds, which is how a first version of this test
   * managed to pass with the handler reading the body.
   */
  it("has no way to assert provenance in the contract at all", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string };
    const parsed = ArtifactCreate.parse({
      kind: "text",
      title: "Claimed",
      body: "a",
      producedByAgentId: agent.id,
      producedByRunId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fff",
    });
    expect(parsed).not.toHaveProperty("producedByAgentId");
    expect(parsed).not.toHaveProperty("producedByRunId");
    expect(Object.keys(ArtifactCreate.shape).sort()).toEqual(["assetId", "body", "documentId", "kind", "taskId", "title"]);

    const created = await (await ctx.request("POST", `${base()}/artifacts`, { kind: "text", title: "Claimed", assetId: null, documentId: null, body: "a", taskId: null })).json();
    expect(created.producedByAgentId).toBeNull();
    expect(created.producedByRunId).toBeNull();
  });

  it("removes one, and refuses to remove one from another company", async () => {
    const created = await (await ctx.request("POST", `${base()}/artifacts`, { kind: "text", title: "Gone soon", assetId: null, documentId: null, body: "a", taskId: null })).json();
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await ctx.request("DELETE", `/api/v1/companies/${other}/artifacts/${created.id}`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/artifacts/${created.id}`)).status).toBe(204);
    expect((await (await ctx.request("GET", `${base()}/artifacts`)).json()).total).toBe(0);
  });
});

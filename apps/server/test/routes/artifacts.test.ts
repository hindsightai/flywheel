import { fileFixture } from "../support/media-fixture";
import { mkdtemp, readdir, mkdir, readFile, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { artifacts, assets, taskComments, newId, runEvents, taskRelations } from "@hindsightai/db";
import { ArtifactCreate } from "@hindsightai/shared";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, finishRun, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { agentWorkDir, companySharedDir } from "../../src/runtime/workdir";

let ctx: TestContext;
let companyId: string;
/** A handover reads a file off disk, so this suite gives the server a real instance directory of its own. */
let instanceDir: string;
beforeAll(async () => {
  instanceDir = await mkdtemp(join(tmpdir(), "flywheel-artifacts-"));
  ctx = await createTestContext({ instanceDir }, { runtime: "manual" });
});
afterAll(async () => {
  await rm(instanceDir, { recursive: true, force: true });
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
   * A working note is not a deliverable.
   *
   * Every document an agent wrote used to register itself as an artifact. The cure for an empty gallery filled
   * it with everything: one company's held 93 rows, each a note like "Upload size caps on the three free
   * preflight services", and the single thing it had actually produced, a 31 MB printable guide, was not in it.
   */
  it("keeps a document an agent wrote out of the gallery until the agent hands it over", async () => {
    const agent = await hireAgent(ctx, companyId, { role: "researcher", name: "Reader" });
    const task = await createTask(ctx, companyId, { assignee: { kind: "agent", id: agent.id }, title: "Find out what is true" });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const written = await ctx.request(
      "POST",
      `/api/v1/agents/me/documents`,
      { baseRevisionId: null, ownerKind: "task", ownerId: task.id, key: "what-i-found", title: "What I found", body: "Two facts and a guess." },
      boundAgent(agent.apiKey.token, run.id),
    );
    expect(written.status).toBe(200);
    expect((await (await ctx.request("GET", `${base()}/artifacts`)).json()).total).toBe(0);

    // Declaring it is what puts it there, and it carries the task and the run that made it.
    const handed = await ctx.request("POST", `/api/v1/agents/me/artifacts`, { title: "What I found", documentId: (await written.json()).id }, boundAgent(agent.apiKey.token, run.id));
    expect(handed.status).toBe(201);
    const gallery = await (await ctx.request("GET", `${base()}/artifacts`)).json();
    expect(gallery.total).toBe(1);
    expect(gallery.items[0]).toMatchObject({ kind: "document", title: "What I found", taskIdentifier: task.identifier, producedByAgentId: agent.id, producedByRunId: run.id });
  });

  /**
   * The whole reason this exists. One company produced a 31 MB, 29-page printable guide and the gallery could
   * not show it, because an agent had no route to hand a file over and `POST /artifacts` is not on its surface.
   */
  it("takes a file the agent built and puts it in the gallery with its bytes", async () => {
    const agent = await hireAgent(ctx, companyId, { role: "researcher", name: "Maker" });
    const task = await createTask(ctx, companyId, { assignee: { kind: "agent", id: agent.id }, title: "Build the guide" });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const shared = companySharedDir({ instanceDir, companyId });
    const file = join(shared, "production", "guide.pdf");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, fileFixture("guide.pdf"));

    const handed = await ctx.request("POST", `/api/v1/agents/me/artifacts`, { title: "The field guide", path: file }, boundAgent(agent.apiKey.token, run.id));
    expect(handed.status).toBe(201);
    const gallery = await (await ctx.request("GET", `${base()}/artifacts`)).json();
    expect(gallery.total).toBe(1);
    // `file`, not `document`: a document artifact means a Hindsight document record, and this is bytes on disk.
    expect(gallery.items[0]).toMatchObject({ kind: "file", title: "The field guide", taskIdentifier: task.identifier });
    // The bytes came with it, so the Boss can open the thing itself and not a record of it.
    expect(gallery.items[0].asset).toMatchObject({ filename: "guide.pdf", contentType: "application/pdf" });
  });

  /** A relative path is read against the run's own directory, which is where a coding agent writes by default. */
  it("takes a path relative to the run's own directory, and refuses one that climbs out of it", async () => {
    const agent = await hireAgent(ctx, companyId, { role: "researcher", name: "Maker" });
    const task = await createTask(ctx, companyId, { assignee: { kind: "agent", id: agent.id }, title: "Build it" });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const own = agentWorkDir({ instanceDir, companyId, taskId: task.id });
    await mkdir(own, { recursive: true });
    await writeFile(join(own, "out.pdf"), fileFixture("out.pdf"));

    expect((await ctx.request("POST", `/api/v1/agents/me/artifacts`, { title: "Mine", path: "out.pdf" }, boundAgent(agent.apiKey.token, run.id))).status).toBe(201);
    const out = await ctx.request("POST", `/api/v1/agents/me/artifacts`, { title: "Not mine", path: "../../../../etc/passwd" }, boundAgent(agent.apiKey.token, run.id));
    expect(out.status).toBe(400);
    expect(await out.json()).toMatchObject({ error: { message: "A file you hand over must be in your own working directory or the organization's shared directory" } });
  });

  /** 2026-11-21, MYORGA-658: drafts 4 to 8 were attached to the build task, and the review page played draft 3. */
  it("a video attached to a task of a work product becomes the work product's newest video", async () => {
    const team = await createTeam(ctx, companyId, { name: "Video", slug: "video" });
    const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Video", slug: "video", deliverableTypes: [{ key: "short", label: "Short", isDeliverable: true, fields: [] }] });
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Short 4", task: {} });
    const agent = await hireAgent(ctx, companyId, { role: "designer", name: "Editor" });
    await ctx.services.tasks.patch(companyId, task!.id, { assignee: { kind: "agent", id: agent.id } }, { kind: "user", id: ctx.operator.id });
    const run = await startRun(ctx, companyId, agent.id, task!.id);
    const as = boundAgent(agent.apiKey.token, run.id);
    const own = agentWorkDir({ instanceDir, companyId, taskId: task!.id });
    await mkdir(own, { recursive: true });
    await writeFile(join(own, "draft-3.mp4"), fileFixture("draft-3.mp4"));
    await writeFile(join(own, "draft-8.mp4"), Buffer.from("new"));
    await writeFile(join(own, "notes.txt"), Buffer.from("notes"));
    expect((await ctx.request("POST", `/api/v1/agents/me/artifacts`, { title: "Draft 3", path: "draft-3.mp4" }, as)).status).toBe(201);
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${task!.id}/attachments`, { path: "draft-8.mp4", comment: "Draft 8." }, as)).status).toBe(201);
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${task!.id}/attachments`, { path: "notes.txt" }, as)).status).toBe(201);

    const detail = await (await ctx.request("GET", `${base()}/work-products/${workProduct.id}`)).json();
    const videos = (detail.artifacts as Array<{ kind: string; title: string }>).filter((artifact) => artifact.kind === "video");
    // Newest first: the page plays the first video in this list.
    expect(videos.map((artifact) => artifact.title)).toEqual(["draft-8.mp4", "Draft 3"]);
    // A file that is not a video or a picture stays on the task only.
    expect(detail.artifacts.some((artifact: { title: string }) => artifact.title === "notes.txt")).toBe(false);
  });

  it.each([["designer", "layer.svg", "application/octet-stream"], ["researcher", "measurements.csv", "text/csv"]] as const)(
    "hands a %s's attached source to a dependent task without exposing private files",
    async (role, filename, contentType) => {
      const author = await hireAgent(ctx, companyId, { role, name: "Source author" });
      const consumer = await hireAgent(ctx, companyId, { role: "researcher", name: "Verifier" });
      const source = await createTask(ctx, companyId, { assignee: { kind: "agent", id: author.id }, title: "Prepare the source" });
      const target = await createTask(ctx, companyId, { assignee: { kind: "agent", id: consumer.id }, title: "Verify the source", parentTaskId: source.id });
      const other = await createTask(ctx, companyId, { title: "Unrelated work" });
      const authorKey = boundAgent(author.apiKey.token, (await startRun(ctx, companyId, author.id, source.id)).id);
      const readerKey = boundAgent(consumer.apiKey.token, (await startRun(ctx, companyId, consumer.id, target.id)).id);
      const own = agentWorkDir({ instanceDir, companyId, taskId: source.id });
      await mkdir(own, { recursive: true });
      const bytes = filename.endsWith(".svg") ? "<svg xmlns='http://www.w3.org/2000/svg'/>" : "time,count\n1,7";
      await writeFile(join(own, filename), bytes);
      const response = await ctx.request("POST", `/api/v1/agents/me/tasks/${source.id}/attachments`, { path: filename }, authorKey);
      expect(response.status, await response.clone().text()).toBe(201);
      const attached = await response.json();
      const download = await ctx.request("GET", attached.asset.url);
      expect(download.headers.get("content-type")).toContain(contentType);
      expect(download.headers.get("content-disposition")).toContain("attachment");
      expect(download.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await download.text()).toBe(bytes);
      const read = (taskId: string, attachmentId?: string) => ctx.request("POST", `/api/v1/agents/me/tasks/${taskId}/read-file`, { attachmentId }, readerKey);
      expect(await (await read(source.id)).json()).toMatchObject({ items: [{ id: attached.id, asset: { filename } }] });
      const result = await read(source.id, attached.id);
      expect(result.status, await result.clone().text()).toBe(200);
      const path = (await result.json()).path;
      expect(dirname(path)).toBe(agentWorkDir({ instanceDir, companyId, taskId: target.id }));
      expect(await readFile(path, "utf8")).toBe(bytes);
      expect((await read(other.id)).status).toBe(403);
      expect((await read(target.id, attached.id)).status).toBe(404);
      const targetDir = dirname(path);
      await symlink(join(own, filename), join(targetDir, filename));
      expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${target.id}/attachments`, { path: filename }, readerKey)).status).toBe(400);
      await rename(targetDir, targetDir + "-original");
      await symlink(own, targetDir);
      expect((await read(source.id, attached.id)).status).toBe(403);
    },
  );

  it("recovers only the producer's explicit MIME-refused attachments for a dependent on its team", async () => {
    const author = await hireAgent(ctx, companyId, { role: "designer", name: "Mapper" });
    const reader = await hireAgent(ctx, companyId, { role: "engineer", name: "Printer" });
    await createTeam(ctx, companyId, { name: "Custom maps", slug: "custom-maps", agentIds: [author.id, reader.id] });
    const source = await createTask(ctx, companyId, { assignee: { kind: "agent", id: author.id }, title: "Map sources" });
    const target = await createTask(ctx, companyId, { assignee: { kind: "agent", id: reader.id }, title: "Print maps" });
    await ctx.db.insert(taskRelations).values({ id: newId(), companyId, taskId: source.id, relatedTaskId: target.id, kind: "blocks" });
    const producer = await startRun(ctx, companyId, author.id, source.id);
    const own = agentWorkDir({ instanceDir, companyId, taskId: source.id });
    await mkdir(own, { recursive: true });
    const denied = JSON.stringify({ error: { code: "validation_failed", message: "That kind of file cannot be uploaded here",
      details: { field: "contentType", contentType: "application/octet-stream" } } });
    const names = ["one.svg", "two.svg", "three.svg", "four.svg", "other-error.svg", "not-attempted.svg", "modified.svg", "link.svg"];
    for (const name of names.slice(0, -1)) await writeFile(join(own, name), name);
    await symlink(join(own, names[0]!), join(own, "link.svg"));
    let seq = 100;
    for (const name of names.filter(name => name !== "not-attempted.svg")) {
      const id = newId();
      await ctx.db.insert(runEvents).values([
        { id: newId(), companyId, runId: producer.id, seq: ++seq, kind: "tool_use", ...(name === "modified.svg" ? { createdAt: new Date(1000) } : {}), data: { id, tool: "mcp__flywheel__flywheel_attach_file", input: { path: join(own, name) } } },
        { id: newId(), companyId, runId: producer.id, seq: ++seq, kind: "tool_result", data: { id, isError: true, content: name === "other-error.svg" ? "Forbidden" : denied } },
      ]);
    }
    await utimes(join(own, "modified.svg"), new Date(0), new Date(0));
    await finishRun(ctx, producer.id);
    const outsider = await hireAgent(ctx, companyId, { role: "researcher", name: "Other team" });
    const otherRun = await startRun(ctx, companyId, outsider.id, target.id);
    const endpoint = `/api/v1/agents/me/tasks/${source.id}/read-file`;
    expect(await (await ctx.request("POST", endpoint, {}, boundAgent(outsider.apiKey.token, otherRun.id))).json()).toEqual({ items: [] });
    await finishRun(ctx, otherRun.id);
    const key = boundAgent(reader.apiKey.token, (await startRun(ctx, companyId, reader.id, target.id)).id);
    const list = async () => (await (await ctx.request("POST", endpoint, {}, key)).json()).items as { id: string; asset: { filename: string } }[];
    const [first, second] = await Promise.all([list(), list()]);
    expect(first).toEqual(second);
    expect(first.map(item => item.asset.filename).sort()).toEqual(names.slice(0, 4).sort());
    for (const item of first) {
      const copied = await (await ctx.request("POST", endpoint, { attachmentId: item.id }, key)).json();
      expect(await readFile(copied.path, "utf8")).toBe(item.asset.filename);
    }
  });

  it("attaches a sound from the shared directory to the task, under the comment that asks about it, where a person can play it", async () => {
    const agent = await hireAgent(ctx, companyId, { role: "researcher", name: "Producer" });
    const task = await createTask(ctx, companyId, { assignee: { kind: "agent", id: agent.id }, title: "Pick a voice" });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const as = boundAgent(agent.apiKey.token, run.id);
    const shared = companySharedDir({ instanceDir, companyId });
    await mkdir(join(shared, "machine-check"), { recursive: true });
    await writeFile(join(shared, "machine-check", "am_michael.wav"), Buffer.from("RIFF0000WAVEfmt "));

    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/attachments`, { path: join(shared, "machine-check", "am_michael.wav"), comment: "Listen to this voice." }, as);
    expect(res.status, await res.clone().text()).toBe(201);
    const attached = await res.json();
    expect(attached.asset).toMatchObject({ filename: "am_michael.wav", contentType: "audio/wav" });
    const listed = (await (await ctx.request("GET", `${base()}/tasks/${task.id}/attachments`)).json()).items;
    expect(listed).toEqual([expect.objectContaining({ id: attached.id, commentId: expect.any(String) })]);
    const thread = (await (await ctx.request("GET", `${base()}/tasks/${task.id}/thread`)).json()).items as Array<{ type: string; comment?: { id: string; body: string } }>;
    expect(thread.find((item) => item.comment?.id === attached.commentId)?.comment?.body).toBe("Listen to this voice.");
    expect((await ctx.request("GET", attached.asset.url)).status).toBe(200);

    const out = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/attachments`, { path: "../../../../etc/passwd" }, as);
    expect(out.status).toBe(400);
  });

  it("says so when there is no file at the path, and refuses two sources at once", async () => {
    const agent = await hireAgent(ctx, companyId, { role: "researcher", name: "Maker" });
    const task = await createTask(ctx, companyId, { assignee: { kind: "agent", id: agent.id }, title: "Build it" });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const as = boundAgent(agent.apiKey.token, run.id);
    expect((await ctx.request("POST", `/api/v1/agents/me/artifacts`, { title: "Ghost", path: "nothing-here.pdf" }, as)).status).toBe(404);
    expect((await ctx.request("POST", `/api/v1/agents/me/artifacts`, { title: "Both", path: "a.pdf", body: "also text" }, as)).status).toBe(400);
    expect((await ctx.request("POST", `/api/v1/agents/me/artifacts`, { title: "Neither" }, as)).status).toBe(400);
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

  async function handOver(agent: { apiKey: { token: string } }, agentId: string, taskId: string, title: string) {
    await ctx.services.tasks.patch(companyId, taskId, { assignee: { kind: "agent", id: agentId } }, { kind: "user", id: ctx.operator.id });
    const run = await startRun(ctx, companyId, agentId, taskId);
    const doc = await ctx.request(
      "POST",
      `/api/v1/agents/me/documents`,
      { baseRevisionId: null, ownerKind: "task", ownerId: taskId, key: title.toLowerCase().replace(/ /g, "-"), title, body: `${title} body` },
      boundAgent(agent.apiKey.token, run.id),
    );
    const handed = await ctx.request("POST", `/api/v1/agents/me/artifacts`, { title, documentId: (await doc.json()).id }, boundAgent(agent.apiKey.token, run.id));
    expect(handed.status).toBe(201);
  }

  it("filters by task, and the total and the groups follow", async () => {
    const one = (await createTask(ctx, companyId, { title: "Task one" })) as { id: string };
    const two = (await createTask(ctx, companyId, { title: "Task two" })) as { id: string };
    await ctx.request("POST", `${base()}/artifacts`, { kind: "text", title: "On one", assetId: null, documentId: null, body: "a", taskId: one.id });
    await ctx.request("POST", `${base()}/artifacts`, { kind: "text", title: "On two", assetId: null, documentId: null, body: "b", taskId: two.id });
    const gallery = await (await ctx.request("GET", `${base()}/artifacts?taskId=${two.id}`)).json();
    expect(gallery.items.map((item: { title: string }) => item.title)).toEqual(["On two"]);
    expect(gallery.total).toBe(1);
    expect(gallery.groups).toHaveLength(1);
    expect(gallery.groups[0]).toMatchObject({ taskId: two.id, count: 1 });
  });

  it("filters by the agent that produced the work", async () => {
    const first = await hireAgent(ctx, companyId, { role: "researcher", name: "First" });
    const second = await hireAgent(ctx, companyId, { role: "researcher", name: "Second" });
    const task = await createTask(ctx, companyId, { title: "Shared task" });
    await handOver(first, first.id, task.id, "By first");
    await handOver(second, second.id, task.id, "By second");
    expect((await (await ctx.request("GET", `${base()}/artifacts`)).json()).total).toBe(2);
    const gallery = await (await ctx.request("GET", `${base()}/artifacts?agentId=${second.id}`)).json();
    expect(gallery.items.map((item: { title: string }) => item.title)).toEqual(["By second"]);
    expect(gallery.total).toBe(1);
    expect(gallery.groups).toHaveLength(1);
    expect(gallery.groups[0].count).toBe(1);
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

  /**
   * The gallery card shows a document's opening lines, because a title and a grey mark look the same on every card.
   * One deliverable fetched by id must say the same thing, because the deliverable page shows exactly one.
   */
  /** The team dashboard shows a document of a work product once. It needs to know the work product, whatever task handed it over. */
  it("names the work product an artifact belongs to, and null for one that belongs to none", async () => {
    const team = await createTeam(ctx, companyId, { name: "Site", slug: "site" });
    const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Site", slug: "site", deliverableTypes: [{ key: "article", label: "Article", isDeliverable: true, fields: [] }] });
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "What is agent memory" });
    await ctx.db.insert(artifacts).values([
      { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f81", companyId, kind: "text", title: "Ready to publish", body: "The article.", workProductId: workProduct.id },
      { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f82", companyId, kind: "text", title: "A note", body: "No work product." },
    ]);
    const gallery = await (await ctx.request("GET", `${base()}/artifacts`)).json();
    const byTitle = new Map(gallery.items.map((item: { title: string; workProductId: string | null }) => [item.title, item.workProductId]));
    expect(byTitle.get("Ready to publish")).toBe(workProduct.id);
    expect(byTitle.get("A note")).toBeNull();
  });

  it("gives one deliverable the same opening lines the gallery gives it", async () => {
    const agent = await hireAgent(ctx, companyId, { role: "researcher", name: "Reader" });
    const task = await createTask(ctx, companyId, { assignee: { kind: "agent", id: agent.id }, title: "Find out what is true" });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const written = await ctx.request(
      "POST",
      `/api/v1/agents/me/documents`,
      { baseRevisionId: null, ownerKind: "task", ownerId: task.id, key: "what-i-found", title: "What I found", body: "Two facts and a guess." },
      boundAgent(agent.apiKey.token, run.id),
    );
    const handed = await ctx.request("POST", `/api/v1/agents/me/artifacts`, { title: "What I found", documentId: (await written.json()).id }, boundAgent(agent.apiKey.token, run.id));
    const { id } = await handed.json();

    const one = await (await ctx.request("GET", `${base()}/artifacts/${id}`)).json();
    expect(one).toMatchObject({ kind: "document", title: "What I found", preview: "Two facts and a guess." });
    // The gallery and the single read answer the same question, so they must answer it the same way.
    const gallery = await (await ctx.request("GET", `${base()}/artifacts`)).json();
    expect(gallery.items[0].preview).toBe(one.preview);
  });
});

it.each(["attachments", "artifacts"])("discards private staging when authority expires before saving %s", async action => {
  const agent = await hireAgent(ctx, companyId, { name: "Counter", role: "researcher" });
  const task = await createTask(ctx, companyId, { title: "Warehouse count", assignee: { kind: "agent", id: agent.id } });
  const run = await startRun(ctx, companyId, agent.id, task.id);
  const own = agentWorkDir({ instanceDir, companyId, taskId: task.id });
  await mkdir(own, { recursive: true });
  await writeFile(join(own, "count.txt"), "17");
  const stage = ctx.services.attachments.stageUpload;
  const hook = vi.spyOn(ctx.services.attachments, "stageUpload").mockImplementationOnce(async (...args) => {
    const file = await stage(...args);
    await ctx.services.tasks.patch(companyId, task.id, { status: "cancelled" }, { kind: "user", id: ctx.operator.id });
    return file;
  });
  try {
    const path = action === "attachments" ? `tasks/${task.id}/attachments` : "artifacts";
    const res = await ctx.request("POST", "/api/v1/agents/me/" + path,
      { path: "count.txt", title: "Inventory", comment: "Counted" }, boundAgent(agent.apiKey.token, run.id));
    expect(res.status, await res.clone().text()).toBe(403);
    expect(await ctx.db.$count(assets)).toBe(0);
    expect(await ctx.db.$count(artifacts)).toBe(0);
    expect(await ctx.db.$count(taskComments)).toBe(0);
    expect(await readdir(join(instanceDir, "assets", companyId))).toEqual([]);
  } finally { hook.mockRestore(); }
});

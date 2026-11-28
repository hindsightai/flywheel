import { eq } from "drizzle-orm";
import { documents, taskAttachedDocuments } from "@hindsight-os/db";
import type { SourceTrust } from "@hindsight-os/shared";
import { boundAgent, createCompany, createTask, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

type Hired = { id: string; apiKey: { token: string } };

let ctx: TestContext;
let companyId: string;
let lead: Hired;
let writer: Hired;
let task: { id: string };
let asLead: Record<string, string>;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  lead = (await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" })) as Hired;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })) as Hired;
  await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${lead.id}/trust`, { canAssignTasks: true });
  task = await createTask(ctx, companyId, { title: "Plan the pages", assignee: { kind: "agent", id: lead.id } });
  asLead = boundAgent(lead.apiKey.token, (await startRun(ctx, companyId, lead.id, task.id)).id);
});
afterAll(() => ctx.close());

const operator = () => ({ kind: "user" as const, id: ctx.operator.id });
const aDocument = (key: string, body: string, owner: { ownerKind: "company" | "task" | "agent"; ownerId: string } = { ownerKind: "company", ownerId: companyId }) => ctx.services.documents.create(companyId, { ...owner, key, title: `Title of ${key}`, body }, operator());
const createAsLead = (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Write the page", assigneeAgentId: writer.id, ...body }, asLead);
const patch = (taskId: string, body: Record<string, unknown>, headers?: Record<string, string>) => ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${taskId}`, body, headers);
const attachedOf = async (taskId: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json()) as { attachedDocuments: Array<{ id: string; chars: number; addedBy: unknown }> }).attachedDocuments;
const errorOf = async (res: Response) => ((await res.json()) as { error: { message: string; details: Record<string, unknown> } }).error;
const quarantinedBy = (agentId: string): SourceTrust => ({ state: "quarantined", sourceAgentId: agentId, sourceRunId: null, promotedBy: null, promotedAt: null });

describe("the maker of a task attaches documents", () => {
  it("create_task attaches the documents in the order of the call, and answers with their count and characters", async () => {
    const [guide, facts] = [await aDocument("style-guide", "a".repeat(300)), await aDocument("fact-sheet", "b".repeat(200))];
    const res = await createAsLead({ documentIds: [facts.id, guide.id] });
    expect(res.status, await res.clone().text()).toBe(201);
    const created = (await res.json()) as { id: string; attached: unknown };
    expect(created.attached).toEqual({ count: 2, chars: 500 });
    const by = { kind: "agent", id: lead.id };
    expect(await attachedOf(created.id)).toEqual([
      { id: facts.id, key: "fact-sheet", title: "Title of fact-sheet", chars: 200, changedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), addedBy: by },
      { id: guide.id, key: "style-guide", title: "Title of style-guide", chars: 300, changedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), addedBy: by },
    ]);
  });

  it("a task with no documentIds has no attached document", async () => {
    const created = (await (await createAsLead({})).json()) as { id: string; attached: unknown };
    expect(created.attached).toEqual({ count: 0, chars: 0 });
    expect(await attachedOf(created.id)).toEqual([]);
  });

  it("refuses a document that the maker may not read, with a 422 that gives the id, and creates no task", async () => {
    const hidden = await aDocument("notes", "The hidden words.");
    await ctx.db.update(documents).set({ sourceTrust: quarantinedBy(writer.id) }).where(eq(documents.id, hidden.id));
    const res = await createAsLead({ title: "A task with a hidden document", documentIds: [hidden.id] });
    expect(res.status).toBe(422);
    const error = await errorOf(res);
    expect(error.message).toContain(hidden.id);
    expect(error.details).toMatchObject({ field: "documentIds", documentId: hidden.id });
    const all = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks`)).json()) as { items: Array<{ title: string }> };
    expect(all.items.some((item) => item.title === "A task with a hidden document")).toBe(false);
  });

  it("takes a document that the maker wrote under review", async () => {
    const own = await aDocument("notes", "My own words.");
    await ctx.db.update(documents).set({ sourceTrust: quarantinedBy(lead.id) }).where(eq(documents.id, own.id));
    expect((await createAsLead({ documentIds: [own.id] })).status).toBe(201);
  });

  it("refuses a document of another organization and a document of an agent, with a 422 that gives the id", async () => {
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await ctx.services.documents.create(other.id, { ownerKind: "company", ownerId: other.id, key: "guide", title: "Guide", body: "x" }, operator());
    const charter = await aDocument("habits", "x", { ownerKind: "agent", ownerId: writer.id });
    for (const id of [foreign.id, charter.id]) {
      const res = await createAsLead({ documentIds: [id] });
      expect(res.status).toBe(422);
      expect((await errorOf(res)).details).toMatchObject({ documentId: id });
    }
  });

  it("takes a document of another task", async () => {
    const draft = await aDocument("draft", "The first line.", { ownerKind: "task", ownerId: task.id });
    const created = (await (await createAsLead({ documentIds: [draft.id] })).json()) as { id: string };
    expect((await attachedOf(created.id)).map((doc) => doc.id)).toEqual([draft.id]);
  });

  it("a deleted document leaves the list", async () => {
    const [guide, facts] = [await aDocument("style-guide", "a"), await aDocument("fact-sheet", "b")];
    const created = (await (await createAsLead({ documentIds: [guide.id, facts.id] })).json()) as { id: string };
    expect((await ctx.request("DELETE", `/api/v1/companies/${companyId}/documents/${guide.id}`)).status).toBe(204);
    expect((await attachedOf(created.id)).map((doc) => doc.id)).toEqual([facts.id]);
  });

  it("refuses more than 20 documents", async () => {
    expect((await createAsLead({ documentIds: Array.from({ length: 21 }, () => task.id) })).status).toBe(400);
  });
});

describe("a change of the attached documents of a task", () => {
  async function aTaskOfTheWriter(documentIds: string[]) {
    const created = (await (await createAsLead({ documentIds })).json()) as { id: string };
    return { id: created.id, asWriter: boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, created.id)).id) };
  }

  it("update_task replaces the list, and a document that stays keeps who attached it", async () => {
    const [guide, facts, map] = [await aDocument("style-guide", "a".repeat(30)), await aDocument("fact-sheet", "b".repeat(20)), await aDocument("link-map", "c".repeat(10))];
    const made = await aTaskOfTheWriter([guide.id, facts.id]);
    const res = await patch(made.id, { documentIds: [map.id, guide.id] }, made.asWriter);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as { attached: unknown }).attached).toEqual({ count: 2, chars: 40 });
    expect((await attachedOf(made.id)).map((doc) => [doc.id, doc.addedBy])).toEqual([
      [map.id, { kind: "agent", id: writer.id }],
      [guide.id, { kind: "agent", id: lead.id }],
    ]);
  });

  it("an empty list attaches none, and a change with no documentIds keeps the list", async () => {
    const guide = await aDocument("style-guide", "a");
    const made = await aTaskOfTheWriter([guide.id]);
    expect((await patch(made.id, { priority: 2 }, made.asWriter)).status).toBe(200);
    expect(await attachedOf(made.id)).toHaveLength(1);
    expect((await patch(made.id, { documentIds: [] }, made.asWriter)).status).toBe(200);
    expect(await attachedOf(made.id)).toEqual([]);
  });

  it("keeps a document that the worker may not read, and refuses a new one", async () => {
    const [guide, notes] = [await aDocument("style-guide", "a"), await aDocument("notes", "b")];
    const made = await aTaskOfTheWriter([guide.id]);
    await ctx.db.update(documents).set({ sourceTrust: quarantinedBy(lead.id) }).where(eq(documents.id, guide.id));
    await ctx.db.update(documents).set({ sourceTrust: quarantinedBy(lead.id) }).where(eq(documents.id, notes.id));
    expect((await patch(made.id, { documentIds: [guide.id] }, made.asWriter)).status).toBe(200);
    const refused = await patch(made.id, { documentIds: [guide.id, notes.id] }, made.asWriter);
    expect(refused.status).toBe(422);
    expect((await errorOf(refused)).details).toMatchObject({ documentId: notes.id });
    expect((await attachedOf(made.id)).map((doc) => doc.id)).toEqual([guide.id]);
  });

  it("refuses an agent that did not file the task and does not hold it", async () => {
    const guide = await aDocument("style-guide", "a");
    const made = await aTaskOfTheWriter([]);
    const reader = (await hireAgent(ctx, companyId, { name: "Reader", title: "Reader" })) as Hired;
    const asReader = boundAgent(reader.apiKey.token, (await startRun(ctx, companyId, reader.id, null)).id);
    expect((await patch(made.id, { documentIds: [guide.id] }, asReader)).status).toBe(403);
    expect(await attachedOf(made.id)).toEqual([]);
  });

  it("a person attaches documents when the person creates and changes a task", async () => {
    const [guide, facts] = [await aDocument("style-guide", "a".repeat(30)), await aDocument("fact-sheet", "b".repeat(20))];
    const created = (await createTask(ctx, companyId, { title: "Write the page", documentIds: [guide.id] })) as { id: string; attached: unknown };
    expect(created.attached).toEqual({ count: 1, chars: 30 });
    expect((await patch(created.id, { documentIds: [guide.id, facts.id] })).status).toBe(200);
    expect((await attachedOf(created.id)).map((doc) => [doc.id, doc.addedBy])).toEqual([guide.id, facts.id].map((id) => [id, operator()]));
    const rows = await ctx.db.select({ position: taskAttachedDocuments.position }).from(taskAttachedDocuments).where(eq(taskAttachedDocuments.taskId, created.id));
    expect(rows.map((row) => row.position).sort()).toEqual([0, 1]);
  });
});

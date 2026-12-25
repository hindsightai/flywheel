import { eq } from "drizzle-orm";
import { newId, runs, tasks } from "@hindsightai/db";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let agentId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })).id;
});
afterAll(() => ctx.close());

const mk = async (taskId: string | null, status: "queued" | "running" | "completed") => {
  const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId, wakeId: null, invocationSource: "manual", harness: "fake" });
  if (status !== "queued") await ctx.runtime.runs.start(run.id);
  if (status === "completed") await ctx.runtime.runs.finish(run.id, { status: "completed", exitCode: 0, signal: null, usage: null, costCents: 0, summary: null, outcome: "advanced", effects: null, failureCode: null, failureMessage: null, result: {} });
  return run;
};

describe("run routes", () => {
  it("lists company runs newest first with filters and a cursor", async () => {
    const task = await createTask(ctx, companyId, { title: "T" });
    const a = await mk(task.id, "completed");
    const b = await mk(null, "running");
    const c = await mk(task.id, "queued");
    const all = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?limit=2`)).json();
    expect(all.items.map((r: { id: string }) => r.id)).toEqual([c.id, b.id]);
    const next = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?limit=2&cursor=${all.nextCursor}`)).json();
    expect(next.items.map((r: { id: string }) => r.id)).toEqual([a.id]);
    const byTask = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${task.id}&status=completed`)).json();
    expect(byTask.items.map((r: { id: string }) => r.id)).toEqual([a.id]);
    const forTask = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/runs`)).json();
    expect(forTask.items.map((r: { id: string }) => r.id)).toEqual([c.id, a.id]);
  });

  it("lists the runs created between from and to, each with its task and whether a routine made the task", async () => {
    const task = (await createTask(ctx, companyId, { title: "Daily digest" })) as { id: string; identifier: string };
    await ctx.db.update(tasks).set({ routineRunId: newId() }).where(eq(tasks.id, task.id));
    const early = await mk(null, "completed");
    const inside = await mk(task.id, "completed");
    const late = await mk(null, "completed");
    const at = async (id: string, iso: string) => ctx.db.update(runs).set({ createdAt: new Date(iso) }).where(eq(runs.id, id));
    await at(early.id, "2026-10-20T10:00:00.000Z");
    await at(inside.id, "2026-10-21T10:00:00.000Z");
    await at(late.id, "2026-10-23T10:00:00.000Z");
    const body = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?from=2026-10-21T00:00:00.000Z&to=2026-10-22T00:00:00.000Z`)).json();
    expect(body.items.map((r: { id: string }) => r.id)).toEqual([inside.id]);
    expect(body.items[0].task).toEqual({ id: task.id, identifier: task.identifier, title: "Daily digest", fromRoutine: true });
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/runs?from=yesterday`)).status).toBe(400);
  });

  it("live runs are queued and running runs with their agent and task", async () => {
    const task = await createTask(ctx, companyId, { title: "T" });
    await mk(task.id, "completed");
    const live = await mk(task.id, "running");
    const body = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ run: { id: live.id, status: "running" }, agent: { name: "Writer" }, task: { identifier: task.identifier } });
  });

  it("cancel marks a queued run cancelled and answers 409 for a finished one", async () => {
    const run = await mk(null, "queued");
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${run.id}/cancel`);
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("cancelled");
    const done = await mk(null, "completed");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${done.id}/cancel`)).status).toBe(409);
  });

  it("a run from another company is not found", async () => {
    const run = await mk(null, "queued");
    const other = await createCompany(ctx, { name: "N", slug: "northwind" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/runs/${run.id}`)).status).toBe(404);
  });
});

/**
 * Run six, fault 2. A run belongs to one task, but it can change others: the Writer's run on the parent moves a card,
 * and a timer run with no task signs one off. The card's page asks for those runs, each with its own task and what it
 * did on the card.
 */
describe("the runs that worked on a task from elsewhere", () => {
  const auth = (token: string, runId: string) => ({ authorization: `Bearer ${token}`, "x-flywheel-run-id": runId });

  it("lists the runs on other tasks and the runs with no task that changed it, with their own task and the changes", async () => {
    const writer = await hireAgent(ctx, companyId, { name: "Scribe", title: "Writer" });
    const analyst = await hireAgent(ctx, companyId, { name: "Analyst", title: "Analyst" });
    const parent = (await createTask(ctx, companyId, { assignee: { kind: "agent", id: writer.id }, title: "Write the first cards" })) as { id: string; identifier: string };
    const card = (await createTask(ctx, companyId, { assignee: { kind: "agent", id: writer.id }, title: "Mem0" })) as { id: string; identifier: string };
    const onParent = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: parent.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(onParent.id);
    const timer = await ctx.runtime.runs.create(null, { companyId, agentId: analyst.id, taskId: null, wakeId: null, invocationSource: "timer", harness: "fake" });
    await ctx.runtime.runs.start(timer.id);
    const onCard = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: card.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(onCard.id);

    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${card.id}/comments`, { body: "Draft is up." }, auth(writer.apiKey.token, onParent.id))).status).toBe(201);
    const doc = await ctx.request("POST", `/api/v1/agents/me/documents`, { baseRevisionId: null, ownerKind: "task", ownerId: card.id, key: "source-check", title: "Source check", body: "Read on 2026-11-01." }, auth(writer.apiKey.token, onParent.id));
    expect(doc.status).toBe(200);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${card.id}/comments`, { body: "Signed off." }, auth(analyst.apiKey.token, timer.id))).status).toBe(201);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${card.id}/comments`, { body: "Own run." }, auth(writer.apiKey.token, onCard.id))).status).toBe(201);
    // A comment on the parent is no change to the card.
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${parent.id}/comments`, { body: "Filed." }, auth(writer.apiKey.token, onParent.id))).status).toBe(201);

    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${card.id}/runs/elsewhere`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { id: string; task: { identifier: string } | null; changes: { kind: string; at: string }[] }[] };
    expect(body.items.map((run) => run.id)).toEqual([timer.id, onParent.id]);
    expect(body.items[0]!.task).toBeNull();
    expect(body.items[0]!.changes.map((change) => change.kind)).toEqual(["commented"]);
    expect(body.items[1]!.task).toMatchObject({ id: parent.id, identifier: parent.identifier });
    expect(body.items[1]!.changes.map((change) => change.kind).sort()).toEqual(["commented", "document_revised"]);
    // The card's own runs stay on the old list.
    const own = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${card.id}/runs`)).json();
    expect(own.items.map((run: { id: string }) => run.id)).toEqual([onCard.id]);
  });

  it("answers 404 for a task of another company", async () => {
    const other = await createCompany(ctx, { name: "N", slug: "northwind" });
    const task = await createTask(ctx, companyId, { title: "T" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/tasks/${task.id}/runs/elsewhere`)).status).toBe(404);
  });
});

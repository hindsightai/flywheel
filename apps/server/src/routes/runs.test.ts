import { createCompany, createTask, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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

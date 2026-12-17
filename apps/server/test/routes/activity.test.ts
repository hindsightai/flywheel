import { listActivityForTask } from "../../src/repos/task-activity";
import { createCompany, createTask, hireAgent, UNKNOWN_ID } from "../support/fixtures";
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

const done = { exitCode: 0, signal: null, usage: null, summary: null, effects: null, failureCode: null, failureMessage: null, result: {} };

describe("GET .../activity", () => {
  it("records the assignment before the status change when sending work back", async () => {
    const reworker = await hireAgent(ctx, companyId, { name: "Editor", title: "Editor" });
    const task = await createTask(ctx, companyId, { title: "Edit the script", assignee: { kind: "agent", id: agentId }, status: "in_review" });
    await ctx.db.transaction((tx) => ctx.services.tasks.reworkWithin(tx, companyId, task.id, reworker.id, { kind: "user", id: ctx.operator.id }));
    const events = await listActivityForTask(ctx.db, companyId, task.id);
    expect(events.slice(-2).map(({ kind, data }) => ({ kind, data }))).toMatchObject([
      { kind: "assigned", data: { after: { id: reworker.id } } },
      { kind: "status_changed", data: { before: "in_review", after: "todo" } },
    ]);
  });

  it("answers the 20 newest runs, today's run, failure, and cost counts, and the activity feed; 404 for an unknown company", async () => {
    const task = await createTask(ctx, companyId, { title: "Script", assignee: { kind: "agent", id: agentId } });
    const create = () => ctx.runtime.runs.create(null, { companyId, agentId, taskId: task.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    const completed = await create();
    await ctx.runtime.runs.start(completed.id);
    await ctx.runtime.runs.finish(completed.id, { ...done, status: "completed", outcome: "advanced", costCents: 3 });
    const failed = await create();
    await ctx.runtime.runs.start(failed.id);
    await ctx.runtime.runs.finish(failed.id, { ...done, status: "failed", outcome: "failed", costCents: 2, failureCode: "transient_upstream", failureMessage: "boom" });
    // Queued runs have not started: they are listed but not counted as today's runs.
    const queued: string[] = [];
    for (let i = 0; i < 19; i++) queued.push((await create()).id);

    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/activity`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.runs).toHaveLength(20);
    expect(body.runs[0].id).toBe(queued[queued.length - 1]);
    expect(body.runs.map((r: { id: string }) => r.id)).not.toContain(completed.id);
    expect(body.today).toEqual({ runs: 2, costCents: 5, failed: 1 });
    expect(body.feed[0]).toMatchObject({ activity: { kind: "run_finished", taskId: task.id, data: { runId: failed.id, status: "failed" } }, task: { id: task.id, identifier: task.identifier } });
    expect(body.feed.some((item: { activity: { kind: string } }) => item.activity.kind === "run_started")).toBe(true);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/activity`)).status).toBe(404);
  });
});

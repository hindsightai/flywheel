import { MANAGER_MONTHLY_BUDGET_CENTS } from "@hindsight-os/shared";
import { createCompany, createTask, hireAgent, UNKNOWN_ID } from "../test/fixtures";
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
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const overview = async () => (await ctx.request("GET", `${base()}/overview`)).json();

describe("GET .../overview", () => {
  it("counts agents and tasks by status with a zero for every status and takes awaitingYou from the inbox", async () => {
    await hireAgent(ctx, companyId, { name: "Active", title: "T" });
    const paused = await hireAgent(ctx, companyId, { name: "Paused", title: "T" });
    await ctx.request("POST", `${base()}/agents/${paused.id}/pause`);
    const gone = await hireAgent(ctx, companyId, { name: "Gone", title: "T" });
    await ctx.request("POST", `${base()}/agents/${gone.id}/retire`);
    await createTask(ctx, companyId, { title: "a", status: "todo" });
    await createTask(ctx, companyId, { title: "b", status: "todo" });
    await createTask(ctx, companyId, { title: "c", status: "in_review" });
    await createTask(ctx, companyId, { title: "d", status: "done", assignee: { kind: "user", id: ctx.operator.id } });
    const res = await ctx.request("GET", `${base()}/overview`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.agentsByStatus).toEqual({ active: 1, paused: 1, retired: 1, pending_approval: 0 });
    expect(body.tasksByStatus).toEqual({ triage: 0, backlog: 0, todo: 2, in_progress: 0, in_review: 1, blocked: 0, done: 1, cancelled: 0 });
    expect(body.awaitingYou).toBe(1);
  });

  it("returns the 20 most recent activity rows newest first with the task summary, comments included", async () => {
    const task = await createTask(ctx, companyId, { title: "Script" });
    for (let i = 0; i < 21; i++) await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { priority: (i % 2) + 1 });
    const comment = await (await ctx.request("POST", `${base()}/tasks/${task.id}/comments`, { body: "hi" })).json();
    const body = await overview();
    expect(body.recentActivity).toHaveLength(20);
    expect(body.recentActivity[0].activity).toMatchObject({ kind: "commented", data: { commentId: comment.id }, actor: { kind: "user", id: ctx.operator.id } });
    expect(body.recentActivity[0].task).toEqual({ id: task.id, identifier: task.identifier, title: "Script", status: "todo", priority: 1, assignee: null, blockedReason: null });
    expect(body.recentActivity.every((item: { activity: { taskId: string } }) => item.activity.taskId === task.id)).toBe(true);
    expect(body.recentActivity.some((item: { activity: { kind: string } }) => item.activity.kind === "created")).toBe(false);
  });

  it("is all zeros for a fresh company and 404 for an unknown one", async () => {
    expect(await overview()).toEqual({
      agentsByStatus: { active: 0, paused: 0, retired: 0, pending_approval: 0 },
      tasksByStatus: { triage: 0, backlog: 0, todo: 0, in_progress: 0, in_review: 0, blocked: 0, done: 0, cancelled: 0 },
      awaitingYou: 0,
      recentActivity: [],
      running: 0,
      errored: 0,
      pendingApprovals: 0,
      spendMonthCents: 0,
      // Nothing ran, so nothing was left out of that figure and no plan paid for anything: the tile has nothing extra to say.
      unpricedRunsMonth: 0,
      includedRunsMonth: 0,
      // Every company is created with a month budget, so the tile has a ceiling from the first second.
      budgetMonthCents: MANAGER_MONTHLY_BUDGET_CENTS,
      recentRuns: [],
      moreRuns: 0,
    });
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/overview`)).status).toBe(404);
  });

  /** P9 W3: the strip of who did what, the sub-lines under the tiles, the month's spend against the company's policy. */
  it("carries the latest runs with their agent and task, the month's spend, and the company's monthly budget", async () => {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: { kind: "agent", id: writer.id }, status: "todo" });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    await ctx.request("PUT", `${base()}/budgets`, { scopeKind: "company", scopeId: companyId, windowKind: "month", amountCents: 50_000 });
    const body = await overview();
    expect(body.recentRuns).toHaveLength(1);
    expect(body.recentRuns[0]).toMatchObject({ run: { status: "completed", agentId: writer.id }, agent: { id: writer.id, name: "Writer" }, task: { id: t.id, identifier: t.identifier } });
    expect(body.moreRuns).toBe(0);
    expect(body.running).toBe(0);
    expect(body.budgetMonthCents).toBe(50_000);
    expect(typeof body.spendMonthCents).toBe("number");
  });

  it("buckets finished runs and created tasks by UTC day for the charts, every day present", async () => {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
    await createTask(ctx, companyId, { title: "Hook", assignee: { kind: "agent", id: writer.id }, status: "todo" });
    await createTask(ctx, companyId, { title: "Done already", status: "done" });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const res = await ctx.request("GET", `${base()}/overview/series?days=3`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.days).toHaveLength(3);
    const today = new Date().toISOString().slice(0, 10);
    expect(body.days[2].date).toBe(today);
    expect(body.days[2].runs).toEqual({ completed: 1, failed: 0, cancelled: 0 });
    expect(body.days[2].successRate).toBe(1);
    // Two tasks created today: the one the writer finished (now done, or wherever the fake left it) and the one created done.
    const tasksToday = Object.values(body.days[2].tasks as Record<string, number>).reduce((a, b) => a + b, 0);
    expect(tasksToday).toBe(2);
    expect(body.days[2].tasks.done).toBeGreaterThanOrEqual(1);
    expect(body.days[0].runs).toEqual({ completed: 0, failed: 0, cancelled: 0 });
    expect(body.days[0].successRate).toBeNull();
    expect((await ctx.request("GET", `${base()}/overview/series?days=0`)).status).toBe(400);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/overview/series`)).status).toBe(404);
  });
});

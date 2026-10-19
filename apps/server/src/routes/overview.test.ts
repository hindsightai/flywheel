import { eq } from "drizzle-orm";
import { agents } from "@hindsight-os/db";
import { createCompany, createTask, hireAgent, UNKNOWN_ID } from "../test/fixtures";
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
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const overview = async () => (await ctx.request("GET", `${base()}/overview`)).json();

describe("GET .../overview", () => {
  it("counts agents and tasks by status with a zero for every status and takes awaitingYou from the inbox", async () => {
    await hireAgent(ctx, companyId, { name: "Active", title: "T" });
    // Pausing goes through POST .../pause (Task 4); until then the row is set directly.
    const paused = await hireAgent(ctx, companyId, { name: "Paused", title: "T" });
    await ctx.db.update(agents).set({ status: "paused" }).where(eq(agents.id, paused.id));
    const gone = await hireAgent(ctx, companyId, { name: "Gone", title: "T" });
    await ctx.request("POST", `${base()}/agents/${gone.id}/retire`);
    await createTask(ctx, companyId, { title: "a", status: "todo" });
    await createTask(ctx, companyId, { title: "b", status: "todo" });
    await createTask(ctx, companyId, { title: "c", status: "in_review" });
    await createTask(ctx, companyId, { title: "d", status: "done", assignee: { kind: "user", id: ctx.operator.id } });
    const res = await ctx.request("GET", `${base()}/overview`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.agentsByStatus).toEqual({ active: 1, paused: 1, retired: 1 });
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
      agentsByStatus: { active: 0, paused: 0, retired: 0 },
      tasksByStatus: { triage: 0, backlog: 0, todo: 0, in_progress: 0, in_review: 0, blocked: 0, done: 0, cancelled: 0 },
      awaitingYou: 0,
      recentActivity: [],
    });
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/overview`)).status).toBe(404);
  });
});

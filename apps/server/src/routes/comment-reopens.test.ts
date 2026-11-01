import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, tasks } from "@hindsight-os/db";
import { createCompany, createTask, finishRun, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * A person's comment on a closed task opens it again and wakes the agent.
 *
 * Run five: a comment on the done task BATTLE-7 woke nobody. The comment box says "say what you want done".
 * Paperclip opened its done task again on the same kind of comment. An agent's own comment opens nothing.
 */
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

const comment = (taskId: string, body: string, headers?: Record<string, string>) => ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${taskId}/comments`, { body }, headers);
const close = (taskId: string, status: "done" | "cancelled" = "done") => ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${taskId}`, { status });
const statusOf = async (taskId: string) => (await ctx.db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId)))[0]?.status;
const wakesOn = (agentId: string, taskId: string) => ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, agentId), eq(agentWakeupRequests.taskId, taskId))).orderBy(agentWakeupRequests.createdAt);

describe("a person's comment on a closed task", () => {
  it("opens a done task again and wakes its assignee with the comment", async () => {
    const analyst = await hireAgent(ctx, companyId, { name: "Analyst", title: "Analyst" });
    const task = await createTask(ctx, companyId, { title: "Write the mission", assignee: { kind: "agent", id: analyst.id }, status: "todo" });
    expect((await close(task.id)).status).toBe(200);
    const before = (await wakesOn(analyst.id, task.id)).length;
    const res = await comment(task.id, "Track Mem0, Zep and Letta. Rewrite the mission.");
    expect(res.status).toBe(201);
    const { id: commentId } = (await res.json()) as { id: string };
    expect(await statusOf(task.id)).toBe("todo");
    const wakes = await wakesOn(analyst.id, task.id);
    expect(wakes).toHaveLength(before + 1);
    expect(wakes.at(-1)).toMatchObject({ reason: "reopened", payload: { commentIds: [commentId] } });
  });

  it("opens a cancelled task again", async () => {
    const analyst = await hireAgent(ctx, companyId, { name: "Analyst", title: "Analyst" });
    const task = await createTask(ctx, companyId, { title: "Check the price", assignee: { kind: "agent", id: analyst.id }, status: "todo" });
    expect((await close(task.id, "cancelled")).status).toBe(200);
    expect((await comment(task.id, "Do it after all.")).status).toBe(201);
    expect(await statusOf(task.id)).toBe("todo");
    expect((await wakesOn(analyst.id, task.id)).at(-1)?.reason).toBe("reopened");
  });

  it("wakes the agent that last worked a task with no assignee", async () => {
    const watcher = await hireAgent(ctx, companyId, { name: "Watcher", title: "Watcher" });
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "Read the pages", status: "todo" });
    await finishRun(ctx, (await startRun(ctx, companyId, watcher.id, task.id)).id);
    await finishRun(ctx, (await startRun(ctx, companyId, writer.id, task.id)).id);
    expect((await close(task.id)).status).toBe(200);
    expect((await comment(task.id, "Read the Letta pricing page again.")).status).toBe(201);
    expect(await statusOf(task.id)).toBe("todo");
    expect((await wakesOn(writer.id, task.id)).at(-1)?.reason).toBe("reopened");
    expect(await wakesOn(watcher.id, task.id)).toHaveLength(0);
  });

  it("stays closed on the comment of an agent", async () => {
    const analyst = await hireAgent(ctx, companyId, { name: "Analyst", title: "Analyst" });
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "Write the mission", assignee: { kind: "agent", id: analyst.id }, status: "todo" });
    expect((await close(task.id)).status).toBe(200);
    const before = (await wakesOn(analyst.id, task.id)).length;
    expect((await comment(task.id, "Noted.", { authorization: `Bearer ${writer.apiKey.token}` })).status).toBe(201);
    expect((await comment(task.id, "Done.", { authorization: `Bearer ${analyst.apiKey.token}` })).status).toBe(201);
    expect(await statusOf(task.id)).toBe("done");
    expect(await wakesOn(analyst.id, task.id)).toHaveLength(before);
  });
});

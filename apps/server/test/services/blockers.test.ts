import { and, eq } from "drizzle-orm";
import { newId, taskBlockers } from "@hindsight-os/db";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { createBlockerService } from "../../src/services/blockers";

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

describe("blockers", () => {
  it.each(["done", "cancelled"] as const)("resolves outstanding blockers when a task becomes %s", async (status) => {
    const task = await createTask(ctx, companyId, { title: "Write" });
    const blockers = createBlockerService({ db: ctx.db });
    const stall = { companyId, taskId: task.id, cause: "tool_approval_pending" as const, params: {} };
    await blockers.block(null, stall);
    // Older data can contain more than one unresolved record on the same task.
    await ctx.db.insert(taskBlockers).values({ ...stall, id: newId() });
    const response = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { status });
    expect(response.status).toBe(200);
    expect((await response.json()).blockedReason).toBeNull();
    // A late run effect racing with the transition must leave the finished task closed.
    await blockers.block(null, stall);
    const history = (await blockers.history(companyId, task.id)).items;
    expect(history).toHaveLength(2);
    expect(history.every((row) => row.resolvedAt !== null && row.resolvedBy !== null)).toBe(true);
  });

  it("sets the reason on the task, opens a blocker row, and writes a blocked activity", async () => {
    const task = await createTask(ctx, companyId, { title: "Write" });
    const blockers = createBlockerService({ db: ctx.db });
    await blockers.block(ctx.db, { companyId, taskId: task.id, cause: "dependency", params: { blocker: "ACME-9" } });
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(detail.blockedReason).toMatchObject({ code: "dependency", params: { blocker: "ACME-9" } });
    expect(typeof detail.blockedReason.since).toBe("string");
    const rows = await ctx.db.select().from(taskBlockers).where(and(eq(taskBlockers.taskId, task.id), eq(taskBlockers.cause, "dependency")));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.resolvedAt).toBeNull();
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();
    expect(thread.items.at(-1)).toMatchObject({ type: "activity", activity: { kind: "blocked", data: { code: "dependency" } } });
  });

  it("replaces a different cause (superseded) and keeps the same cause's since timestamp", async () => {
    const task = await createTask(ctx, companyId, { title: "Write" });
    const blockers = createBlockerService({ db: ctx.db });
    await blockers.block(ctx.db, { companyId, taskId: task.id, cause: "slot_full", params: {} });
    const first = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason;
    await blockers.block(ctx.db, { companyId, taskId: task.id, cause: "slot_full", params: { agent: "Writer" } });
    const again = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason;
    expect(again.since).toBe(first.since);
    expect(again.params).toEqual({ agent: "Writer" });
    await blockers.block(ctx.db, { companyId, taskId: task.id, cause: "deferred", params: {} });
    const rows = await ctx.db.select().from(taskBlockers).where(eq(taskBlockers.taskId, task.id)).orderBy(taskBlockers.since);
    expect(rows.map((r) => [r.cause, r.resolvedBy])).toEqual([
      ["slot_full", "superseded"],
      ["deferred", null],
    ]);
  });

  it("clears the reason, resolves the open row, and writes unblocked; clearing twice is a no-op", async () => {
    const task = await createTask(ctx, companyId, { title: "Write" });
    const blockers = createBlockerService({ db: ctx.db });
    await blockers.block(ctx.db, { companyId, taskId: task.id, cause: "coalesced", params: {} });
    await blockers.clear(ctx.db, { companyId, taskId: task.id, resolvedBy: "run_advanced" });
    await blockers.clear(ctx.db, { companyId, taskId: task.id, resolvedBy: "run_advanced" });
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(detail.blockedReason).toBeNull();
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();
    expect(thread.items.filter((i: { type: string }) => i.type === "activity").map((i: { activity: { kind: string } }) => i.activity.kind)).toEqual(["created", "blocked", "unblocked"]);
  });

  it("sets and clears an agent-level reason and mirrors it onto the agent's open tasks when asked", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "Write", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    const blockers = createBlockerService({ db: ctx.db });
    await blockers.blockAgent(ctx.db, { companyId, agentId: agent.id, cause: "agent_paused", params: { agent: "Writer" }, mirrorToTasks: true });
    const a = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agent.id}`)).json();
    expect(a.runtime.blockedReason.code).toBe("agent_paused");
    const t = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(t.blockedReason.code).toBe("agent_paused");
    await blockers.clearAgent(ctx.db, { companyId, agentId: agent.id, resolvedBy: "operator" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agent.id}`)).json()).runtime.blockedReason).toBeNull();
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
  });
});

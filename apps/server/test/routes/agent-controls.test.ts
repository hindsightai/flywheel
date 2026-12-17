import { listActivityForTask } from "../../src/repos/task-activity";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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

describe("agent controls", () => {
  it("wakeup enqueues a manual wake and answers 202 with the wake", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/wakeup`, {});
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.wake).toMatchObject({ reason: "manual", status: "pending", taskId: null });
    expect(body.refused).toBeNull();
  });

  /** A wake with no task from the agent page carries the agent's own open task, so the run gets the task's documents. */
  it("wakes the agent on its newest open task when the body names none", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    await createTask(ctx, companyId, { title: "Older", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    const newer = await createTask(ctx, companyId, { title: "Newer", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/wakeup`, {});
    expect(res.status).toBe(202);
    expect(((await res.json()) as { wake: { taskId: string | null } | null }).wake?.taskId).toBe(newer.id);
  });

  /**
   * Wake on a paused agent names no task. Before the wake took the newest open task, its refusal was at
   * organization scope. It stays there: the refusal writes nothing on a task the person did not name.
   */
  it("infers no task when the agent is paused, so its open task gets no refusal", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "Write", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/pause`);
    const before = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/wakeup`, {});
    expect(res.status).toBe(202);
    expect((await res.json()).refused).toMatchObject({ code: "agent_paused" });
    const refused = (await listActivityForTask(ctx.db, companyId, task.id)).filter((row) => row.kind === "wake_refused");
    expect(refused).toHaveLength(0);
    const after = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(after.blockedReason).toEqual(before.blockedReason);
    const wakes = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agent.id}/wakes`)).json();
    expect(wakes.items.filter((w: { reason: string; taskId: string | null }) => w.reason === "manual" && w.taskId === task.id)).toHaveLength(0);
  });

  it("pause refuses wakes with agent_paused on the task, resume lets them through, both are idempotent", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "Write", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/pause`)).status).toBe(200);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/pause`)).status).toBe(200);
    const paused = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agent.id}`)).json();
    expect(paused.status).toBe("paused");
    expect(paused.runtime.blockedReason.code).toBe("agent_paused");
    const wake = await (await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/wakeup`, { taskId: task.id })).json();
    expect(wake.wake).toBeNull();
    expect(wake.refused.code).toBe("agent_paused");
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason.code).toBe("agent_paused");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/resume`)).status).toBe(200);
    const resumed = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agent.id}`)).json();
    expect(resumed.status).toBe("active");
    expect(resumed.runtime.blockedReason).toBeNull();
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
  });

  it("clear-error drops lastError and the agent_error reason, then re-enqueues the agent's open tasks", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "Write", assignee: { kind: "agent", id: agent.id }, status: "in_progress" });
    await ctx.runtime.agents.recordError(companyId, agent.id, "Not logged in", "auth_required");
    const errored = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agent.id}`)).json();
    expect(errored.runtime.lastError).toBe("Not logged in");
    expect(errored.runtime.blockedReason.code).toBe("auth_required");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/clear-error`)).status).toBe(200);
    const cleared = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agent.id}`)).json();
    expect(cleared.runtime.lastError).toBeNull();
    expect(cleared.runtime.blockedReason).toBeNull();
    const wakes = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agent.id}/wakes`)).json();
    expect(wakes.items.some((w: { reason: string; taskId: string }) => w.reason === "manual" && w.taskId === task.id)).toBe(true);
  });

  it("patching the heartbeat policy validates and persists it", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}`, { heartbeat: { intervalSec: 1800, maxDailyRuns: 10 } });
    expect(res.status).toBe(200);
    expect((await res.json()).heartbeat).toMatchObject({ intervalSec: 1800, maxDailyRuns: 10, enabled: false, maxConcurrentRuns: 5 });
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}`, { heartbeat: { maxConcurrentRuns: 0 } })).status).toBe(400);
  });

  it("a partial heartbeat patch leaves the fields it does not name alone", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}`, { heartbeat: { enabled: false, maxDailyRuns: 4 } })).status).toBe(200);
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}`, { heartbeat: { intervalSec: 900 } });
    expect(res.status).toBe(200);
    expect((await res.json()).heartbeat).toMatchObject({ enabled: false, intervalSec: 900, maxDailyRuns: 4 });
  });

  it("a company-scope wake refused for a paused agent answers the sentence even though no task carries it", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/pause`);
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/wakeup`, {});
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.wake).toBeNull();
    expect(body.refused).toMatchObject({ code: "agent_paused", params: { agent: "Writer" } });
    expect(typeof body.refused.since).toBe("string");
  });
});

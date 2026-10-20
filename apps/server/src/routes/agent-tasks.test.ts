import { createCompany, createTask, hireAgent } from "../test/fixtures";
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

const auth = (token: string, runId?: string) => ({ authorization: `Bearer ${token}`, ...(runId ? { "x-hos-run-id": runId } : {}) });

describe("checkout and release", () => {
  it("an agent checks a task out inside its run, becomes the assignee, the task is in_progress; a second agent is refused 409", async () => {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W" });
    const editor = await hireAgent(ctx, companyId, { name: "Editor", title: "E" });
    const task = await createTask(ctx, companyId, { title: "T", status: "todo" });
    const run = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/checkout`, {}, auth(writer.apiKey.token, run.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ taskId: task.id, agentId: writer.id, runId: run.id, forced: false });
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(detail).toMatchObject({ status: "in_progress", assignee: { kind: "agent", id: writer.id }, checkout: { agentId: writer.id } });
    const run2 = await ctx.runtime.runs.create(null, { companyId, agentId: editor.id, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run2.id);
    const denied = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/checkout`, {}, auth(editor.apiKey.token, run2.id));
    expect(denied.status).toBe(409);
    expect((await denied.json()).error.details).toMatchObject({ checkedOutBy: writer.id });
  });

  it("checkout without a run id is 401; release returns the task to todo and drops the assignee unless it is done", async () => {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W" });
    const task = await createTask(ctx, companyId, { title: "T", status: "todo" });
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/checkout`, {}, auth(writer.apiKey.token))).status).toBe(401);
    const run = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: task.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/checkout`, {}, auth(writer.apiKey.token, run.id));
    const released = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/release`, {}, auth(writer.apiKey.token, run.id));
    expect(released.status).toBe(200);
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(detail).toMatchObject({ status: "todo", assignee: null, checkout: null });
  });

  it("a re-checkout by the same agent from a later run takes over the lock's run id; release refuses a task assigned to a person", async () => {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W" });
    const task = await createTask(ctx, companyId, { title: "T", status: "todo" });
    const run1 = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run1.id);
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/checkout`, {}, auth(writer.apiKey.token, run1.id));
    await ctx.runtime.runs.finish(run1.id, { status: "completed", exitCode: 0, signal: null, usage: null, costCents: 0, summary: null, outcome: "advanced", effects: null, failureCode: null, failureMessage: null, result: {} });
    const run2 = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run2.id);
    const again = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/checkout`, {}, auth(writer.apiKey.token, run2.id));
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ agentId: writer.id, runId: run2.id });
    const mine = await createTask(ctx, companyId, { title: "Mine", status: "todo", assignee: { kind: "user", id: ctx.operator.id } });
    const refused = await ctx.request("POST", `/api/v1/agents/me/tasks/${mine.id}/release`, {}, auth(writer.apiKey.token, run2.id));
    expect(refused.status).toBe(409);
  });

  it("the operator force-releases a stuck checkout and writes released activity", async () => {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W" });
    const task = await createTask(ctx, companyId, { title: "T", status: "todo" });
    const run = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: task.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/checkout`, {}, auth(writer.apiKey.token, run.id));
    const forced = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/force-release`, { clearAssignee: true });
    expect(forced.status).toBe(200);
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(detail).toMatchObject({ checkout: null, assignee: null });
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();
    // The run bound to the task writes run_started and todo → in_progress when it starts; the checkout then takes the lock and the assignee.
    expect(thread.items.map((i: { type: string; activity?: { kind: string } }) => i.activity?.kind).filter(Boolean)).toEqual(["created", "run_started", "status_changed", "checked_out", "assigned", "released"]);
    // The run that held the lock is asked to stop once the release has committed.
    const events = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${run.id}/events`)).json();
    expect(events.items.some((e: { kind: string; data: { message?: string } }) => e.kind === "system" && e.data.message === "Cancel requested")).toBe(true);
  });

  it("an agent writes a task document through its own door, authored by the agent, and never through the operator's", async () => {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W" });
    const task = await createTask(ctx, companyId, { title: "T" });
    const run = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: task.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    const res = await ctx.request("POST", "/api/v1/agents/me/documents", { ownerKind: "task", ownerId: task.id, key: "draft", title: "Draft", body: "# v1" }, auth(writer.apiKey.token, run.id));
    expect(res.status).toBe(200);
    expect((await res.json()).currentRevision.author).toEqual({ kind: "agent", id: writer.id });
    // The operator's route knows no run, no claim and no boundary, so the same write with the same key is refused there.
    const throughTheOperatorsDoor = await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "task", ownerId: task.id, title: "Draft 2", body: "# v1" }, auth(writer.apiKey.token, run.id));
    expect(throughTheOperatorsDoor.status).toBe(403);
    expect((await throughTheOperatorsDoor.json()).error.code).toBe("operator_only");
  });
});

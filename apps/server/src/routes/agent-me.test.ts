import { agentApiKeys } from "@hindsight-os/db";
import { generateAgentKey } from "../auth/agent-keys";
import { createCompany, createTask, hireAgent } from "../test/fixtures";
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

describe("the agent's own view", () => {
  it("GET /agents/me answers identity, no run, and the key's claims", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", charter: "# Be brief" });
    const res = await ctx.request("GET", "/api/v1/agents/me", undefined, { authorization: `Bearer ${agent.apiKey.token}` });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: agent.id, companyId, slug: "writer", name: "Writer", charter: "# Be brief", runId: null, taskId: null });
    expect((await (await ctx.request("GET", "/api/v1/agents/me")).json()).error.code).toBe("unauthorized");
  });

  it("GET /agents/me/inbox lists the agent's open assigned tasks with children and blockers, todo and in_progress only", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const me = { kind: "agent", id: agent.id };
    const todo = await createTask(ctx, companyId, { title: "Todo", status: "todo", assignee: me });
    const doing = await createTask(ctx, companyId, { title: "Doing", status: "in_progress", assignee: me });
    await createTask(ctx, companyId, { title: "Child", status: "todo", parentTaskId: doing.id });
    await createTask(ctx, companyId, { title: "Review", status: "in_review", assignee: me });
    await createTask(ctx, companyId, { title: "Backlog", status: "backlog", assignee: me });
    const blocker = await createTask(ctx, companyId, { title: "Blocker", status: "todo" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${blocker.id}/relations`, { relatedTaskId: todo.id, kind: "blocks" });
    const res = await ctx.request("GET", "/api/v1/agents/me/inbox", undefined, { authorization: `Bearer ${agent.apiKey.token}` });
    const body = await res.json();
    expect(body.items.map((i: { task: { title: string }; openChildren: number; openBlockers: string[] }) => [i.task.title, i.openChildren, i.openBlockers])).toEqual([
      ["Doing", 1, []],
      ["Todo", 0, [blocker.identifier]],
    ]);
  });

  it("an agent's comment is attributed to the agent, and an agent cannot write in another company", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "T" });
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "On it." }, { authorization: `Bearer ${agent.apiKey.token}` });
    expect(res.status).toBe(201);
    expect((await res.json()).author).toEqual({ kind: "agent", id: agent.id });
    const other = await createCompany(ctx, { name: "Northwind", slug: "northwind" });
    const otherTask = await createTask(ctx, other.id, { title: "T2" });
    const denied = await ctx.request("POST", `/api/v1/companies/${other.id}/tasks/${otherTask.id}/comments`, { body: "Nope." }, { authorization: `Bearer ${agent.apiKey.token}` });
    expect(denied.status).toBe(403);
  });

  it("a write that names a run id must name a running run of that agent", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "T" });
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Hi" }, { authorization: `Bearer ${agent.apiKey.token}`, "x-hos-run-id": "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50" });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("run_not_active");
    // A malformed id is refused the same way, not passed to Postgres as a uuid.
    const malformed = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Hi" }, { authorization: `Bearer ${agent.apiKey.token}`, "x-hos-run-id": "not-a-run" });
    expect(malformed.status).toBe(403);
    expect((await malformed.json()).error.code).toBe("run_not_active");
  });

  it("a per-run key works only with its run header and a running run; without the header it is 403, never a standing credential", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const generated = generateAgentKey();
    await ctx.db.insert(agentApiKeys).values({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51", companyId, agentId: agent.id, name: "run", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
    const bare = await ctx.request("GET", "/api/v1/agents/me", undefined, { authorization: `Bearer ${generated.token}` });
    expect(bare.status).toBe(403);
    expect((await bare.json()).error.code).toBe("run_not_active");
    const run = await ctx.runtime.runs.create(null, { companyId, agentId: agent.id, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    const bound = await ctx.request("GET", "/api/v1/agents/me", undefined, { authorization: `Bearer ${generated.token}`, "x-hos-run-id": run.id });
    expect(bound.status).toBe(200);
    expect((await bound.json()).runId).toBe(run.id);
  });
});

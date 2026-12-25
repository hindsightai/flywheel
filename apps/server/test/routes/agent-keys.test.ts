import { createCompany, hireAgent, createTask, startRun, finishRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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

describe("agent API keys", () => {
  it("issues a key at hire, returns it once, and never again", async () => {
    const hired = await ctx.request("POST", `/api/v1/companies/${companyId}/agents`, { name: "Writer", title: "Writer" });
    const agent = await hired.json();
    expect(agent.apiKey.token).toMatch(/^flywheel_ak_[0-9a-f]{48}$/);
    expect(agent.apiKey.name).toBe("default");
    const again = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agent.id}`)).json();
    expect(again.apiKey).toBeUndefined();
    const list = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agent.id}/api-keys`)).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ name: "default", keyPrefix: agent.apiKey.token.slice(0, "flywheel_ak_".length + 8), revokedAt: null });
    expect(list.items[0].token).toBeUndefined();
  });

  it("issues more keys, revokes one, and a revoked key no longer authenticates", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const issued = await (await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/api-keys`, { name: "laptop" })).json();
    const okBefore = await ctx.request("GET", "/api/v1/agents/me", undefined, { authorization: `Bearer ${issued.token}` });
    expect(okBefore.status).toBe(200);
    const revoked = await ctx.request("DELETE", `/api/v1/companies/${companyId}/agents/${agent.id}/api-keys/${issued.id}`);
    expect(revoked.status).toBe(204);
    const after = await ctx.request("GET", "/api/v1/agents/me", undefined, { authorization: `Bearer ${issued.token}` });
    expect(after.status).toBe(401);
    expect((await after.json()).error.code).toBe("unauthorized");
  });

  it("rejects a key from another company's agent on company routes", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const other = await createCompany(ctx, { name: "Northwind", slug: "northwind" });
    const res = await ctx.request("GET", `/api/v1/companies/${other.id}/tasks`, undefined, { authorization: `Bearer ${agent.apiKey.token}` });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("forbidden");
  });
});

it.each(["cancel", "reassign"] as const)("rejects a stale authenticated task command after %s and reopen", async (action) => {
  const writer = await hireAgent(ctx, companyId, { name: "Counter", title: "Inventory" });
  const task = await createTask(ctx, companyId, { title: "Reconcile", assignee: { kind: "agent", id: writer.id } });
  const run = await startRun(ctx, companyId, writer.id, task.id);
  const stale = { kind: "agent" as const, id: writer.id, runId: run.id };
  const user = { kind: "user" as const, id: ctx.operator.id };
  await ctx.services.tasks.patch(companyId, task.id, action === "cancel" ? { status: "cancelled" } : { assignee: null }, user);
  await ctx.services.tasks.patch(companyId, task.id, { status: "todo", assignee: { kind: "agent", id: writer.id } }, user);
  await expect(ctx.services.tasks.addComment(companyId, task.id, { body: "late" }, stale)).rejects.toThrow(/active/i);
  await expect(ctx.services.tasks.patch(companyId, task.id, { title: "late" }, stale)).rejects.toThrow(/active/i);
  expect((await ctx.services.tasks.getPlain(companyId, task.id)).title).toBe("Reconcile");
  expect((await finishRun(ctx, run.id)).status).toBe("completed");
});

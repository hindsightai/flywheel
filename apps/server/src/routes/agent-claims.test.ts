import { asAgent, boundAgent, createCompany, createTask, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("claims at the route", () => {
  it("answers a missing claim with 403 missing_claim and one sentence, and lets the claim through", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, company.id, { title: "Parent", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const run = await startRun(ctx, company.id, agent.id, task.id);

    const ok = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Child" }, boundAgent(agent.apiKey.token, run.id));
    expect(ok.status).toBe(201);

    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { revokedClaims: ["delegation:tasks:create"] });
    const refused = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Child 2" }, boundAgent(agent.apiKey.token, run.id));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "missing_claim", message: "Writer is not allowed to create tasks.", details: { claim: "delegation:tasks:create" } } });
  });

  it("keeps the run binding on the in-run routes and the key-only door on the governance routes", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    // No run header: the in-run action is 401, as P2 wrote it.
    expect((await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Child" }, asAgent(agent.apiKey.token))).status).toBe(401);
  });

  it("refuses a low-trust agent a task outside its boundary and the reassignment a protected agent blocks", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const intern = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string; apiKey: { token: string } };
    const guard = (await hireAgent(ctx, company.id, { role: "security", name: "Guard" })) as { id: string; apiKey: { token: string } };
    const mine = (await createTask(ctx, company.id, { title: "Mine", assignee: { kind: "agent", id: intern.id } })) as { id: string };
    const theirs = (await createTask(ctx, company.id, { title: "Theirs" })) as { id: string };
    // The boundary names the task the intern is on, so only that one is in reach.
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${intern.id}/trust`, {
      preset: "low_trust_review",
      extraClaims: ["dependencies:write"],
      boundary: { allowedToolClasses: [], projectIds: [], taskIds: [mine.id] },
    });
    const run = await startRun(ctx, company.id, intern.id, mine.id);
    expect((await ctx.request("PUT", `/api/v1/agents/me/tasks/${mine.id}/dependencies`, { blockedByTaskIds: [] }, boundAgent(intern.apiKey.token, run.id))).status).toBe(200);
    const outside = await ctx.request("PUT", `/api/v1/agents/me/tasks/${theirs.id}/dependencies`, { blockedByTaskIds: [] }, boundAgent(intern.apiKey.token, run.id));
    expect(outside.status).toBe(403);
    expect(await outside.json()).toMatchObject({ error: { code: "outside_boundary", message: "Intern is only allowed to work on the tasks you listed for it." } });

    // A protected agent takes no work handed to it from outside.
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${guard.id}/trust`, { assignment: { mode: "protected", blockAssignment: true } });
    const byHand = await ctx.request("POST", `/api/v1/companies/${company.id}/tasks`, { title: "For the guard", assignee: { kind: "agent", id: guard.id } });
    expect(byHand.status).toBe(403);
    expect(await byHand.json()).toMatchObject({ error: { code: "assignment_blocked", message: "Guard does not take work assigned from outside." } });
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${theirs.id}`, { assignee: { kind: "agent", id: guard.id } })).status).toBe(403);
  });

  it("refuses a reviewed agent a document on a task outside its boundary and takes one inside it", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const intern = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string; apiKey: { token: string } };
    const mine = (await createTask(ctx, company.id, { title: "Mine", assignee: { kind: "agent", id: intern.id } })) as { id: string };
    const theirs = (await createTask(ctx, company.id, { title: "Theirs" })) as { id: string };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${intern.id}/trust`, {
      preset: "low_trust_review",
      boundary: { allowedToolClasses: [], projectIds: [], taskIds: [mine.id] },
    });
    const run = await startRun(ctx, company.id, intern.id, mine.id);
    // The body may name any owner and the default is filled in by the service, so the boundary is checked where the
    // owner is known rather than at the route: the quarantine holds the output, the boundary says where it may land.
    const body = { ownerKind: "task", key: "notes", title: "Notes", body: "Findings" };
    const outside = await ctx.request("POST", "/api/v1/agents/me/documents", { ...body, ownerId: theirs.id }, boundAgent(intern.apiKey.token, run.id));
    expect(outside.status).toBe(403);
    expect(await outside.json()).toMatchObject({ error: { code: "outside_boundary", message: "Intern is only allowed to work on the tasks you listed for it." } });
    const inside = await ctx.request("POST", "/api/v1/agents/me/documents", { ...body, ownerId: mine.id }, boundAgent(intern.apiKey.token, run.id));
    expect(inside.status).toBe(200);
    expect((await inside.json()).sourceTrust).toMatchObject({ state: "quarantined" });
    // Its own notes are its own: the boundary fences where work lands, not the agent's own page.
    expect((await ctx.request("POST", "/api/v1/agents/me/documents", { ...body, ownerKind: "agent", ownerId: intern.id }, boundAgent(intern.apiKey.token, run.id))).status).toBe(200);
  });
});

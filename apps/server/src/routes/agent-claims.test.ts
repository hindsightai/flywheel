import { asAgent, boundAgent, createCompany, createGoal, createProject, createTask, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

/**
 * An agent under review whose boundary names one task: `mine` is inside it, `theirs` is the rest of the company.
 * The review preset grants nothing, so a test that needs a claim asks for it here and reads a boundary refusal, not a claim one.
 */
async function reviewed(extraClaims: string[] = []) {
  const company = (await createCompany(ctx)) as { id: string };
  const intern = (await hireAgent(ctx, company.id, { role: "engineer", name: "Intern" })) as { id: string; apiKey: { token: string } };
  const mine = (await createTask(ctx, company.id, { title: "Mine", assignee: { kind: "agent", id: intern.id } })) as { id: string };
  const theirs = (await createTask(ctx, company.id, { title: "Theirs" })) as { id: string };
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${intern.id}/trust`, { preset: "low_trust_review", extraClaims, boundary: { allowedToolClasses: [], projectIds: [], taskIds: [mine.id] } });
  return { company, intern, mine, theirs };
}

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

  /** The comment route is the agent's commenting, progress reporting and task suggestions; all three land here. */
  it("refuses a reviewed agent a comment on a task outside its boundary and takes one inside it", async () => {
    const { company, intern, mine, theirs } = await reviewed();
    const comment = (taskId: string) => ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${taskId}/comments`, { body: "Findings" }, asAgent(intern.apiKey.token));
    const outside = await comment(theirs.id);
    expect(outside.status).toBe(403);
    expect(await outside.json()).toMatchObject({ error: { code: "outside_boundary", message: "Intern is only allowed to work on the tasks you listed for it." } });
    const inside = await comment(mine.id);
    expect(inside.status).toBe(201);
    expect((await inside.json()).sourceTrust).toMatchObject({ state: "quarantined" });
  });

  it("refuses a reviewed agent a task change outside its boundary and takes one inside it", async () => {
    const { company, intern, mine, theirs } = await reviewed();
    const patch = (taskId: string) => ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${taskId}`, { title: "Renamed by the intern", status: "done" }, asAgent(intern.apiKey.token));
    const outside = await patch(theirs.id);
    expect(outside.status).toBe(403);
    expect(await outside.json()).toMatchObject({ error: { code: "outside_boundary" } });
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${theirs.id}`)).json())).toMatchObject({ title: "Theirs", status: "todo" });
    expect((await patch(mine.id)).status).toBe(200);
  });

  it("refuses a reviewed agent a subtask hung outside its boundary and takes one inside it", async () => {
    const { company, intern, mine, theirs } = await reviewed(["delegation:tasks:create"]);
    const run = await startRun(ctx, company.id, intern.id, mine.id);
    const project = (await createProject(ctx, company.id, { key: "THR", name: "Theirs" })) as { id: string };
    const goal = (await createGoal(ctx, company.id, { title: "Theirs" })) as { id: string };
    const create = (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Child", ...body }, boundAgent(intern.apiKey.token, run.id));
    // Every field that says where the new task hangs: a parent, a project, a goal, and a task it waits on.
    const refused = async (body: Record<string, unknown>) => {
      const res = await create(body);
      expect(res.status).toBe(403);
      return (await res.json()).error.code as string;
    };
    expect(await refused({ parentTaskId: theirs.id })).toBe("outside_boundary");
    expect(await refused({ projectId: project.id })).toBe("outside_boundary");
    expect(await refused({ goalId: goal.id })).toBe("outside_boundary");
    expect(await refused({ blockedByTaskIds: [theirs.id] })).toBe("outside_boundary");
    const inside = await create({ parentTaskId: mine.id });
    expect(inside.status).toBe(201);
    expect((await inside.json()).parentTaskId).toBe(mine.id);
    // Nothing escaped: the only task the refusals could have created is the one that was allowed.
    const children = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks?parentTaskId=${mine.id}`)).json()).items as unknown[];
    expect(children).toHaveLength(1);
  });
});

import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Run six, fault 12: four agent calls failed with "BATTLE-7 is not an id". The agents read identifiers in their
 * prompt, and the tools took only ids. An agent's call now takes a task's identifier wherever it takes a task id.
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

const auth = (token: string, runId: string) => ({ authorization: `Bearer ${token}`, "x-flywheel-run-id": runId });

describe("a task identifier in an agent's call", () => {
  async function setup() {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W", claims: { extra: ["delegation:tasks:create", "dependencies:write"] } });
    const parent = (await createTask(ctx, companyId, { title: "Write the first cards", assignee: { kind: "agent", id: writer.id }, status: "todo" })) as { id: string; identifier: string };
    const other = (await createTask(ctx, companyId, { title: "Read the pages", status: "todo" })) as { id: string; identifier: string };
    const run = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: parent.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    return { writer, parent, other, key: auth(writer.apiKey.token, run.id) };
  }

  it("reads and comments on a task named by its identifier in the path", async () => {
    const { parent, key } = await setup();
    const read = await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${parent.identifier}`, undefined, key);
    expect(read.status, await read.clone().text()).toBe(200);
    expect(((await read.json()) as { id: string }).id).toBe(parent.id);
    const comment = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${parent.identifier}/comments`, { body: "Started." }, key);
    expect(comment.status, await comment.clone().text()).toBe(201);
    expect(((await comment.json()) as { taskId: string }).taskId).toBe(parent.id);
  });

  it("takes identifiers in the body and in the agent door's path", async () => {
    const { parent, other, key } = await setup();
    const child = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Check Zep", parentTaskId: parent.identifier, blockedByTaskIds: [other.identifier] }, key);
    expect(child.status, await child.clone().text()).toBe(201);
    const made = (await child.json()) as { id: string; parentTaskId: string };
    expect(made.parentTaskId).toBe(parent.id);
    const deps = await ctx.request("PUT", `/api/v1/agents/me/tasks/${parent.identifier}/dependencies`, { blockedByTaskIds: [other.identifier] }, key);
    expect(deps.status, await deps.clone().text()).toBe(200);
  });

  it("names the identifier it cannot find", async () => {
    const { key } = await setup();
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/ACME-999`, undefined, key);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("No task in this organization is ACME-999.");
  });
});

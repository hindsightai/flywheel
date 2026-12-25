import { accessRequests, agents, tasks, toolCatalogEntries, newId } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { aGrantedCatalog, createBusinessFunction, createTask, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

it.each([["hindsight", "coding-agent::flywheel"], ["ledger", "coastal-purchasing"]])(
  "requires the research task to use the verified %s resource for its question", async (service, resourceId) => {
    const { agent, company, connection, entries } = await aGrantedCatalog(ctx, ["search_records"], { include: "search_records", withRun: false });
    const team = await createTeam(ctx, company.id, { name: "Research", slug: "research" });
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, agent.id));
    const requestId = newId();
    await ctx.db.insert(accessRequests).values({ id: requestId, account: "Owner's data", purpose: "Research", companyId: company.id,
      teamId: team.id, identity: service, status: "pending", target: { resourceId, name: "Records", operation: "read" },
      lastCheck: null });
    const question = "Which decisions were recorded this week?";
    const task = await createTask(ctx, company.id, { title: "Research decisions", teamId: team.id,
      requiredSource: { requestId, question }, assignee: { kind: "agent", id: agent.id } }) as { id: string };
    const finish = () => ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${task.id}`, { status: "done" });
    expect((await finish()).status).toBe(409);
    await ctx.db.update(toolCatalogEntries).set({ inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } })
      .where(eq(toolCatalogEntries.id, entries.search_records!.id));
    const delegated = await createTask(ctx, company.id, { title: "Research the parent's question", parentTaskId: task.id,
      delegateResearch: true, assignee: { kind: "agent", id: agent.id } }) as { id: string };
    const finishChild = () => ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${delegated.id}`, { status: "done" });
    const [child] = await ctx.db.select().from(tasks).where(eq(tasks.id, delegated.id));
    expect(child?.requiredSource).toEqual({ requestId, question });
    const run = await startRun(ctx, company.id, agent.id, delegated.id);
    async function read(observed: string, query: string) {
      ctx.fakeMcp.answer("search_records", { structuredContent: { rows: [] }, _meta: {
        "flywheel/access-observation": { kind: "read", operation: "read", resourceId: observed, service },
      } });
      const result = await ctx.services.toolInvocations.invoke({ companyId: company.id, agentId: agent.id, taskId: delegated.id,
        runId: run.id, name: "notion__search_records", arguments: { query } });
      expect(result.status, result.message).toBe("ok");
      return result.invocationId!;
    }
    const setupId = await read(resourceId, question);
    await ctx.db.update(accessRequests).set({ status: "connected", lastCheck: { checkedAt: new Date(0).toISOString(), connectionId: connection.id,
      observationRef: setupId, service, observed: resourceId, status: "verified", evidence: "Setup read succeeded" } }).where(eq(accessRequests.id, requestId));
    expect((await finishChild()).status).toBe(409);
    await read("demo", question);
    await read(resourceId, "Setup check");
    expect((await finishChild()).status).toBe(409);
    await read(resourceId, question);
    // A valid read proves the answer, but the coordinator also needs the finished research task.
    const waiting = await finish();
    expect(waiting.status).toBe(409);
    expect((await waiting.json()).error.details.outstandingTaskIds).toEqual([delegated.id]);
    expect((await finishChild()).status).toBe(200);
    const done = await finish();
    expect(done.status, await done.text()).toBe(200);
  });

it("refuses to copy a private conversation's source into a shared task or attach an unusable verification", async () => {
  const { agent, company, task: chat } = await aGrantedCatalog(ctx, ["search_records"], { withRun: false });
  const team = await createTeam(ctx, company.id, { name: "Operations", slug: "ops" });
  await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, agent.id));
  const [owner] = await ctx.db.select().from(tasks).where(eq(tasks.id, chat!.id));
  await ctx.db.update(tasks).set({ conversationAgentId: agent.id, conversationUserId: owner!.createdById }).where(eq(tasks.id, chat!.id));
  const requestId = newId();
  await ctx.db.insert(accessRequests).values({ id: requestId, account: "Private records", purpose: "Research", companyId: company.id,
    taskId: chat!.id, teamId: team.id, status: "pending" });
  const shared = await createTask(ctx, company.id, { title: "Shared research", teamId: team.id }) as { id: string };
  const patch = (body: unknown) => ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${shared.id}`, body);
  const source = { requestId, question: "What did we learn?" };
  expect((await patch({ requiredSource: source })).status).toBe(400);
  await ctx.db.update(accessRequests).set({ taskId: null }).where(eq(accessRequests.id, requestId));
  expect((await patch({ requiredSource: source })).status).toBe(200);
  const otherTeam = await createTeam(ctx, company.id, { name: "Dispatch", slug: "dispatch" });
  const otherFunction = await createBusinessFunction(ctx, company.id, { name: "Delivery", slug: "delivery", teamId: otherTeam.id });
  expect((await patch({ businessFunctionId: otherFunction.id })).status).toBe(400);
  const other = await hireAgent(ctx, company.id, { role: "general", name: "Dispatcher" });
  await ctx.db.update(agents).set({ teamId: otherTeam.id }).where(eq(agents.id, other.id));
  expect((await patch({ assignee: { kind: "agent", id: other.id } })).status).toBe(400);
  expect((await patch({ assignee: { kind: "agent", id: agent.id } })).status).toBe(200);
  await ctx.db.update(accessRequests).set({ status: "connected" }).where(eq(accessRequests.id, requestId));
  const unavailable = await patch({ status: "done" });
  expect(unavailable.status).toBe(409);
  expect(await unavailable.text()).toContain("enabled read tool");
  expect((await patch({ requiredSource: null, status: "done" })).status).toBe(200);
});

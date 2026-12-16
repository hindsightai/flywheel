import { accessRequests, agents, newId } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { aGrantedCatalog, createTask, createTeam, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

it.each([["hindsight", "coding-agent::hindsight-os"], ["ledger", "coastal-purchasing"]])(
  "requires the research task to use the verified %s resource for its question", async (service, resourceId) => {
    const { agent, company, connection } = await aGrantedCatalog(ctx, ["search_records"], { include: "search_records", withRun: false });
    const team = await createTeam(ctx, company.id, { name: "Research", slug: "research" });
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, agent.id));
    const requestId = newId();
    await ctx.db.insert(accessRequests).values({ id: requestId, account: "Owner's data", purpose: "Research", companyId: company.id,
      teamId: team.id, identity: service, status: "connected", target: { resourceId, name: "Records", operation: "read" },
      lastCheck: { checkedAt: new Date().toISOString(), connectionId: connection.id, observationRef: newId(), service,
        observed: resourceId, status: "verified", evidence: "Setup read succeeded" } });
    const question = "Which decisions were recorded this week?";
    const task = await createTask(ctx, company.id, { title: "Research decisions", teamId: team.id,
      requiredSource: { requestId, question }, assignee: { kind: "agent", id: agent.id } }) as { id: string };
    const finish = () => ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${task.id}`, { status: "done" });
    expect((await finish()).status).toBe(409);
    const run = await startRun(ctx, company.id, agent.id, task.id);
    async function read(observed: string, query: string) {
      ctx.fakeMcp.answer("search_records", { structuredContent: { rows: [] }, _meta: {
        "hindsight-os/access-observation": { kind: "read", operation: "read", resourceId: observed, service },
      } });
      const result = await ctx.services.toolInvocations.invoke({ companyId: company.id, agentId: agent.id, taskId: task.id,
        runId: run.id, name: "notion__search_records", arguments: { query } });
      expect(result.status, result.message).toBe("ok");
    }
    await read("demo", question);
    await read(resourceId, "Setup check");
    expect((await finish()).status).toBe(409);
    await read(resourceId, question);
    const done = await finish();
    expect(done.status, await done.text()).toBe(200);
  });

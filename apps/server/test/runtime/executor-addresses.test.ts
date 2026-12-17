import { aSandboxEnvironment, anAgentInEnvironment, createCompany, createTask } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/** Three addresses: people use the web app, other machines use the public API, and an agent here uses its own. */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({ publicUrl: "https://flywheel.test", webUrl: "https://web.flywheel.test", agentApiUrl: "http://127.0.0.1:4800" });
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const drive = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};

describe("the addresses a run is given", () => {
  it("an agent in the local environment reaches the API at this host's own address", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = await anAgentInEnvironment(ctx, company.id, null);
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
    await drive();
    expect(ctx.fakeAdapter.calls.at(-1)!.env.FLYWHEEL_API_URL).toBe("http://127.0.0.1:4800");
  });

  it("an agent in a sandbox reaches the API at the public address", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
    await drive();
    expect(ctx.fakeAdapter.calls.at(-1)!.env.FLYWHEEL_API_URL).toBe("https://flywheel.test");
  });

  it("the task link in the prompt goes to the web app", async () => {
    const company = (await createCompany(ctx)) as { id: string; slug: string };
    const agent = await anAgentInEnvironment(ctx, company.id, null);
    const task = (await createTask(ctx, company.id, { title: "Work" })) as { id: string; identifier: string };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${task.id}`, { assignee: { kind: "agent", id: agent.id } });
    await drive();
    expect(ctx.fakeAdapter.calls.at(-1)!.prompt).toContain(`Task page: https://web.flywheel.test/c/${company.slug}/tasks/${task.identifier}`);
  });
});

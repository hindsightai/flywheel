import { eq } from "drizzle-orm";
import { agents } from "@hindsightai/db";
import { aConnection, bind, createTask } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Media parity, Task B3: the executor resolves a catalog role's env, MCP servers and run limit. A value from a
 * connection reaches the child, and never the run log or the run's events.
 */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext(undefined, { runtime: "manual" });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const run = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};

/** An agent on the fake harness with this config, a connection called `gemini` that holds a key, and a task. */
async function anAgentWithRole(config: Record<string, unknown>) {
  const { company, agent, connection } = await aConnection(ctx, { applicationKey: "gemini", credentialKeys: ["GEMINI_TOKEN"], grantTo: "organization" });
  await ctx.services.secrets.put(company.id, "GEMINI_TOKEN", "gemini-secret-value");
  await bind(ctx, company.id, { key: "GEMINI_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
  await ctx.db.update(agents).set({ harness: { kind: "fake", config } }).where(eq(agents.id, agent.id));
  const task = await createTask(ctx, company.id, { title: "Render the video", assignee: { kind: "agent", id: agent.id }, status: "todo" });
  return { company, agent, task };
}

const latestRun = async (companyId: string, taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${taskId}`)).json()).items[0];

async function logAndEventsOf(companyId: string, runId: string): Promise<string> {
  const log = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${runId}/log`)).text();
  const events = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${runId}/events`)).text();
  return `${log}\n${events}`;
}

describe("the env a role names", () => {
  it("gives the child a literal value and a value from a connection", async () => {
    const { company } = await anAgentWithRole({ env: [{ name: "RENDER_PRESET", value: "short" }, { name: "GEMINI_API_KEY", fromConnection: "gemini" }] });
    await run();
    const seen = ctx.fakeAdapter.calls.at(-1)!.env;
    expect(seen.RENDER_PRESET).toBe("short");
    expect(seen.GEMINI_API_KEY).toBe("gemini-secret-value");
    expect(company.id).toBeTruthy();
  });

  it("keeps the value from a connection out of the run log and the events, though the agent prints it", async () => {
    const { company, task } = await anAgentWithRole({ env: [{ name: "GEMINI_API_KEY", fromConnection: "gemini" }], echoEnv: "GEMINI_API_KEY" });
    await run();
    const finished = await latestRun(company.id, task.id);
    expect(finished.status).toBe("completed");
    const text = await logAndEventsOf(company.id, finished.id);
    expect(text).toContain("GEMINI_API_KEY=<secret>");
    expect(text).not.toContain("gemini-secret-value");
  });

  it("never lets a role env value replace the run's own identity", async () => {
    await anAgentWithRole({ env: [{ name: "FLYWHEEL_API_KEY", value: "a-planted-key" }] });
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)!.env.FLYWHEEL_API_KEY).not.toBe("a-planted-key");
  });

  it("fails the run once, with a sentence that names the connection, when the organization has no such connection", async () => {
    const { company, task } = await anAgentWithRole({ env: [{ name: "OTHER_KEY", fromConnection: "elevenlabs" }] });
    await run();
    expect(await latestRun(company.id, task.id)).toMatchObject({ status: "failed", failureCode: "configuration", retryAt: null });
    expect((await latestRun(company.id, task.id)).failureMessage).toContain("elevenlabs");
    expect(ctx.fakeAdapter.calls).toHaveLength(0);
  });
});

describe("the MCP servers a role names", () => {
  it("hands the adapter each connection's server for its own MCP config, and leaves the product's server as it is", async () => {
    await anAgentWithRole({ mcp: [{ connection: "gemini" }] });
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.roleMcp).toEqual({ gemini: { type: "http", url: "https://mcp.example.com/", headers: { Authorization: "gemini-secret-value" } } });
    expect(JSON.stringify(call.mcp)).not.toContain("gemini-secret-value");
  });
});

describe("the run limit a role names", () => {
  it("ends a run past its limit with `deadline`, and does not retry it", async () => {
    const { company, task } = await anAgentWithRole({ limits: { timeoutSec: 0.3 }, sleepMs: 60_000 });
    await run();
    const finished = await latestRun(company.id, task.id);
    expect(finished).toMatchObject({ status: "failed", failureCode: "deadline", retryAt: null });
    expect(finished.failureMessage).toContain("limit");
  });
});

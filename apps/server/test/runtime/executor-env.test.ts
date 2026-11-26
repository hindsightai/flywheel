import { aConnection } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { HARNESS_SECRET_KEYS } from "../../src/runtime/executor";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext(undefined, { runtime: "manual" });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

/** One wake drained, without the scheduler running on its own: the harness is manual, so the tick is explicit. */
const run = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};

describe("the agent's child environment", () => {
  it("carries exactly the six model-provider keys and nothing a connector could add", () => {
    // Roadmap P5 guard rail: a connector token in the child environment sits outside every policy, audit event and
    // rate limit the tool layer exists to provide. If this list grew, the model stopped being enforceable.
    expect([...HARNESS_SECRET_KEYS]).toEqual(["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "CURSOR_API_KEY"]);
  });

  it("a connection's credential never reaches the child, however the run is set up", async () => {
    const { company, agent, task } = await aConnection(ctx, { credentialKeys: ["NOTION_TOKEN"], grantTo: "organization", withTask: true });
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "notion-secret-value");
    await ctx.services.secrets.put(company.id, "ANTHROPIC_API_KEY", "anthropic-key-value");
    await ctx.runtime.wakes.enqueue(null, { companyId: company.id, agentId: agent.id, taskId: task!.id, reason: "assigned", detail: "guard-rail", requestedBy: null });
    await run();
    const seen = ctx.fakeAdapter.calls.at(-1)!.env;
    expect(seen.ANTHROPIC_API_KEY).toBe("anthropic-key-value");
    expect(Object.values(seen)).not.toContain("notion-secret-value");
    expect(Object.keys(seen)).not.toContain("NOTION_TOKEN");
    // And nothing resembling it arrived under another name.
    expect(JSON.stringify(seen)).not.toContain("notion-secret");
  });

  it("the MCP spec handed to the harness carries the run's own key and no connector credential", async () => {
    const { company, agent, task } = await aConnection(ctx, { credentialKeys: ["NOTION_TOKEN"], grantTo: "organization", withTask: true });
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "notion-secret-value");
    await ctx.runtime.wakes.enqueue(null, { companyId: company.id, agentId: agent.id, taskId: task!.id, reason: "assigned", detail: "guard-rail", requestedBy: null });
    await run();
    expect(JSON.stringify(ctx.fakeAdapter.calls.at(-1)!.mcp)).not.toContain("notion-secret-value");
  });
});

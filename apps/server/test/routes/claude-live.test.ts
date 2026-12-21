import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveClaudeBinary } from "../../src/adapters/claude-local/args";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

// The whole runtime over the real CLI: an agent on `claude_local` is woken, the adapter spawns the operator's own
// `claude` with the stdio MCP server pointed back at this app, and the model's `flywheel_report_progress` has to land as a
// comment the task page would show. Skipped unless FLYWHEEL_LIVE_CLAUDE=1 and the CLI resolves (CI is not signed in).
// `resolveClaudeBinary` is the adapter's own resolution (~/.claude/local/claude first, then PATH), not a bare PATH probe.
const binary = resolveClaudeBinary({});
const enabled = process.env.FLYWHEEL_LIVE_CLAUDE === "1" && binary !== null;
if (!enabled) console.log("claude-live.test.ts: set FLYWHEEL_LIVE_CLAUDE=1 with the claude CLI signed in to run the live adapter test");

/** The app has to be reachable on a known port before the context is built: `config.publicUrl` is what agents call back on. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", () => resolve()));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

describe.skipIf(!enabled)("claude_local end to end", () => {
  let ctx: TestContext;
  let served: { url: string; close(): Promise<void> };
  let cwd: string;

  beforeAll(async () => {
    const port = await freePort();
    ctx = await createTestContext({ publicUrl: `http://127.0.0.1:${port}` }, { runtime: "manual" });
    // A real port: the MCP server inside claude is a separate process and reaches the API over HTTP.
    served = await ctx.listen(port);
    // The model runs with acceptEdits, so it runs in an empty directory of its own and never in this checkout.
    cwd = await mkdtemp(join(tmpdir(), "flywheel-claude-live-"));
  });
  afterAll(async () => {
    await served?.close();
    await ctx?.close();
  });

  it("hires an agent on claude_local, assigns a task, and observes a completed run that posted a comment", async () => {
    await ctx.reset();
    const companyId = (await createCompany(ctx)).id;
    const agent = await hireAgent(ctx, companyId, {
      name: "Live Writer",
      title: "Writer",
      charter: "Reply in one short sentence and always post it with flywheel_report_progress.",
      harness: { kind: "claude_local", config: { maxTurns: 6, permissionMode: "acceptEdits", cwd } },
    });
    const task = await createTask(ctx, companyId, { title: "Say hello to the operator", description: "Post exactly one comment that says hello.", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const run = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${task.id}`)).json()).items[0];
    expect(run.status, JSON.stringify(run)).toBe("completed");
    expect(run.usage.inputTokens).toBeGreaterThan(0);
    expect(run.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();
    const comments = thread.items.filter((i: { type: string; comment?: { author: { kind: string } } }) => i.type === "comment" && i.comment?.author.kind === "agent");
    expect(comments.length).toBeGreaterThanOrEqual(1);
    expect(run.effects.comments).toBeGreaterThanOrEqual(1);
    const current = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    // The agent may also finish this one-comment task before exiting.
    expect(run.outcome).toBe(current.status === "done" ? "completed" : "advanced");
  }, 180_000);
});

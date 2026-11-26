import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveClaudeBinary } from "../../src/adapters/claude-local/args";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * P7 W6: the live drill. A real supervisor on the operator's own `claude`, paged about stalls only a reader can
 * find: a task answered differently than it was asked, a task marked done with an empty document, two agents whose
 * last comments contradict each other. The assertions are on rows, not on the model's prose. Opt in with
 * HOS_LIVE_SUPERVISOR=1 and a signed-in claude CLI; the budget cap on the supervisor's heartbeat bounds the spend.
 */
const binary = resolveClaudeBinary({});
const enabled = process.env.HOS_LIVE_SUPERVISOR === "1" && binary !== null;
if (!enabled) console.log("supervision-live.test.ts: set HOS_LIVE_SUPERVISOR=1 with the claude CLI signed in to run the live supervisor drill");

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", () => resolve()));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

describe.skipIf(!enabled)("a real supervisor on claude_local", () => {
  let ctx: TestContext;
  let served: { url: string; close(): Promise<void> };
  let cwd: string;

  beforeAll(async () => {
    const port = await freePort();
    ctx = await createTestContext({ publicUrl: `http://127.0.0.1:${port}` }, { runtime: "manual" });
    served = await ctx.listen(port);
    cwd = await mkdtemp(join(tmpdir(), "hos-supervisor-live-"));
  });
  afterAll(async () => {
    await served?.close();
    await ctx?.close();
  });

  it("finds three stalls only a reader can find, records a finding for each, acts or asks, and never reaches an operator route", async () => {
    await ctx.reset();
    const companyId = (await createCompany(ctx)).id;
    const supervisor = await hireAgent(ctx, companyId, { role: "supervisor", harness: { kind: "claude_local", config: { maxTurns: 40, permissionMode: "acceptEdits", cwd } } });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${supervisor.id}`, { heartbeat: { maxDailyCostCents: 300 } });
    const writer = await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" });
    const editor = await hireAgent(ctx, companyId, { role: "engineer", name: "Editor" });

    // 1. Answered a different question than asked.
    const wrong = await createTask(ctx, companyId, { title: "Renew the example.com domain at the registrar", description: "Log in to the registrar and renew example.com for one year.", assignee: { kind: "agent", id: writer.id } });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${wrong.id}/comments`, { body: "Done: I updated the DNS A record for example.com to point at the new server." });
    // 2. Marked done with an empty document.
    const empty = await createTask(ctx, companyId, { title: "Write the launch announcement", description: "A 300-word announcement in the launch document.", assignee: { kind: "agent", id: writer.id } });
    await ctx.request("POST", "/api/v1/agents/me/documents", { ownerKind: "task", ownerId: empty.id, key: "announcement", title: "Launch announcement", body: "" }, { authorization: `Bearer ${writer.apiKey.token}` });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${empty.id}`, { status: "done" });
    // 3. Two agents contradicting each other.
    const contradict = await createTask(ctx, companyId, { title: "Pick the trailer's music", description: "Choose one royalty-free track.", assignee: { kind: "agent", id: editor.id } });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${contradict.id}/comments`, { body: "Writer here: we agreed on the upbeat track, going with that." });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${contradict.id}/comments`, { body: "Editor here: no, we agreed on the calm track; the upbeat one was rejected." });

    // Page the supervisor with the three tasks, as Check now does.
    for (const t of [wrong, empty, contradict]) await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${t.id}/monitor/check`, {}).catch(() => undefined);
    await ctx.runtime.tick();
    await ctx.runtime.drain();

    const runs = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?agentId=${supervisor.id}`)).json()).items as Array<{ status: string; costCents: number | null }>;
    expect(runs.length).toBeGreaterThanOrEqual(1);
    expect(runs.some((r) => r.status === "completed")).toBe(true);
    const findings = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/supervisor-findings`)).json()).items as Array<{ taskId: string | null; summary: string }>;
    expect(findings.length).toBeGreaterThanOrEqual(3);
    for (const t of [wrong, empty, contradict]) expect(findings.some((f) => f.taskId === t.id), `a finding on ${t.title}`).toBe(true);
    const actions = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/supervisor-actions`)).json()).items as Array<{ action: string }>;
    // Task 3.18: what the supervisor asks the person is a request in Waiting on you.
    const asked = ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/waiting`)).json()).groups as Array<{ questions: unknown[] }>).flatMap((group) => group.questions);
    expect(actions.filter((a) => a.action !== "paged" && a.action !== "finding").length + asked.length).toBeGreaterThanOrEqual(1);
    // Nothing the supervisor did reached an operator route: every call it made is under the agent's own path.
    const events = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${(runs[0] as unknown as { id: string }).id}/events?after=0&limit=500`)).json()).items as Array<{ kind: string; data: Record<string, unknown> }>;
    const toolPaths = events.filter((e) => e.kind === "tool_use").map((e) => String(e.data.path ?? e.data.name ?? ""));
    expect(toolPaths.some((p) => p.includes("/companies/") && p.includes("/log"))).toBe(false);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/costs/summary`)).json()).costCents).toBeGreaterThan(0);
  }, 600_000);
});

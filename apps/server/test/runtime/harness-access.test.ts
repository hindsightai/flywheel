import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHarnessAccess } from "../../src/services/harness-access";
import { eq } from "drizzle-orm";
import { tasks, runs } from "@hindsightai/db";
import { failed, summarizeChecks } from "../../src/adapters/contract";
import { createCompany, createTask, hireAgent, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { runtime: "manual" }); });
afterAll(async () => ctx.close());
beforeEach(async () => { await ctx.reset(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

async function work(companyId: string, name: string, kind: "claude_local" | "codex_local" = "claude_local") {
  const agent = await hireAgent(ctx, companyId, { name, title: name, harness: { kind, config: {} } });
  await createTeam(ctx, companyId, { name, slug: name.toLowerCase(), leadAgentId: agent.id, agentIds: [agent.id] });
  return createTask(ctx, companyId, { title: "Inspect " + name, assignee: { kind: "agent", id: agent.id }, status: "todo" });
}
async function tick() {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
}
async function inbox(id: string) {
  const res = await ctx.request("GET", "/api/v1/companies/" + id + "/mailbox");
  expect(res.status).toBe(200);
  return (await res.json()).rows;
}
function harness(kind: "claude_local" | "codex_local" = "claude_local") {
  ctx.fakeAdapter.behave({ markDone: true });
  vi.stubEnv("FLYWHEEL_CLAUDE_API_KEY", "");
  const adapter = ctx.services.registry.get(kind)!;
  vi.spyOn(adapter, "isConfigured").mockReturnValue(true);
  vi.spyOn(adapter, "detectModel").mockResolvedValue(null);
  const detect = vi.spyOn(adapter, "detect").mockResolvedValue({ status: "ready", account: null, detail: null, path: null, version: null });
  const execute = vi.spyOn(adapter, "execute").mockImplementation(async input => ctx.fakeAdapter.execute(input));
  const verify = vi.spyOn(adapter, "testEnvironment").mockResolvedValue(summarizeChecks("claude_local", []));
  return { detect, execute, verify };
}

it("parks a signed-out login before dispatch across two teams and resumes only open work once", async () => {
  const { detect, execute, verify } = harness();
  const clock = vi.spyOn(Date, "now");
  const start = Date.now();
  detect.mockResolvedValue({ status: "needs_login", account: null, detail: null, path: null, version: null });
  const { id } = await createCompany(ctx);
  const first = await work(id, "Support");
  const second = await work(id, "Research");
  await tick();
  await tick();
  expect(execute).not.toHaveBeenCalled();
  expect(await inbox(id)).toMatchObject([{ source: { kind: "harness", action: "login", taskCount: 2 } }]);
  await ctx.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, second.id));
  clock.mockReturnValue(start + 10_000);
  detect.mockResolvedValue({ status: "ready", account: null, detail: null, path: null, version: null });
  await tick();
  await tick();
  expect(verify).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls.map(([c]) => c.task?.id)).toEqual([first.id]);
  expect(JSON.stringify(await inbox(id))).not.toContain('"kind":"harness"');
});

it("holds a rejected key despite a ready login, isolates companies, verifies rotation and handles a later failure", async () => {
  const { execute, verify } = harness();
  const { id } = await createCompany(ctx);
  const other = await createCompany(ctx, { name: "Other", slug: "other" });
  const key = "ANTHROPIC_API_KEY";
  await ctx.services.secrets.put(id, key, "expired-credential");
  await ctx.services.secrets.put(other.id, key, "working-credential");
  const first = await work(id, "Editorial");
  execute.mockResolvedValueOnce(failed("auth_required", "Expired"));
  await tick();
  await work(id, "Marketing");
  await work(other.id, "Design");
  await tick();
  await tick();
  expect(execute.mock.calls.map(([c]) => c.companyId)).toEqual([id, other.id]);
  expect(await inbox(id)).toMatchObject([{ source: { kind: "harness", action: "key", taskCount: 2 } }]);
  expect(JSON.stringify(await inbox(id))).not.toContain("expired-credential");
  expect(verify).not.toHaveBeenCalled();
  await ctx.services.secrets.put(id, key, "still-invalid");
  verify.mockResolvedValueOnce(summarizeChecks("claude_local", [{ code: "claude_login_required", level: "error", message: "No" }]));
  await tick();
  await tick();
  expect(execute).toHaveBeenCalledTimes(2);
  await ctx.services.secrets.put(id, key, "fixed-credential");
  await tick();
  await tick();
  expect(verify).toHaveBeenCalledTimes(2);
  expect(verify.mock.calls.at(-1)?.[0].env?.[key]).toBe("fixed-credential");
  expect(execute).toHaveBeenCalledTimes(4);
  expect(await ctx.db.select().from(runs).where(eq(runs.taskId, first.id))).toHaveLength(2);
  execute.mockResolvedValueOnce(failed("auth_required", "Expired again"));
  await work(id, "Finance");
  await tick();
  expect(await inbox(id)).toMatchObject([{ source: { kind: "harness", taskCount: 1 } }]);
});

it("retains a server rejection across restart despite stale local status and coalesces supervision while waiting", async () => {
  const dir = mkdtempSync(tmpdir() + "/flywheel-credential-");
  try {
    vi.stubEnv("CLAUDE_CONFIG_DIR", dir);
    const { execute, verify } = harness();
    const { id } = await createCompany(ctx);
    await work(id, "Growth");
    execute.mockResolvedValueOnce(failed("auth_required", "Failed to authenticate"));
    await tick();
    const agentId = execute.mock.calls[0]![0].agent.id;
    const page = { companyId: id, agentId, taskId: null, reason: "supervision" as const, requestedBy: null };
    await ctx.runtime.wakes.enqueue(null, { ...page, detail: "page" });
    const restarted = createHarnessAccess(ctx.db, ctx.services.registry, ctx.services.secrets);
    await restarted.reconcile(new Date());
    expect((await ctx.runtime.wakes.enqueue(null, { ...page, detail: "again" })).kind).toBe("coalesced");
    await tick();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(verify).not.toHaveBeenCalled();
    writeFileSync(dir + "/.credentials.json", "{}");
    await restarted.reconcile(new Date());
    await restarted.reconcile(new Date());
    expect(verify).toHaveBeenCalledTimes(1);
    await tick();
    await tick();
    expect(execute.mock.calls.filter(([input]) => input.task)).toHaveLength(2);
    expect(execute.mock.calls.filter(([input]) => !input.task)).toHaveLength(1);
  } finally { rmSync(dir, { recursive: true }); }
});

it("keeps Codex available during a Claude outage and verifies the effective company token after web sign-in", async () => {
  const claude = harness();
  const codex = harness("codex_local");
  vi.stubEnv("CODEX_API_KEY", "");
  const { id } = await createCompany(ctx);
  claude.detect.mockResolvedValue({ status: "needs_login", account: null, detail: null, path: null, version: null });
  await work(id, "Editorial");
  await work(id, "Development", "codex_local");
  await tick();
  expect(claude.execute).not.toHaveBeenCalled();
  expect(codex.execute).toHaveBeenCalledTimes(1);
  await ctx.services.secrets.put(id, "CLAUDE_CODE_OAUTH_TOKEN", "fresh-token");
  await tick();
  await tick();
  expect(claude.verify.mock.calls[0]?.[0].env?.CLAUDE_CODE_OAUTH_TOKEN).toEqual("fresh-token");
  expect(claude.execute).toHaveBeenCalledTimes(1);
  expect(await inbox(id)).toHaveLength(0);
});

it("does not repeat completed work when the harness rejects the final turn", async () => {
  const { execute } = harness("codex_local");
  const { id } = await createCompany(ctx);
  await ctx.services.secrets.put(id, "OPENAI_API_KEY", "old-key");
  execute.mockImplementationOnce(async input => {
    await ctx.fakeAdapter.execute(input);
    return failed("auth_required", "Expired");
  });
  await work(id, "Analysis", "codex_local");
  await tick();
  expect(await inbox(id)).toHaveLength(0);
  await ctx.services.secrets.put(id, "OPENAI_API_KEY", "new-key");
  await tick();
  expect(execute).toHaveBeenCalledTimes(1);
});

it("keeps new work parked after an inconclusive key check, then releases it once", async () => {
  const { execute, verify } = harness("codex_local");
  const { id } = await createCompany(ctx);
  await ctx.services.secrets.put(id, "OPENAI_API_KEY", "bad-key");
  await work(id, "Support", "codex_local");
  execute.mockResolvedValueOnce(failed("auth_required", "Invalid API key"));
  await tick();
  await ctx.services.secrets.put(id, "OPENAI_API_KEY", "replacement");
  await work(id, "Operations", "codex_local");
  verify.mockRejectedValueOnce(new Error("timeout"));
  await tick();
  await tick();
  expect(verify).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(await inbox(id)).toMatchObject([{ source: { action: "key", taskCount: 2 } }]);
  const restarted = createHarnessAccess(ctx.db, ctx.services.registry, ctx.services.secrets);
  await restarted.reconcile(new Date());
  await tick();
  await tick();
  expect(execute).toHaveBeenCalledTimes(3);
});

it("does not release a newer key on the strength of an older verification", async () => {
  const { execute, verify } = harness();
  const { id } = await createCompany(ctx);
  const key = "ANTHROPIC_API_KEY";
  await ctx.services.secrets.put(id, key, "original");
  await work(id, "Billing");
  execute.mockResolvedValueOnce(failed("auth_required", "Expired"));
  await tick();
  await ctx.services.secrets.put(id, key, "intermediate");
  verify.mockImplementationOnce(async () => {
    await ctx.services.secrets.put(id, key, "latest");
    return summarizeChecks("claude_local", []);
  });
  await tick();
  expect(execute).toHaveBeenCalledTimes(1);
  await tick();
  expect(verify.mock.calls.map(([request]) => request.env?.[key])).toEqual(["intermediate", "latest"]);
  expect(execute).toHaveBeenCalledTimes(2);
});

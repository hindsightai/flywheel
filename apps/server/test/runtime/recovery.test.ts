import { eq } from "drizzle-orm";
import { agentApiKeys, agentWakeupRequests } from "@hindsightai/db";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

describe("orphan reconciliation on boot", () => {
  it("fails every run left running by a dead process with `orphaned`, retries it once, and explains it on the task", async () => {
    const ctx: TestContext = await createTestContext({}, { runtime: "manual" });
    try {
      await ctx.reset();
      const companyId = (await createCompany(ctx)).id;
      const agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })).id;
      const t = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agentId }, status: "todo" });
      // Simulate a crash: a running run row with no process behind it, and the wake that started it already claimed.
      const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: t.id, wakeId: null, invocationSource: "assigned", harness: "fake" });
      await ctx.db.update(agentWakeupRequests).set({ status: "claimed", runId: run.id, claimedAt: new Date() }).where(eq(agentWakeupRequests.taskId, t.id));
      await ctx.runtime.runs.start(run.id);
      const result = await ctx.runtime.recovery.reconcileOrphans();
      expect(result).toEqual({ orphaned: 1, retried: 1, runKeysRevoked: 0 });
      // Parked for the retry; it becomes `failed` only when the tick promotes the retry at +30 s.
      expect(await ctx.runtime.runs.get(companyId, run.id)).toMatchObject({ status: "scheduled_retry", failureCode: "orphaned" });
      expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}`)).json()).blockedReason.code).toBe("orphaned");
      await ctx.runtime.tick(new Date(Date.now() + 31_000));
      await ctx.runtime.drain();
      const runs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${t.id}`)).json();
      expect(runs.items[0]).toMatchObject({ status: "completed", retryOfRunId: run.id, invocationSource: "retry" });
      expect(runs.items[1]).toMatchObject({ id: run.id, status: "failed" });
    } finally {
      await ctx.close();
    }
  });

  it("revokes every per-run key a dead process left unrevoked before anything new is claimed; standing keys stay", async () => {
    const ctx: TestContext = await createTestContext({}, { runtime: "manual" });
    try {
      await ctx.reset();
      const companyId = (await createCompany(ctx)).id;
      const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
      const generated = generateAgentKey();
      await ctx.db.insert(agentApiKeys).values({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f52", companyId, agentId: agent.id, name: "run stale", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
      expect(await ctx.runtime.recovery.reconcileOrphans()).toEqual({ orphaned: 0, retried: 0, runKeysRevoked: 1 });
      const [row] = await ctx.db.select().from(agentApiKeys).where(eq(agentApiKeys.keyHash, generated.hash));
      expect(row?.revokedAt).not.toBeNull();
      const run = await ctx.runtime.runs.create(null, { companyId, agentId: agent.id, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
      await ctx.runtime.runs.start(run.id);
      expect((await ctx.request("GET", "/api/v1/agents/me", undefined, { authorization: `Bearer ${generated.token}`, "x-flywheel-run-id": run.id })).status).toBe(401);
      expect((await ctx.request("GET", "/api/v1/agents/me", undefined, { authorization: `Bearer ${agent.apiKey.token}` })).status).toBe(200);
    } finally {
      await ctx.close();
    }
  });
});

it.each(["on", "off"] as const)("keeps bootstrap wakes pending until startup with runtime %s", async (runtime) => {
  const ctx = await createTestContext({ runtime }, { runtime: "startup" });
  try {
    const companyId = (await createCompany(ctx)).id;
    const agent = await hireAgent(ctx, companyId, { name: "Lead", title: "Lead", harness: { kind: "fake", config: {} } });
    // A kick schedules its follow-up timers synchronously. This also detects premature work
    // when a slower database has not yet admitted the first wake.
    const timers = vi.spyOn(globalThis, "setTimeout");
    try {
      ctx.runtime.kick();
      expect(timers).not.toHaveBeenCalled();
    } finally {
      timers.mockRestore();
    }
    const task = await createTask(ctx, companyId, { title: "Review catalog change", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    expect(await ctx.runtime.recovery.reconcileOrphans()).toMatchObject({ orphaned: 0 });
    const wakes = () => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id));
    expect(await wakes()).toMatchObject([{ status: "pending" }]);
    ctx.runtime.start();
    if (runtime === "on") {
      await vi.waitFor(() => expect(ctx.fakeAdapter.calls).toHaveLength(1));
      await ctx.runtime.drain();
    } else {
      expect(await wakes()).toMatchObject([{ status: "pending" }]);
      expect(ctx.fakeAdapter.calls).toHaveLength(0);
    }
  } finally {
    await ctx.close();
  }
});

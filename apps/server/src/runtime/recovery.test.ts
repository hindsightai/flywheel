import { eq } from "drizzle-orm";
import { agentWakeupRequests } from "@hindsight-os/db";
import { createCompany, createTask, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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
      expect(result).toEqual({ orphaned: 1, retried: 1 });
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
});

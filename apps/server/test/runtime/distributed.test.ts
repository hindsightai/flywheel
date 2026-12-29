import { authorizeMutation } from "../../src/auth/run-authority";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { agentApiKeys } from "@hindsightai/db";
import { findRunById } from "../../src/repos/runs";
import { assertDistributedUpgradeDrained, recoverExpiredRun, startDistributedScheduler } from "../../src/runtime/distributed";
import { asCurrentOwner, asRunOwner, launchAsCurrentOwner, bindRunCredential, claimQueuedRun, renewClaim } from "../../src/runtime/run-leases";
import { aStdioConnection, createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, silentLog } from "../support/harness";

describe("distributed run ownership", () => {
  it("owns local tool children for one request without sharing a slot across APIs", async () => {
    const ctx = await createTestContext({ processRole: "api" }, { runtime: "manual" });
    try {
      await ctx.reset();
      const { company, connection } = await aStdioConnection(ctx, ["search_files"]);
      const open = () => ctx.services.toolConnections.openCallSession(company.id, connection.id, {});
      const [a, b] = await Promise.all([open(), open()]);
      expect(ctx.fakeMcp.opened).toHaveLength(2);
      await a.close();
      expect(await ctx.services.toolRuntime.listSlots(company.id)).toEqual([]);
      expect(await ctx.services.toolRuntime.stopAll()).toBe(1);
      await b.close();
      expect(await ctx.services.toolRuntime.stopAll()).toBe(0);
    } finally {
      await ctx.close();
    }
  }, 60_000);

  it("runs periodic phases on one scheduler and hands them off when its session closes", async () => {
    const ctx = await createTestContext({ processRole: "scheduler" }, { runtime: "manual" });
    const calls = [0, 0];
    let concurrent = 0;
    let peak = 0;
    const boot = (index: number) => startDistributedScheduler(ctx.sql, ctx.db, {
      ...ctx.runtime,
      tick: async (now, checkLeader) => {
        concurrent++;
        peak = Math.max(peak, concurrent);
        try { return await ctx.runtime.tick(now, checkLeader); }
        finally { concurrent--; calls[index] = (calls[index] ?? 0) + 1; }
      },
    }, silentLog, 20);
    const stops = [boot(0), boot(1)];
    try {
      await vi.waitFor(() => expect(Math.max(...calls)).toBeGreaterThan(1), { timeout: 15_000 });
      expect(Math.min(...calls)).toBe(0);
      const active = calls[0] ? 0 : 1;
      const standby = 1 - active;
      await stops[active]!();
      stops[active] = async () => {};
      await vi.waitFor(() => expect(calls[standby]).toBeGreaterThan(0), { timeout: 15_000 });
      expect(peak).toBe(1);
    } finally {
      await Promise.all(stops.map(stop => stop()));
      await ctx.close();
    }
  }, 60_000);

  it("gives a recovered task to the worker that passed its shell check, with takeover if that worker leaves", async () => {
    const ctx = await createTestContext({ processRole: "api" }, { runtime: "manual" });
    try {
      await ctx.reset();
      const companyId = (await createCompany(ctx)).id;
      const agentId = (await hireAgent(ctx, companyId, { name: "Analyst", title: "Analyst", harness: { kind: "fake", config: {} } })).id;
      const preferred = randomUUID();
      const task = await createTask(ctx, companyId, { title: "Compute a forecast", assignee: { kind: "agent", id: agentId }, status: "todo" });
      await ctx.db.execute(sql`update flywheel.agent_wakeup_requests set payload = jsonb_build_object('shellRecoveryWorkerId', ${preferred}::text) where task_id = ${task.id}`);
      await ctx.runtime.tick();
      expect(await claimQueuedRun(ctx.db, randomUUID(), 30_000)).toBeNull();
      const first = await claimQueuedRun(ctx.db, preferred, 30_000);
      expect(first).toBeTruthy();
      await ctx.db.execute(sql`update flywheel.runs set created_at = clock_timestamp() - interval '2 minutes' where id = ${first!.runId}`);
      await ctx.db.execute(sql`update flywheel.run_worker_leases set expires_at = clock_timestamp() - interval '1 second' where run_id = ${first!.runId}`);
      expect(await claimQueuedRun(ctx.db, randomUUID(), 30_000)).toMatchObject({ runId: first!.runId });
    } finally { await ctx.close(); }
  }, 60_000);

  it("refuses a revoked run between principal resolution and write admission even with a live lease", async () => {
    const ctx = await createTestContext({ processRole: "api" }, { runtime: "manual" });
    try {
      await ctx.reset();
      const companyId = (await createCompany(ctx)).id;
      const agentId = (await hireAgent(ctx, companyId, { name: "Analyst", title: "Analyst", harness: { kind: "fake", config: {} } })).id;
      const task = await createTask(ctx, companyId, { title: "Forecast", assignee: { kind: "agent", id: agentId }, status: "todo" });
      await ctx.runtime.tick();
      const claim = (await claimQueuedRun(ctx.db, randomUUID(), 30_000))!;
      const { runId } = claim;
      await asRunOwner(claim, () => asCurrentOwner(ctx.db, runId, () => ctx.runtime.runs.start(runId)));
      const key = await ctx.services.keys.issueForAgent(companyId, agentId, `run ${runId}`, "run");
      await asRunOwner(claim, () => bindRunCredential(ctx.db, key.id));
      const caller = { kind: "agent" as const, agentId, companyId, keyId: key.id, perRunKey: true, claims: ["*"], runId, taskId: task.id };
      const write = () => ctx.db.transaction(tx => authorizeMutation(tx, caller, { companyId }));
      await expect(write()).resolves.toMatchObject({ runId });
      await expect(ctx.db.transaction(tx => authorizeMutation(tx, { ...caller, perRunKey: false }, { companyId }))).rejects.toThrow(/active/i);
      await ctx.db.execute(sql`update flywheel.run_worker_leases set expires_at = now() - interval '1 second' where run_id = ${runId}`);
      await expect(ctx.services.agentApi.scheduleWake(caller, task.id, 60, "expired")).rejects.toThrow(/active/i);
      await ctx.db.execute(sql`update flywheel.run_worker_leases set expires_at = now() + interval '1 minute' where run_id = ${runId}`);
      await ctx.db.execute(sql`update flywheel.runs set cancel_requested_at = now() where id = ${runId}`);
      await expect(write()).rejects.toThrow(/active/i);
      const dispatch = vi.fn(async () => "sent");
      await expect(asRunOwner(claim, () => launchAsCurrentOwner(ctx.db, runId, dispatch))).rejects.toThrow(/cancelled/);
      expect(dispatch).not.toHaveBeenCalled();
    } finally { await ctx.close(); }
  }, 60_000);

  it("elects one claimant, rejects a stale owner and preserves uncertain effects for review", async () => {
    const ctx = await createTestContext({ processRole: "api" }, { runtime: "manual" });
    try {
      await ctx.reset();
      const companyId = (await createCompany(ctx)).id;
      const agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } })).id;
      const task = await createTask(ctx, companyId, { title: "Publish", assignee: { kind: "agent", id: agentId }, status: "todo" });
      await ctx.runtime.tick();
      expect(ctx.fakeAdapter.calls).toHaveLength(0);
      const claims = await Promise.all(Array.from({ length: 5 }, () => claimQueuedRun(ctx.db, randomUUID(), 30_000)));
      const winners = claims.filter(c => c !== null);
      expect(winners).toHaveLength(1);
      const first = winners[0]!;
      const expire = () => ctx.db.execute(sql`update flywheel.run_worker_leases set expires_at = clock_timestamp() - interval '1 second' where run_id = ${first.runId}`);
      await expire();
      const second = (await claimQueuedRun(ctx.db, randomUUID(), 30_000))!;
      expect(second).toMatchObject({ runId: first.runId, generation: first.generation + 1 });
      expect(await renewClaim(ctx.db, first, 30_000)).toBe(false);
      expect(await renewClaim(ctx.db, second, 30_000)).toBe(true);
      await expect(asRunOwner(first, () => asCurrentOwner(ctx.db, first.runId, () => ctx.runtime.runs.start(first.runId)))).rejects.toThrow("no longer owns");
      await asRunOwner(second, () => asCurrentOwner(ctx.db, second.runId, () => ctx.runtime.runs.start(second.runId)));
      const key = await ctx.services.keys.issueForAgent(companyId, agentId, `run ${second.runId}`, "run");
      await asRunOwner(second, () => bindRunCredential(ctx.db, key.id));
      const asAgent = () => ctx.request("GET", "/api/v1/agents/me", undefined, { authorization: `Bearer ${key.token}`, "x-flywheel-run-id": second.runId });
      expect((await asAgent()).status).toBe(200);
      await ctx.runtime.recovery.reconcileOrphans();
      expect(await recoverExpiredRun(ctx.db, ctx.runtime)).toBe(false);
      expect((await asAgent()).status).toBe(200);
      let started!: () => void;
      let release!: () => void;
      const admitted = new Promise<void>(resolve => { started = resolve; });
      const acknowledged = new Promise<void>(resolve => { release = resolve; });
      const active = ctx.db.transaction(async tx => {
        await authorizeMutation(tx, { kind: "agent", companyId, agentId, keyId: key.id, runId: second.runId,
          perRunKey: true, claims: ["*"], taskId: task.id }, { companyId });
        started();
        await acknowledged;
      });
      await admitted;
      await expire();
      try {
        expect((await asAgent()).status).toBe(403);
        expect(await recoverExpiredRun(ctx.db, ctx.runtime)).toBe(false);
      } finally {
        release();
        await active;
      }
      expect(await claimQueuedRun(ctx.db, randomUUID(), 30_000)).toBeNull();
      expect(await recoverExpiredRun(ctx.db, ctx.runtime)).toBe(true);
      expect(await recoverExpiredRun(ctx.db, ctx.runtime)).toBe(false);
      expect(await findRunById(ctx.db, second.runId)).toMatchObject({ status: "failed", result: { requiresReconciliation: true } });
      expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason.code).toBe("run_incomplete");
      const [revoked] = await ctx.db.select().from(agentApiKeys).where(eq(agentApiKeys.id, key.id));
      expect(revoked?.revokedAt).toBeInstanceOf(Date);
      await ctx.runtime.tick(new Date(Date.now() + 300_000));
      expect(await claimQueuedRun(ctx.db, randomUUID(), 30_000)).toBeNull();
      await assertDistributedUpgradeDrained(ctx.db);
      const old = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
      await ctx.runtime.runs.start(old.id);
      await expect(assertDistributedUpgradeDrained(ctx.db)).rejects.toThrow("Drain the all-in-one runtime");
    } finally {
      await ctx.close();
    }
  }, 60_000);
});

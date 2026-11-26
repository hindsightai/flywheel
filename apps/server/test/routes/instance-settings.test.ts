import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agentWakeupRequests, instanceSettings, newId, runs } from "@hindsight-os/db";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
});

describe("instance settings", () => {
  it("answers with defaults before anybody has set anything", async () => {
    const res = await ctx.request("GET", "/api/v1/instance/settings");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      general: { censorUsernameInLogs: false, backupRetention: 14, executionMode: "any" },
      experimental: {
        enableAgentChat: false,
      },
      defaultEnvironmentId: null,
    });
  });

  it("keeps exactly one row however many times it is read", async () => {
    await Promise.all([ctx.request("GET", "/api/v1/instance/settings"), ctx.request("GET", "/api/v1/instance/settings"), ctx.request("GET", "/api/v1/instance/settings")]);
    expect(await ctx.db.select().from(instanceSettings)).toHaveLength(1);
  });

  /**
   * The reason settings are normalised on read rather than validated on write: a flag this version has never
   * heard of has to survive an unrelated edit, or an operator on a newer build silently erases what an older
   * one set, and a flag removed from the product has to stop being read without migrating anybody.
   */
  it("carries a key it does not know through an edit, and never returns it", async () => {
    // The row is created on first read; seeding before that would update nothing.
    await ctx.request("GET", "/api/v1/instance/settings");
    await ctx.db.update(instanceSettings).set({ experimental: { enableAgentChat: true, enableSomethingFromTheFuture: true } }).where(eq(instanceSettings.singletonKey, "default"));
    const seeded = await ctx.request("GET", "/api/v1/instance/settings/experimental");
    expect(await seeded.json()).not.toHaveProperty("enableSomethingFromTheFuture");
    await ctx.request("PATCH", "/api/v1/instance/settings/experimental", { enableAgentChat: true });
    const [row] = await ctx.db.select().from(instanceSettings);
    expect(row?.experimental).toMatchObject({ enableAgentChat: true, enableSomethingFromTheFuture: true });
  });

  it("falls back to the default for a stored value of the wrong shape, rather than failing the request", async () => {
    await ctx.request("GET", "/api/v1/instance/settings");
    await ctx.db.update(instanceSettings).set({ general: { backupRetention: "not a number", executionMode: "nonsense" } }).where(eq(instanceSettings.singletonKey, "default"));
    expect(await (await ctx.request("GET", "/api/v1/instance/settings/general")).json()).toMatchObject({ backupRetention: 14, executionMode: "any" });
  });
});

describe("draining", () => {
  it("reports since and what is still in flight, not just a boolean", async () => {
    const started = await ctx.request("POST", "/api/v1/instance/task-drain", { reason: "upgrading" });
    expect(started.status).toBe(200);
    const drain = await started.json();
    expect(drain).toMatchObject({ draining: true, reason: "upgrading", inFlight: 0 });
    expect(Date.parse(drain.since)).toBeGreaterThan(0);
  });

  it("keeps the original instant when a drain is started twice: 'since' is when it began", async () => {
    const first = await (await ctx.request("POST", "/api/v1/instance/task-drain", { reason: "a" })).json();
    const again = await (await ctx.request("POST", "/api/v1/instance/task-drain", { reason: "b" })).json();
    expect(again.since).toBe(first.since);
  });

  it("stops, and the instance admits work again", async () => {
    await ctx.request("POST", "/api/v1/instance/task-drain", { reason: "x" });
    expect(await (await ctx.request("DELETE", "/api/v1/instance/task-drain")).json()).toMatchObject({ draining: false, since: null });
  });

  it("says whether a restart would lose anything", async () => {
    await createCompany(ctx);
    const lifecycle = await (await ctx.request("GET", "/api/v1/instance/lifecycle")).json();
    expect(lifecycle).toMatchObject({ runningRuns: 0, queuedWakes: 0, companies: 1, quiet: true });
  });

  /** An update waits on running and queued runs. A run in `scheduled_retry` does not block it: the new version retries it. */
  it("counts queued runs apart from running runs and waiting wakes", async () => {
    const companyId = (await createCompany(ctx)).id;
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string };
    const run = (status: "queued" | "running" | "scheduled_retry") => ({ id: newId(), companyId, agentId: agent.id, scope: "company" as const, invocationSource: "manual" as const, status, harness: "fake" });
    await ctx.db.insert(runs).values([run("running"), run("queued"), run("scheduled_retry")]);
    await ctx.db.insert(agentWakeupRequests).values({ id: newId(), companyId, agentId: agent.id, reason: "manual", status: "pending", payload: {}, idempotencyKey: `manual:${newId()}` });
    const lifecycle = await (await ctx.request("GET", "/api/v1/instance/lifecycle")).json();
    expect(lifecycle).toMatchObject({ runningRuns: 1, queuedRuns: 1, queuedWakes: 1, quiet: false });
  });
});

describe("backups", () => {
  it("records the attempt before it starts, so a dump that never finishes is visible", async () => {
    const res = await ctx.request("POST", "/api/v1/instance/database-backups");
    expect(res.status).toBe(201);
    const backup = await res.json();
    // pg_dump is not installed in the test environment, so the honest outcome here is a recorded failure.
    expect(["running", "succeeded", "failed"]).toContain(backup.status);
    expect(backup.path).toContain("hindsight-os-");
    const listed = await (await ctx.request("GET", "/api/v1/instance/database-backups")).json();
    expect(listed.items).toHaveLength(1);
  });

  /** pg_dump's stderr can carry a connection string; a code is what reaches an operator, never that text. */
  it("records a code on failure and never the dump's own output", async () => {
    const backup = await (await ctx.request("POST", "/api/v1/instance/database-backups")).json();
    if (backup.status !== "failed") return;
    expect(backup.errorCode).toBe("dump_failed");
    expect(JSON.stringify(backup)).not.toContain("postgres://");
    expect(JSON.stringify(backup)).not.toContain("postgresql://");
  });

  it("lists where this instance could be deployed, and is honestly empty", async () => {
    expect(await (await ctx.request("GET", "/api/v1/instance/stacks")).json()).toEqual({ items: [] });
  });
});

/**
 * The drain's whole point. Everything above is bookkeeping; this is whether it does anything.
 */
describe("what a drain actually stops", () => {
  it("admits no new work while draining, and resumes when it stops, with nothing to undo", async () => {
    const companyId = (await createCompany(ctx)).id;
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string };
    const task = (await createTask(ctx, companyId, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string; identifier: string };

    await ctx.request("POST", "/api/v1/instance/task-drain", { reason: "upgrading" });
    const drained = await ctx.runtime.tick();
    expect(drained.admitted).toBe(0);
    expect(await ctx.runtime.runs.list(companyId, { limit: 10 })).toMatchObject({ items: [] });

    /**
     * And it left no residue. A central decision must not write a sentence onto every task and every agent
     * in the instance — a hundred sentences about one fact, and a hundred stale ones to clear afterwards.
     */
    const stopped = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(stopped.blockedReason).toBeNull();

    await ctx.request("DELETE", "/api/v1/instance/task-drain");
    const resumed = await ctx.runtime.tick();
    // The wake was kept, so the work starts the moment the drain ends: nothing had to be re-queued.
    expect(resumed.admitted).toBe(1);
  });
});

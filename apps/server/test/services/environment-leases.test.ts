import { eq } from "drizzle-orm";
import { browserSessions, environmentLeases, toolConnections } from "@hindsight-os/db";
import { LOCAL_BROWSER_IDENTITY, NEEDS_YOU_CODES, type ToolConnection } from "@hindsight-os/shared";
import { createLogger } from "../../src/log";
import { planRetry } from "../../src/runtime/retries";
import { createLocalBrowserHost } from "../../src/services/browser-local";
import { BROWSER_LEASE_MAX_MS } from "../../src/services/environments";
import type { CdpConnect } from "../../src/services/cdp";
import { aSandboxEnvironment, anAgentInEnvironment, createCompany, createProject, createTask, finishRun, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * A CDP endpoint that answers the handful of commands the host sends while opening, snapshotting and closing a
 * browser, and nothing else. The browser tests below are about the lease and not the page: the launcher is the
 * fake provider's `launchBrowser`, reached through the sandbox environment, so the host is given no launcher of
 * its own and a `Local` open would be refused — which is the point.
 */
const connect: CdpConnect = async () => ({
  async send<T>(method: string): Promise<T> {
    const answer = (v: unknown) => v as T;
    switch (method) {
      case "Target.createTarget": return answer({ targetId: "t1" });
      case "Target.attachToTarget": return answer({ sessionId: "s1" });
      case "Accessibility.getFullAXTree": return answer({ nodes: [] });
      case "Runtime.evaluate": return answer({ result: { value: JSON.stringify({ url: "about:blank", title: "" }) } });
      default: return answer({});
    }
  },
  on() {
    return () => undefined;
  },
  onClose() {
    return () => undefined;
  },
  close() {},
});
const host = createLocalBrowserHost({ log: createLogger("error"), connect });

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { browserLocal: host });
});
beforeEach(async () => {
  // Handles outlive the rows a reset truncates; closed first, so a kill from a previous test lands before the
  // fake's ledgers are cleared rather than in the next test's.
  await host.closeAll();
  await ctx.reset();
});
afterAll(() => ctx.close());

const leaseRows = (companyId: string) => ctx.db.select().from(environmentLeases).where(eq(environmentLeases.companyId, companyId));

/**
 * Every test below calls `acquireForRun` directly, and every one of them passes an **agent in the sandbox
 * environment**. Passing `agentId: null` would resolve to the company's default, which is the `Local` row
 * company creation made (`isDefault: true`) and which `aSandboxEnvironment` never takes the flag from — so the
 * test would take a local lease, call no provider, and assert against a row that was never written. It fails,
 * but it fails three assertions later and reads like the service is broken.
 */
const inTheSandbox = async () => {
  const company = (await createCompany(ctx)) as { id: string };
  const env = await aSandboxEnvironment(ctx, company.id);
  const agent = await anAgentInEnvironment(ctx, company.id, env.id);
  return { company, env, agent };
};

/** The half-made lease every teardown test starts from: the provider created `sb-9` and then threw. */
const aHalfMadeLease = async () => {
  const made = await inTheSandbox();
  ctx.fakeProvider.failAcquire = "exploded after creating sb-9";
  ctx.fakeProvider.partialLeaseId = "sb-9";
  await ctx.services.environments.acquireForRun({ companyId: made.company.id, agentId: made.agent.id, taskId: null, runId: null }).catch(() => undefined);
  return made;
};

describe("a lease is a row first and a sandbox second", () => {
  it("a half-made lease is recorded pending_cleanup with what the provider did return", async () => {
    const { company } = await aHalfMadeLease();
    const rows = await leaseRows(company.id);
    expect(rows[0]).toMatchObject({ status: "pending_cleanup", providerLeaseId: "sb-9" });
  });

  it("the reaper tears a pending_cleanup lease down and marks it released", async () => {
    const { company } = await aHalfMadeLease();
    ctx.fakeProvider.failAcquire = null;
    await ctx.services.environments.reapLeases(new Date());
    expect(ctx.fakeProvider.destroyed).toEqual(["sb-9"]);
    const rows = await leaseRows(company.id);
    expect(rows[0]!.status).toBe("released");
  });

  it("a pending_cleanup lease survives its environment being deleted, because the row is the teardown reference", async () => {
    const { company, env } = await aHalfMadeLease();
    await ctx.request("DELETE", `/api/v1/companies/${company.id}/environments/${env.id}`);
    const rows = await leaseRows(company.id);
    expect(rows[0]).toMatchObject({ status: "pending_cleanup", environmentId: null, provider: "fake", providerLeaseId: "sb-9" });
  });

  /**
   * **The test the two above were hiding between them.** One reaps without deleting; one deletes without
   * reaping; neither does both, and the thing that is broken is only broken when both happen. A `pending_cleanup`
   * row is kept precisely so a deleted environment's sandbox can still be torn down — and a teardown needs a
   * `ProviderContext`, which needs the environment's name, config and credentials, all of which are on the row
   * that was just set to null. Without the acquire-time snapshot the reaper holds the one row it exists for and
   * has nothing to call the provider with, for as long as the operator keeps paying.
   */
  it("reaps a pending_cleanup lease whose environment has been deleted, which is the only reason the row is kept", async () => {
    const { company, env } = await aHalfMadeLease();
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/environments/${env.id}`)).status).toBe(204);

    ctx.fakeProvider.failAcquire = null;
    await ctx.services.environments.reapLeases(new Date());

    expect(ctx.fakeProvider.destroyed).toEqual(["sb-9"]);
    // And it was given a usable context: the name and config from the snapshot, the credential re-resolved from
    // the vault (which is company-scoped and outlived the environment), and no environment id, because there
    // is none and nothing a teardown does needs one.
    expect(ctx.fakeProvider.destroyedWith[0]).toMatchObject({
      name: "Cloud",
      environmentId: null,
      config: { token: { secretKey: "FAKE_TOKEN" } },
      credentials: { FAKE_TOKEN: "fake-token-value" },
    });
    const rows = await leaseRows(company.id);
    expect(rows[0]!.status).toBe("released");
  });

  /**
   * A teardown the provider will not do is the one case where the row may not be marked done. Five cheap calls,
   * then `failed` carrying the provider's own last words — on the row the environment page's lease table shows,
   * because a sandbox nobody is tracking is a bill nobody can see.
   */
  it("a lease the provider will not tear down ends failed, with the provider's own words, never silently released", async () => {
    const { company } = await aHalfMadeLease();
    ctx.fakeProvider.failAcquire = null;
    ctx.fakeProvider.failDestroy = "403 the token cannot delete sandboxes";
    for (let i = 0; i < 6; i += 1) await ctx.services.environments.reapLeases(new Date());
    const rows = await leaseRows(company.id);
    expect(rows[0]).toMatchObject({ status: "failed", providerLeaseId: "sb-9", cleanupAttempts: 5, failureReason: "403 the token cannot delete sandboxes" });
    // Five attempts and then it stops asking: a reaper that retried forever would be a log nobody reads.
    expect(ctx.fakeProvider.destroyed).toHaveLength(5);
  });

  /**
   * The leak a crash leaves. A run that died with the server never reached the executor's `finally`, so its
   * ephemeral lease is still `active` with nothing holding it — and `expiresAt` is null for a provider that
   * reclaims nothing on its own, so an expiry sweep alone would never see it. The run row is the durable record
   * that the work is over.
   */
  it("an ephemeral lease whose run has already finished is torn down, even with no expiry to go on", async () => {
    const { company, agent } = await inTheSandbox();
    const run = await startRun(ctx, company.id, agent.id, null);
    await finishRun(ctx, run.id);
    const placement = await ctx.services.environments.acquireForRun({ companyId: company.id, agentId: agent.id, taskId: null, runId: run.id });
    expect(placement.lease.status).toBe("active");
    await ctx.services.environments.reapLeases(new Date());
    expect(ctx.fakeProvider.destroyed).toEqual(["fake-lease-1"]);
    const rows = await leaseRows(company.id);
    expect(rows[0]!.status).toBe("released");
  });

  /** The operator's "stop paying for that", which has to work on a row whose environment is gone too. */
  it("the operator can release a lease by hand, and the provider is told", async () => {
    const { company, agent } = await inTheSandbox();
    const placement = await ctx.services.environments.acquireForRun({ companyId: company.id, agentId: agent.id, taskId: null, runId: null });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/environment-leases/${placement.lease.id}/release`, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: placement.lease.id, status: "released" });
    expect(ctx.fakeProvider.destroyed).toEqual(["fake-lease-1"]);
  });

  it("the sentence is a promise: environment_unavailable is not in the inbox while the run still retries", () => {
    expect(NEEDS_YOU_CODES).not.toContain("environment_unavailable");
  });

  it("an exhausted chain hands over to retry_exhausted, which is a question", () => {
    expect(planRetry({ failureCode: "environment_unavailable", attempt: 3, retryNotBefore: null, finishedAt: new Date(), producedOutput: false })).toMatchObject({
      retry: false,
      reason: "exhausted",
    });
  });
});

/**
 * P4b D3: a browser session is a lease. The agent's browser runs where the agent's environment runs, and the
 * lease row is what the reaper has when the process that opened it is gone. Everything here goes through the
 * self-hosted browser's own tools, as the agent would, against the fake provider's `launchBrowser`.
 */
describe("a browser session is a lease", () => {
  /** An agent in the sandbox with a self-hosted browser connection and a task to drive it on. */
  const aBrowsingAgent = async () => {
    const { company, env, agent } = await inTheSandbox();
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/connectors/${LOCAL_BROWSER_IDENTITY}/connect`, { method: "open" });
    if (res.status !== 200) throw new Error(`connect: ${res.status} ${await res.text()}`);
    const listed = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections`)).json()).items as ToolConnection[]).find((row) => row.applicationKey === "hindsight_browser")!;
    const [connection] = await ctx.db.select().from(toolConnections).where(eq(toolConnections.id, listed.id));
    const project = (await createProject(ctx, company.id, { key: "WEB", name: "Web" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Read the example page", projectId: project.id, assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const run = await startRun(ctx, company.id, agent.id, task.id);
    const caller = { agentId: agent.id, runId: run.id, taskId: task.id };
    const tool = async (name: string, args: Record<string, unknown> = {}) => (await ctx.services.browsers.executeLocal(caller, connection!, name, args)) as { sessionId: string };
    return { company, env, agent, task, tool };
  };
  const browserLease = async (companyId: string, sessionId: string) => (await leaseRows(companyId)).find((row) => row.browserSessionId === sessionId);

  it("opening a browser takes a lease on the agent's environment, naming the session and carrying the provider's lease", async () => {
    const { company, env, agent, task, tool } = await aBrowsingAgent();
    const { sessionId } = await tool("browser_start");
    const lease = await browserLease(company.id, sessionId);
    // The acquire-time snapshot, same as a run's, and the provider's own lease verbatim: the id the reaper
    // would delete by, and the metadata that tells the provider it is a browser's pod and not a Job.
    expect(lease).toMatchObject({
      status: "active",
      leasePolicy: "ephemeral",
      environmentId: env.id,
      environmentName: "Cloud",
      provider: "fake",
      providerConfig: { token: { secretKey: "FAKE_TOKEN" } },
      providerLeaseId: "fake-browser-1",
      providerMetadata: { kind: "browser", session: sessionId },
      agentId: agent.id,
      taskId: task.id,
      runId: null,
    });
    expect(ctx.fakeProvider.browsers[0]).toMatchObject({ sessionId, width: 1280, height: 800 });
    // The provider's expiry is null and the lease still expires: the maximum session length, set at the insert.
    expect(lease!.expiresAt!.getTime()).toBeGreaterThan(Date.now() + BROWSER_LEASE_MAX_MS - 60_000);
    expect(lease!.expiresAt!.getTime()).toBeLessThanOrEqual(Date.now() + BROWSER_LEASE_MAX_MS);
    // And the session row points back, so any close path — and any replica — knows what to release.
    const [session] = await ctx.db.select().from(browserSessions).where(eq(browserSessions.id, sessionId));
    expect(session).toMatchObject({ status: "running", environmentLeaseId: lease!.id, launcher: "sandbox", portable: true });
  });

  /**
   * A throwaway browser's lease — an identity check, a device probe — has no session row and no run, so no orphan
   * rule ever finds it. A process that dies mid-check leaves it `active`; the expiry the insert set is the one
   * thing that ends it, and a launch that lands must not take it away.
   */
  it("a throwaway browser's lease expires on its own, with the provider's null expiry never overwriting the insert's", async () => {
    const { company, agent } = await inTheSandbox();
    const placement = await ctx.services.environments.acquireForBrowser({ companyId: company.id, agentId: agent.id, taskId: null, browserSessionId: null });
    const before = (await leaseRows(company.id)).find((row) => row.id === placement.lease.id)!;
    expect(before.status).toBe("pending");
    expect(before.expiresAt).not.toBeNull();
    await placement.launcher.launch({ sessionId: "check-1", width: 1280, height: 800 });
    const after = (await leaseRows(company.id)).find((row) => row.id === placement.lease.id)!;
    expect(after).toMatchObject({ status: "active", providerLeaseId: "fake-browser-1", expiresAt: before.expiresAt });
    // Nobody released it. Past the maximum, the reaper does, as a browser.
    await ctx.services.environments.reapLeases(new Date(Date.now() + BROWSER_LEASE_MAX_MS - 60_000));
    expect(ctx.fakeProvider.destroyed).toEqual([]);
    await ctx.services.environments.reapLeases(new Date(Date.now() + BROWSER_LEASE_MAX_MS + 60_000));
    expect(ctx.fakeProvider.destroyed).toEqual(["fake-browser-1"]);
    expect(ctx.fakeProvider.destroyedWith[0]!.metadata).toMatchObject({ kind: "browser" });
    expect((await leaseRows(company.id)).find((row) => row.id === placement.lease.id)).toMatchObject({ status: "released" });
  });

  it("two closers racing for one lease reach the provider once", async () => {
    const { company, tool } = await aBrowsingAgent();
    const { sessionId } = await tool("browser_start");
    const lease = (await browserLease(company.id, sessionId))!;
    await Promise.all([ctx.services.environments.releaseForBrowser(lease.id), ctx.services.environments.releaseForBrowser(lease.id), ctx.services.environments.releaseForBrowser(lease.id)]);
    expect(ctx.fakeProvider.released).toEqual(["fake-browser-1"]);
    expect(await browserLease(company.id, sessionId)).toMatchObject({ status: "released" });
  });

  it("closing the browser releases the lease in the same breath as the host's close, and the provider is told once", async () => {
    const { company, tool } = await aBrowsingAgent();
    const { sessionId } = await tool("browser_start");
    await tool("browser_end", { sessionId });
    expect(await browserLease(company.id, sessionId)).toMatchObject({ status: "released", providerLeaseId: "fake-browser-1" });
    expect(ctx.fakeProvider.destroyed).toEqual(["fake-browser-1"]);
    expect(ctx.fakeProvider.destroyedWith[0]!.metadata).toMatchObject({ kind: "browser" });
    // The row is read before anything is done, so the second close path to arrive finds a released row and stops.
    await ctx.services.environments.releaseForBrowser((await browserLease(company.id, sessionId))!.id);
    expect(ctx.fakeProvider.released).toEqual(["fake-browser-1"]);
  });

  /**
   * The leak a crash leaves, for a browser. The process that held the handle died; the next one's sweep finds no
   * handle and marks the session closed; nobody ever reached `releaseForBrowser`. The session row is the durable
   * record that the browser is over, exactly as the run row is for a run's lease.
   */
  it("a lease whose session was closed by a sweep that never released it is torn down by the reaper, as a browser", async () => {
    const { company, tool } = await aBrowsingAgent();
    const { sessionId } = await tool("browser_start");
    await ctx.db.update(browserSessions).set({ status: "closed" }).where(eq(browserSessions.id, sessionId));
    await ctx.services.environments.reapLeases(new Date());
    expect(ctx.fakeProvider.destroyed).toEqual(["fake-browser-1"]);
    // Verbatim through the row: the provider deletes a pod for this and a Job for anything else.
    expect(ctx.fakeProvider.destroyedWith[0]).toMatchObject({ name: "Cloud", metadata: { kind: "browser" }, credentials: { FAKE_TOKEN: "fake-token-value" } });
    expect(await browserLease(company.id, sessionId)).toMatchObject({ status: "released" });
  });

  /**
   * The other direction: the lease ended first — the reaper at the backstop, the operator's "stop paying for
   * that" — and the row still said `running`. The sweep reads the lease before it attaches, and closes the row
   * instead of reattaching to a pod that is gone.
   */
  it("a lease reaped underneath a running row closes the row on the next sweep, with no attach", async () => {
    const { company, tool } = await aBrowsingAgent();
    const { sessionId } = await tool("browser_start");
    const lease = (await browserLease(company.id, sessionId))!;
    await ctx.services.environments.releaseLease(company.id, lease.id);
    expect(ctx.fakeProvider.destroyed).toEqual(["fake-browser-1"]);
    await ctx.services.browsers.sweep(new Date(Date.now() + 10_000));
    const [session] = await ctx.db.select().from(browserSessions).where(eq(browserSessions.id, sessionId));
    expect(session).toMatchObject({ status: "closed", error: "The browser's lease ended", endpointRef: null });
    expect(await ctx.services.secrets.readValue(company.id, `BROWSER_SESSION_${sessionId.replace(/-/g, "").toUpperCase()}_ENDPOINT`)).toBeNull();
    // Torn down by the operator's release, and again by the host ending the handle it launched the browser with
    // (a delete on a pod that is gone resolves, by the provider's own declaration); the sweep's own release found
    // nothing left to claim, so the provider was never told a third time.
    expect(ctx.fakeProvider.destroyed).toEqual(["fake-browser-1", "fake-browser-1"]);
    expect(ctx.fakeProvider.released).toEqual([]);
  });

  /**
   * The six-hour expiry is a backstop for a browser nobody closes, not a ceiling: a kept-open browser the person
   * is still watching is reached by every sweep, and each one pushes the expiry forward.
   */
  it("a live session's lease expiry moves forward across sweeps, so a kept-open browser is not cut at hour six", async () => {
    const { company, tool } = await aBrowsingAgent();
    const { sessionId } = await tool("browser_start");
    await ctx.db.update(browserSessions).set({ keepOpen: true, idleDeadline: null }).where(eq(browserSessions.id, sessionId));
    const before = (await browserLease(company.id, sessionId))!;
    const later = new Date(Date.now() + 5 * 60 * 60_000);
    await ctx.services.browsers.sweep(later);
    const after = (await browserLease(company.id, sessionId))!;
    expect(after.status).toBe("active");
    expect(after.expiresAt!.getTime()).toBeGreaterThan(before.expiresAt!.getTime());
    expect(after.expiresAt!.getTime()).toBeGreaterThanOrEqual(later.getTime() + BROWSER_LEASE_MAX_MS - 1000);
    // What would have been hour six is now well inside the lease, and the reaper leaves it alone.
    await ctx.services.environments.reapLeases(new Date(Date.now() + BROWSER_LEASE_MAX_MS + 60_000));
    expect(ctx.fakeProvider.destroyed).toEqual([]);
    expect((await browserLease(company.id, sessionId))!.status).toBe("active");
  });

  it("a browser's lease the provider will not tear down ends failed with the provider's own words, like a run's", async () => {
    const { company, tool } = await aBrowsingAgent();
    const { sessionId } = await tool("browser_start");
    await ctx.db.update(browserSessions).set({ status: "closed" }).where(eq(browserSessions.id, sessionId));
    ctx.fakeProvider.failDestroy = "403 the token cannot delete pods";
    for (let i = 0; i < 6; i += 1) await ctx.services.environments.reapLeases(new Date());
    expect(await browserLease(company.id, sessionId)).toMatchObject({ status: "failed", providerLeaseId: "fake-browser-1", cleanupAttempts: 5, failureReason: "403 the token cannot delete pods" });
    expect(ctx.fakeProvider.destroyed).toHaveLength(5);
  });
});

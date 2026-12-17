import { anEnvironment, aSandboxEnvironment, anAgentInEnvironment, createCompany, createTask, lastRun, theLocalEnvironment } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const drive = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};

describe("a run's place to work", () => {
  it("a run in the local environment acquires a lease, releases it, and runs exactly as before", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const local = await theLocalEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, null);
    const task = (await createTask(ctx, company.id, { title: "Work" })) as { id: string };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${task.id}`, { assignee: { kind: "agent", id: agent.id } });
    await drive();
    const leases = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments/${local.id}/leases`)).json()) as {
      items: Array<{ status: string; runId: string | null }>;
    };
    expect(leases.items).toHaveLength(1);
    expect(leases.items[0]).toMatchObject({ status: "released" });
    expect(leases.items[0]!.runId).not.toBeNull();
  });

  it("places inherited runs by harness capability and honors explicit assignments", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const box = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
    const local = await theLocalEnvironment(ctx, company.id);
    const base = `/api/v1/companies/${company.id}`;
    expect((await ctx.request("PATCH", `${base}/environments/${box.id}`, { isDefault: true })).status).toBe(200);
    const agent = await anAgentInEnvironment(ctx, company.id, null);
    const originalDrivers = ctx.fakeAdapter.drivers;
    try {
      const runIn = async (environmentId: string) => {
        await ctx.request("POST", `${base}/agents/${agent.id}/wakeup`, { reason: "manual" });
        await drive();
        const run = await lastRun(ctx, company.id);
        const leases = await (await ctx.request("GET", `${base}/environments/${environmentId}/leases`)).json();
        expect(leases.items).toContainEqual(expect.objectContaining({ runId: run.id, status: "released" }));
      };
      await runIn(box.id);
      ctx.fakeAdapter.drivers = ["local"];
      await runIn(local.id);
      ctx.fakeAdapter.drivers = originalDrivers;
      expect((await ctx.request("PATCH", `${base}/agents/${agent.id}`, { environmentId: box.id })).status).toBe(200);
      ctx.fakeAdapter.drivers = ["local"];
      await ctx.request("POST", `${base}/agents/${agent.id}/wakeup`, { reason: "manual" });
      await drive();
      expect(await lastRun(ctx, company.id)).toMatchObject({ failureCode: "environment_unavailable" });
      expect(ctx.fakeAdapter.calls).toHaveLength(2);
    } finally {
      ctx.fakeAdapter.drivers = originalDrivers;
    }
  });

  it("a run in a sandbox environment acquires through the provider and releases through it too", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
    await drive();
    expect(ctx.fakeProvider.acquired).toHaveLength(1);
    expect(ctx.fakeProvider.released).toHaveLength(1);
  });

  it("the provider is given the credential and the run never is", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
    await drive();
    expect(ctx.fakeProvider.acquired[0]!.credentials).toMatchObject({ FAKE_TOKEN: "fake-token-value" });
    expect(JSON.stringify(ctx.fakeAdapter.calls[0]!.env)).not.toContain("fake-token-value");
  });

  it("a provider that will not give a lease stops the run before the adapter is reached, with a retry and a sentence", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    const task = (await createTask(ctx, company.id, { title: "Work" })) as { id: string; identifier: string };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${task.id}`, { assignee: { kind: "agent", id: agent.id } });
    ctx.fakeProvider.failAcquire = "the provider said no";
    await drive();
    expect(ctx.fakeAdapter.calls).toHaveLength(0);
    const run = await lastRun(ctx, company.id); // typed `Run`; no cast, so a wrong field name is a compile error
    expect(run).toMatchObject({ status: "scheduled_retry", failureCode: "environment_unavailable" });
    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()) as {
      blockedReason: { code: string; params: Record<string, string> } | null;
    };
    expect(after.blockedReason).toMatchObject({ code: "environment_unavailable" });
    expect(after.blockedReason!.params).toMatchObject({ environment: "Cloud", agent: "Runner" });
  });

  // The fake provider declares a `reuseLease` boolean config field, so `normalizeConfig` keeps the key below
  // rather than dropping it as unknown — the two tests that follow are the capability model's own test, and
  // they are the only place in P4a where `reusable` is ever reached, because both real providers declare false.
  it("an ephemeral provider gets release, a reusable one gets resume on the next run", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    ctx.fakeProvider.capabilities.reusableLeases = true;
    const env = await aSandboxEnvironment(ctx, company.id, { config: { token: { secretKey: "FAKE_TOKEN" }, reuseLease: true } });
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    for (const _ of [1, 2]) {
      await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
      await drive();
    }
    expect(ctx.fakeProvider.acquired).toHaveLength(1);
    expect(ctx.fakeProvider.resumed).toHaveLength(1);
  });

  it("a provider that does not declare reusable leases is never asked to resume, whatever the config says", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    ctx.fakeProvider.capabilities.reusableLeases = false;
    const env = await aSandboxEnvironment(ctx, company.id, { config: { token: { secretKey: "FAKE_TOKEN" }, reuseLease: true } });
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    for (const _ of [1, 2]) {
      await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
      await drive();
    }
    expect(ctx.fakeProvider.resumed).toHaveLength(0);
    expect(ctx.fakeProvider.acquired).toHaveLength(2);
  });

  it("a cancelled run still releases its lease", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    const agent = await anAgentInEnvironment(ctx, company.id, env.id);
    // `sleepMs`, not `sleep`: `FakeBehaviour` is an interface, so an invented key is a hard excess-property error.
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/wakeup`, { reason: "manual" });
    await ctx.runtime.tick();
    const run = await lastRun(ctx, company.id);
    await ctx.request("POST", `/api/v1/companies/${company.id}/runs/${run.id}/cancel`, {});
    await ctx.fakeAdapter.releaseAll();
    await ctx.runtime.drain();
    expect(ctx.fakeProvider.released).toHaveLength(1);
  });
});

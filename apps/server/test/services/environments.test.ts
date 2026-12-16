import { findEnvironment, type EnvironmentRow } from "../../src/repos/environments";
import { anEnvironment, aSandboxEnvironment, createCompany, theLocalEnvironment } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

describe("environments", () => {
  it("a new company already has one Local environment and it is the default", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const local = await theLocalEnvironment(ctx, company.id);
    expect(local).toMatchObject({ name: "Local", driver: "local", isDefault: true });
  });

  it("ensureLocalEnvironment is idempotent, so a boot sweep over old companies makes nothing", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.environments.ensureLocal(company.id);
    await ctx.services.environments.ensureLocal(company.id);
    const items = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments`)).json()) as { items: unknown[] }).items;
    expect(items).toHaveLength(1);
  });
});

/** The row-to-process seam: everything above it deals in rows, everything below it deals in commands. */
describe("the backend an environment becomes", () => {
  const rowOf = async (companyId: string, id: string): Promise<EnvironmentRow> => {
    const row = await findEnvironment(ctx.db, companyId, id);
    if (!row) throw new Error(`no environment ${id}`);
    return row;
  };

  it("the Local row is the local backend, which is what every company already had", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const local = await theLocalEnvironment(ctx, company.id);
    const backend = await ctx.services.environments.backendFor(await rowOf(company.id, local.id));
    expect(backend).toMatchObject({ kind: "local", cwd: null });
  });

  it("an ssh row is the ssh backend, and it owns its working directory", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "BUILD_BOX_KEY", "-----BEGIN OPENSSH PRIVATE KEY-----\n");
    const env = await anEnvironment(ctx, company.id, {
      config: { host: "build.internal", user: "flywheel", remoteCwd: "/srv/work", privateKey: { secretKey: "BUILD_BOX_KEY" } },
    });
    const backend = await ctx.services.environments.backendFor(await rowOf(company.id, env.id));
    expect(backend).toMatchObject({ kind: "ssh", cwd: "/srv/work" });
  });

  it("a key the vault no longer has is refused by name, and the refusal cannot name a value it does not hold", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "BUILD_BOX_KEY", "-----BEGIN OPENSSH PRIVATE KEY-----\n");
    const env = await anEnvironment(ctx, company.id);
    const row = await rowOf(company.id, env.id);
    await ctx.services.secrets.remove(company.id, "BUILD_BOX_KEY");
    const failure = await ctx.services.environments
      .backendFor(row)
      .then(() => null)
      .catch((err: unknown) => err as Error & { code: string; status: number });
    expect(failure).toMatchObject({ code: "environment_invalid_config", status: 422 });
    expect(failure?.message).toContain("BUILD_BOX_KEY");
    expect(failure?.message).not.toContain("BEGIN OPENSSH");
  });
});

/** D2: a browser runs where the agent's environment runs, and the refusal names the place rather than the machine. */
describe("the browser launcher an environment answers with", () => {
  const rowOf = async (companyId: string, id: string): Promise<EnvironmentRow> => {
    const row = await findEnvironment(ctx.db, companyId, id);
    if (!row) throw new Error(`no environment ${id}`);
    return row;
  };

  it("the Local row answers this machine's launcher, and says so in the connection's own sentence when it has none", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const local = await theLocalEnvironment(ctx, company.id);
    // The harness builds its context with no browser host, which is the machine with no Chromium and no relay.
    const failure = await ctx.services.environments.browserLauncherFor(await rowOf(company.id, local.id)).then(() => null, (err: Error & { status?: number }) => err);
    expect(failure).toMatchObject({ status: 409 });
    expect(failure?.message).toBe("No Chromium was found on this machine. Run flywheel browser install, then restart Flywheel. You can also install Google Chrome or Chromium, or set FLYWHEEL_CHROMIUM_PATH.");
  });

  it("an ssh row answers the tunnelling launcher over the resolved credentials", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "BUILD_BOX_KEY", "-----BEGIN OPENSSH PRIVATE KEY-----\n");
    const env = await anEnvironment(ctx, company.id);
    const launcher = await ctx.services.environments.browserLauncherFor(await rowOf(company.id, env.id));
    expect(launcher.kind).toBe("ssh");
    expect(launcher.reattach).toBeUndefined(); // a tunnel's near end is this process; nothing else can attach
  });

  it("an ssh row whose key the vault no longer has is refused by name before anything is spawned", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "BUILD_BOX_KEY", "-----BEGIN OPENSSH PRIVATE KEY-----\n");
    const env = await anEnvironment(ctx, company.id);
    const row = await rowOf(company.id, env.id);
    await ctx.services.secrets.remove(company.id, "BUILD_BOX_KEY");
    const failure = await ctx.services.environments.browserLauncherFor(row).then(() => null, (err: Error & { code?: string }) => err);
    expect(failure).toMatchObject({ code: "environment_invalid_config" });
    expect(failure?.message).toContain("BUILD_BOX_KEY");
    expect(failure?.message).not.toContain("BEGIN OPENSSH");
  });

  it("a sandbox row on a provider that declares a browser launches through the provider, carries the lease, and kills through destroy", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id);
    const launcher = await ctx.services.environments.browserLauncherFor(await rowOf(company.id, env.id));
    expect(launcher.kind).toBe("sandbox");
    const launched = await launcher.launch({ sessionId: "sess-1", width: 1280, height: 800 });
    expect(ctx.fakeProvider.browsers).toEqual([{ sessionId: "sess-1", width: 1280, height: 800 }]);
    expect(launched.endpoint).toMatchObject({ launcher: "sandbox", portable: true });
    // The lease is on the result so the session can record it (D3) and the reaper can reach the pod from the row.
    expect(launched.lease).toMatchObject({ providerLeaseId: "fake-browser-1", metadata: { kind: "browser" } });
    await launched.kill();
    expect(ctx.fakeProvider.destroyed).toEqual(["fake-browser-1"]);
    // Destroyed with the environment's own context: its name, its config, its resolved credential.
    expect(ctx.fakeProvider.destroyedWith[0]).toMatchObject({ name: "Cloud", environmentId: env.id, credentials: { FAKE_TOKEN: "fake-token-value" } });
  });

  it("a sandbox row on a provider that declares no browser is refused with the environment and the provider named", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const env = await aSandboxEnvironment(ctx, company.id, { name: "Modal-ish" });
    ctx.fakeProvider.capabilities.browser = false;
    const failure = await ctx.services.environments.browserLauncherFor(await rowOf(company.id, env.id)).then(() => null, (err: Error & { status?: number }) => err);
    expect(failure).toMatchObject({ status: 409 });
    expect(failure?.message).toBe("Browsers cannot run in Modal-ish: the Fake sandbox provider does not run them yet. Move the agent to an environment that does, or use the local one.");
    expect(ctx.fakeProvider.browsers).toEqual([]);
  });
});

/**
 * D5: the `browser-pools` phase reconciles every sandbox place whose config has ever named a pool size — to that
 * size while the place is enabled, to zero once it is disabled or the size is zero, so the pods a pool once made
 * are trimmed rather than forgotten — and touches nothing else.
 */
describe("the browser pool phase", () => {
  it("reconciles a sandbox environment with a pool to its size, a disabled one and a size of zero to nothing, and skips the rest", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const pooled = await aSandboxEnvironment(ctx, company.id, { name: "Pooled", config: { token: { secretKey: "FAKE_TOKEN" }, browserPoolSize: 2 } });
    await aSandboxEnvironment(ctx, company.id, { name: "No pool" });
    const zero = await aSandboxEnvironment(ctx, company.id, { name: "Zero", config: { token: { secretKey: "FAKE_TOKEN" }, browserPoolSize: 0 } });
    const disabled = await aSandboxEnvironment(ctx, company.id, { name: "Disabled", config: { token: { secretKey: "FAKE_TOKEN" }, browserPoolSize: 2 } });
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/environments/${disabled.id}`, { status: "disabled" });
    await ctx.services.secrets.put(company.id, "BUILD_BOX_KEY", "-----BEGIN OPENSSH PRIVATE KEY-----\n");
    await anEnvironment(ctx, company.id, { name: "Build box", config: { host: "build.internal", user: "flywheel", privateKey: { secretKey: "BUILD_BOX_KEY" }, browserPoolSize: 2 } });

    ctx.fakeProvider.poolCreated = 2;
    // Three visits — the pool, the disabled pool and the zero — each answering the fake's two; the place whose
    // config never named a size and the SSH box are not visited at all.
    expect(await ctx.services.environments.ensureBrowserPools(new Date())).toEqual({ created: 6, failed: 0 });
    expect(ctx.fakeProvider.pools).toEqual([
      { environmentId: disabled.id, size: 0 },
      { environmentId: pooled.id, size: 2 },
      { environmentId: zero.id, size: 0 },
    ]);

    // A provider that declares no browser keeps no pool, whatever the config says.
    ctx.fakeProvider.pools.length = 0;
    ctx.fakeProvider.capabilities.browser = false;
    expect(await ctx.services.environments.ensureBrowserPools(new Date())).toEqual({ created: 0, failed: 0 });
    expect(ctx.fakeProvider.pools).toEqual([]);
  });

  it("a pool the provider cannot fill is a count and a warning with the provider's sentence, and the other pools are still filled", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await aSandboxEnvironment(ctx, company.id, { name: "Pooled", config: { token: { secretKey: "FAKE_TOKEN" }, browserPoolSize: 1 } });
    ctx.fakeProvider.poolCreated = "Kubernetes answered 403: secrets is forbidden";
    expect(await ctx.services.environments.ensureBrowserPools(new Date())).toEqual({ created: 0, failed: 1 });
    expect(ctx.fakeProvider.pools).toHaveLength(1);
  });
});

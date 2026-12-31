import { hostname } from "node:os";
import { eq } from "drizzle-orm";
import { agents, harnessObservations, harnessRuntimes } from "@hindsightai/db";
import type { DetectedHarness } from "@hindsightai/shared";
import { createHarnessDiscovery } from "../../src/services/harness-discovery";
import { createCompany, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(async () => { await ctx.reset(); companyId = (await createCompany(ctx)).id; });
afterAll(() => ctx.close());

function machine(role: "all" | "worker" | "api" = "all", version = "1") {
  const item: DetectedHarness = { kind: "fake", label: "Custom CLI", adapter: true, binary: "example", path: "/bin/example",
    status: "ready", version: "1.0.0", account: null, apiKeyEnv: "HARNESS_TEST_KEY", defaultModel: "suggestion",
    install: null, models: [{ id: "suggestion", detail: "" }], fields: [] };
  const discoverModels = vi.fn(async (_input: { path: string; env: NodeJS.ProcessEnv }) => ({ source: "cli" as const, models: [{ id: "visible", detail: "" }] }));
  const adapter = { ...ctx.fakeAdapter, discoverModels, releasePackage: "custom-cli" };
  const pathInstallation = vi.fn(async (_standard: DetectedHarness): Promise<DetectedHarness | undefined> => undefined);
  const registry = { ...ctx.services.registry, get: () => adapter, pathInstallation };
  const release = vi.fn(async (_input: { path: string; version: string }) => ({ state: "available" as const, source: "test installer", availableVersion: "2.0.0" }));
  const inventory = vi.fn(async () => ({ items: [item], recommended: item.kind }));
  const service = createHarnessDiscovery({ db: ctx.db, config: { processRole: role, version, instanceDir: undefined }, registry,
    harnesses: { list: inventory }, secrets: ctx.services.secrets, release, warn: () => {} });
  return { ...service, inventory, item, discoverModels, adapter, release, pathInstallation };
}

it("keeps observations across restart and distinguishes an offline release source from an empty live catalog", async () => {
  const worker = machine();
  const first = (await worker.list({ companyId })).items[0]!;
  expect(first.modelCheck).toMatchObject({ source: "builtin", checking: true });
  await worker.tick();
  const saved = (await machine().list({ companyId })).items[0]!;
  expect(saved.models).toEqual([{ id: "visible", detail: "" }]);
  expect(saved.releaseCheck?.state).toBe("available");
  worker.release.mockRejectedValueOnce(new Error("external error should stay private"));
  worker.discoverModels.mockResolvedValueOnce({ models: [], source: "cli" });
  await worker.refresh({ companyId, kind: "fake" });
  await worker.tick();
  const updated = (await worker.list({ companyId })).items[0]!;
  expect(updated.models).toEqual([]);
  expect(updated.modelCheck?.source).toBe("cli");
  expect(updated.releaseCheck).toMatchObject({ state: "unknown", succeededAt: saved.releaseCheck!.succeededAt, checking: false });
  expect(updated.releaseCheck?.error).toBeTruthy();
  expect(JSON.stringify(updated)).not.toContain("external error");
});

it("shares a runtime release check across companies and agents while separating their models", async () => {
  const worker = machine("worker");
  await worker.tick();
  const api = machine("api");
  const other = await createCompany(ctx, { name: "Design", slug: "design" });
  const scopes = await Promise.all([companyId, other.id].map(async company => ({
    companyId: company, agentId: (await hireAgent(ctx, company, { role: "general" })).id as string,
  })));
  for (const scope of scopes) {
    await ctx.services.secrets.put(scope.companyId, "HARNESS_TEST_KEY", scope.companyId);
    await api.list(scope);
  }
  worker.discoverModels.mockImplementation(async ({ env }) => ({
    source: "cli", models: [{ id: env.HARNESS_TEST_KEY!, detail: "" }],
  }));
  await worker.tick();
  expect(worker.release).toHaveBeenCalledTimes(1);
  const instance = (await api.list({})).items[0]!;
  expect(instance.releaseCheck?.state).toBe("available");
  expect(instance.models).toEqual(worker.item.models);
  for (const scope of scopes) {
    const item = (await api.list(scope)).items[0]!;
    expect(item.releaseCheck?.state).toBe("available");
    expect(item.models.map(m => m.id)).toEqual([scope.companyId]);
  }
});

it("keeps a failed release unknown while its retry is queued", async () => {
  const worker = machine("worker");
  const api = machine("api");
  await worker.tick();
  await api.list({ companyId });
  await worker.tick();
  worker.release.mockRejectedValueOnce(new Error("offline"));
  await api.refresh({ companyId, kind: "fake" });
  await worker.tick();
  const failure = (await api.list({ companyId })).items[0]!.releaseCheck!;
  await api.refresh({ companyId, kind: "fake" });
  expect((await api.list({ companyId })).items[0]!.releaseCheck).toMatchObject({
    state: "unknown", checkedAt: failure.checkedAt, succeededAt: failure.succeededAt, error: failure.error, checking: true,
  });
});

it("immediately hides another account’s choices and discards its delayed response", async () => {
  const worker = machine();
  await ctx.services.secrets.put(companyId, "HARNESS_TEST_KEY", "account-one");
  await worker.list({ companyId });
  await worker.tick();
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  worker.discoverModels.mockImplementationOnce(async () => {
    entered();
    await new Promise<void>(resolve => { release = resolve; });
    return { source: "cli", models: [{ id: "old-account", detail: "" }] };
  });
  await worker.refresh({ companyId, kind: "fake" });
  await started;
  await ctx.services.secrets.put(companyId, "HARNESS_TEST_KEY", "account-two");
  const changed = (await worker.list({ companyId })).items[0]!;
  expect(changed.models).toEqual(worker.item.models);
  expect(changed.modelCheck?.succeededAt).toBeNull();
  release();
  await worker.tick();
  const snapshots = await ctx.db.select().from(harnessObservations);
  expect(JSON.stringify(snapshots)).not.toMatch(/old-account|account-one|account-two/);
});

it("dispatches a check to the execution worker and reads mixed worker versions without probing on the API", async () => {
  const worker = machine("worker");
  await worker.tick();
  const api = machine("api");
  worker.discoverModels.mockClear();
  const [live] = await ctx.db.select().from(harnessRuntimes).where(eq(harnessRuntimes.id, hostname()));
  await ctx.db.insert(harnessRuntimes).values({ ...live!, id: "second-worker",
    inventory: { ...live!.inventory, items: [{ ...worker.item, version: "2.0.0" }] } });
  const fleet = await api.list({ companyId });
  expect(new Set(fleet.items.map(i => i.version))).toEqual(new Set(["1.0.0", "2.0.0"]));
  await api.refresh({ companyId, kind: "fake", runtimeId: hostname() });
  await Promise.all([worker.tick(), worker.tick()]);
  const [result] = (await api.list({ companyId, runtimeId: hostname() })).items;
  expect(result?.models[0]?.id).toBe("visible");
  expect(worker.discoverModels).toHaveBeenCalledTimes(1);
  expect(api.inventory).not.toHaveBeenCalled();
  expect(api.discoverModels).not.toHaveBeenCalled();
});

it("retains a same-account catalog as a dated fallback after a CLI upgrade, then accepts an authoritative empty list", async () => {
  const worker = machine("worker");
  await worker.tick();
  const api = machine("api");
  await api.list({ companyId });
  await worker.tick();
  const saved = (await api.list({ companyId })).items[0]!;
  worker.item.version = "2.0.0";
  worker.discoverModels.mockRejectedValue(new Error("offline"));
  await api.refresh({ companyId, kind: "fake" });
  await worker.tick();
  await worker.tick();
  const stale = (await api.list({ companyId })).items[0]!;
  expect(stale.version).toBe("2.0.0");
  expect(stale.modelCheck).toMatchObject({ source: "cache", succeededAt: saved.modelCheck?.succeededAt, checking: false });
  expect(stale.models).toEqual(saved.models);
  worker.discoverModels.mockResolvedValue({ source: "cli", models: [] });
  await api.refresh({ companyId, kind: "fake" });
  await worker.tick();
  expect((await api.list({ companyId })).items[0]?.models).toEqual([]);
});

it("discovers scoped model choices for agents hired from a catalog and from scratch using only the adapter declaration", async () => {
  const worker = machine();
  delete (worker.adapter as {releasePackage?: string}).releasePackage;
  for (const entry of ["automate-seo-strategy", "start-from-nothing"]) {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/solutions/${entry}/instantiate`, {
      name: "", want: "Reduce processing time", variables: {}, team: { kind: "new", name: entry },
      harness: { kind: "fake", model: "keep-this-id" }, answers: entry === "start-from-nothing" ? {} : { "your-site": "https://example.org" },
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const {agentIds} = await res.json();
    const scope = { companyId, agentId: agentIds[0] };
    await worker.list(scope);
    await worker.tick();
    const result = (await worker.list(scope)).items[0];
    expect(result?.models[0]?.id).toBe("visible");
    expect(result?.releaseCheck).toBeUndefined();
    const agent = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${scope.agentId}`)).json();
    expect(agent.harness.config.model).toBe("keep-this-id");
  }
});


it("checks the PATH installation used by an explicit command separately from the adapter’s preferred installation", async () => {
  const worker = machine();
  const alternate = { ...worker.item, path: "/other/bin/example", version: "1.9.0" };
  worker.pathInstallation.mockResolvedValue(alternate);
  const agent = await hireAgent(ctx, companyId, { name: "Planner", role: "general", harness: { kind: "fake", config: { command: "example" } } });
  await worker.list({ companyId });
  const explicit = await worker.list({ companyId, agentId: agent.id });
  expect(explicit.items[0]).toMatchObject({ path: alternate.path, version: alternate.version });
  await worker.tick();
  const checked = worker.release.mock.calls.map(([{ path, version }]) => [path, version]);
  expect(checked).toEqual(expect.arrayContaining([[alternate.path, alternate.version], [worker.item.path, worker.item.version]]));
});

it("checks company and assigned agent models on a new Flywheel version before anyone opens settings", async () => {
  const agent = await hireAgent(ctx, companyId, { role: "general" });
  await ctx.db.update(agents).set({ harness: { kind: "fake", config: {} } }).where(eq(agents.id, agent.id));
  const first = machine("worker", "1");
  await first.tick();
  expect(first.discoverModels).toHaveBeenCalledTimes(2);
  const restart = machine("worker", "1");
  await restart.tick();
  expect(restart.discoverModels).not.toHaveBeenCalled();
  const upgraded = machine("worker", "2");
  await upgraded.tick();
  expect(upgraded.discoverModels).toHaveBeenCalledTimes(2);
  expect(upgraded.release).toHaveBeenCalledTimes(1);
});

it("discovers a direct CLI upgrade with settings closed across a worker restart", async () => {
  const first = machine("worker");
  await first.tick();
  const restarted = machine("worker");
  restarted.item.version = "2.0.0";
  await restarted.tick();
  expect(restarted.release).toHaveBeenCalledTimes(1);
  expect(restarted.discoverModels).toHaveBeenCalledTimes(1);
});

import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { harnessObservations, harnessRuntimes } from "@hindsightai/db";
import type { DetectedHarness } from "@hindsightai/shared";
import { createCompany, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
const worker = "worker-one";
const harness: DetectedHarness = {
  kind: "codex_local", label: "Codex", status: "ready", binary: "codex", path: "/bin/codex", version: "0.145.0",
  account: null, adapter: true, install: null, apiKeyEnv: "OPENAI_API_KEY", models: [], defaultModel: null, fields: [],
};
const refresh = (target: Record<string, string> = {}, headers?: Record<string, string>) =>
  ctx.request("POST", "/api/v1/instance/harnesses/refresh", { companyId, kind: harness.kind, runtimeId: worker, ...target }, headers);

beforeAll(async () => { ctx = await createTestContext({ processRole: "api" }); });
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  await ctx.db.insert(harnessRuntimes).values([worker, "worker-two"].map(id => ({
    id, seenAt: new Date(), inventory: { items: [harness], recommended: harness.kind }, revisions: {},
  })));
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(() => ctx.close());

it("requires agents:configure before queuing a check", async () => {
  vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("viewer");
  const response = await refresh();
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: { details: { capability: "agents:configure" } } });
  expect(await ctx.db.select().from(harnessObservations)).toHaveLength(0);
});

it("checks membership in the submitted organization and rejects agents owned by another organization", async () => {
  const other = await createCompany(ctx, { name: "Research", slug: "research" });
  const agent = await hireAgent(ctx, other.id, { role: "general" });
  vi.spyOn(ctx.slots.TENANCY, "role").mockImplementation(async (_user, org) => org.id === companyId ? "admin" : null);
  expect((await refresh({ companyId: other.id })).status).toBe(403);
  expect((await refresh({ agentId: agent.id })).status).toBe(404);
  expect(await ctx.db.select().from(harnessObservations)).toHaveLength(0);
});

it("rejects an agent principal even for its own configuration", async () => {
  const agent = await hireAgent(ctx, companyId, { role: "general" });
  expect((await refresh({ agentId: agent.id }, { authorization: `Bearer ${agent.apiKey.token}` })).status).toBe(403);
  expect(await ctx.db.select().from(harnessObservations)).toHaveLength(0);
});

it("queues an authorized check only on the selected runtime and reports offline targets", async () => {
  vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("admin");
  expect((await refresh({ runtimeId: "offline" })).status).toBe(404);
  expect(await ctx.db.select().from(harnessObservations)).toHaveLength(0);
  const response = await refresh();
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({});
  const rows = await ctx.db.select().from(harnessObservations);
  expect(rows).toHaveLength(2);
  expect(rows.map(row => [row.runtimeId, row.companyId, row.operation])).toEqual(
    expect.arrayContaining([[worker, null, "release"], [worker, companyId, "models"]]),
  );
});

it("requires configuration access across organizations before queuing a fleet check", async () => {
  await createCompany(ctx, { name: "Custom team", slug: "custom-test" });
  vi.spyOn(ctx.slots.TENANCY, "role").mockImplementation(async (_user, org) => org.id === companyId ? "admin" : "viewer");
  const response = await ctx.request("POST", "/api/v1/instance/harnesses/check-installed?kind=codex_local");
  expect(response.status).toBe(403);
  expect(await ctx.db.select().from(harnessObservations)).toHaveLength(0);
});

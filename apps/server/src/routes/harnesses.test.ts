import { createCompany, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  // Without HOS_FAKE_ADAPTER the hire default is the registry's recommendation, which never probes here.
  ctx = await createTestContext({ fakeAdapter: false }, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

describe("harness registry", () => {
  it("lists the registered harnesses with status, config schemas, and the recommendation (none under the test registry, which never probes)", async () => {
    const body = await (await ctx.request("GET", "/api/v1/instance/harnesses")).json();
    expect(body.items.map((h: { kind: string; status: string }) => [h.kind, h.status])).toEqual([["claude_local", "missing"], ["codex_local", "missing"], ["process", "ready"], ["http", "ready"], ["fake", "ready"]]);
    expect(body.items.find((h: { kind: string }) => h.kind === "process").fields.map((f: { key: string }) => f.key)).toEqual(["command", "args", "cwd", "timeoutSec"]);
    expect(body.items.find((h: { kind: string }) => h.kind === "claude_local")).toMatchObject({ binary: "claude", install: expect.stringContaining("claude"), apiKeyEnv: "ANTHROPIC_API_KEY", adapter: true });
    expect(body.recommended).toBeNull();
  });
  it("hire without a harness gets `process` under the test registry; patching an unknown kind is 400; test-environment runs the adapter's checks", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "W" });
    expect(agent.harness).toEqual({ kind: "process", config: {} });
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}`, { harness: { kind: "nope", config: {} } })).status).toBe(400);
    const patched = await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}`, { harness: { kind: "process", config: { command: process.execPath } } });
    expect((await patched.json()).harness).toEqual({ kind: "process", config: { command: process.execPath } });
    const test = await (await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/test-environment`)).json();
    expect(test).toMatchObject({ harness: "process", status: "pass" });
  });
});

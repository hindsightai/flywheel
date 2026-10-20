import type { EnvironmentCapabilities } from "@hindsight-os/shared";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const capabilities = async (companyId: string): Promise<EnvironmentCapabilities> =>
  (await (await ctx.request("GET", `/api/v1/companies/${companyId}/environments/capabilities`)).json()) as EnvironmentCapabilities;

describe("what this server can actually do, declared rather than assumed", () => {
  it("reports the drivers, the per-harness matrix and each provider's own declaration", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const body = await capabilities(company.id);
    expect(body.drivers).toEqual(["local", "ssh", "sandbox"]);
    expect(body.harnesses.find((h) => h.kind === "process")?.drivers).toEqual({ local: "supported", ssh: "supported", sandbox: "supported" });
    expect(body.harnesses.find((h) => h.kind === "claude_local")?.drivers).toEqual({ local: "supported", ssh: "unsupported", sandbox: "unsupported" });
    // Only the fake is registered in this task; the two real providers each add a line to the registry and
    // extend this list in their own step.
    expect(body.providers.map((p) => p.key)).toEqual(["fake"]);
  });

  it("no config field anywhere declares a default that is a credential", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const body = await capabilities(company.id);
    for (const p of body.providers) for (const f of p.configFields) if (f.kind === "secret") expect(f.default).toBeUndefined();
  });

  it("the capabilities segment is a route and not an environment id", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("GET", `/api/v1/companies/${company.id}/environments/capabilities`);
    expect(res.status).toBe(200);
    // A literal read as an `{id}` would be a 400 from the uuid param, or a 404 from the lookup; either way the
    // body would carry an `error` and no driver list.
    expect(Object.keys((await res.json()) as Record<string, unknown>).sort()).toEqual(["drivers", "harnesses", "providers"]);
  });
});

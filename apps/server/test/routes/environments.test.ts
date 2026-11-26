import { anEnvironment, asAgent, createCompany, hireAgent, theLocalEnvironment } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

describe("environments", () => {
  it("creates an ssh environment and never returns a credential", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await ctx.services.secrets.put(company.id, "BUILD_BOX_KEY", "-----BEGIN OPENSSH PRIVATE KEY-----");
    const env = await anEnvironment(ctx, company.id);
    const body = JSON.stringify(await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments/${env.id}`)).json());
    expect(body).toContain("BUILD_BOX_KEY");
    expect(body).not.toContain("BEGIN OPENSSH");
  });

  it("refuses a config that puts a value where a key belongs", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/environments`, {
      name: "Leaky",
      driver: "ssh",
      config: { host: "h", user: "u", privateKey: "-----BEGIN OPENSSH PRIVATE KEY-----" },
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("environment_invalid_config");
  });

  it("refuses a secret reference to a key the company has not got", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/environments`, {
      name: "Missing",
      driver: "ssh",
      config: { host: "h", user: "u", privateKey: { secretKey: "NOPE" } },
    });
    expect(res.status).toBe(422);
  });

  it("refuses a sandbox environment while no provider of that key is registered", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/environments`, { name: "Cloud", driver: "sandbox", provider: "modal", config: {} });
    expect(res.status).toBe(422);
  });

  it("two environments cannot share a name, and a second local is refused by the database", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await anEnvironment(ctx, company.id, { name: "Box", config: { host: "h", user: "u" } });
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/environments`, { name: "Box", driver: "ssh", config: { host: "h", user: "u" } })).status).toBe(409);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/environments`, { name: "Second local", driver: "local" })).status).toBe(409);
  });

  it("making one environment the default takes the flag off the other, in one transaction", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const local = await theLocalEnvironment(ctx, company.id);
    const box = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/environments/${box.id}`, { isDefault: true });
    const items = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments`)).json()) as { items: Array<{ id: string; isDefault: boolean }> }).items;
    expect(items.filter((e) => e.isDefault).map((e) => e.id)).toEqual([box.id]);
    expect(items.find((e) => e.id === local.id)?.isDefault).toBe(false);
  });

  it("says what deleting would take with it before it is deleted", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const box = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", environmentId: box.id })) as { id: string; name: string };
    const impact = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/environments/${box.id}/delete-impact`)).json()) as {
      agents: Array<{ id: string }>;
      isDefault: boolean;
    };
    expect(impact.agents.map((a) => a.id)).toEqual([agent.id]);
    expect(impact.isDefault).toBe(false);
  });

  it("deleting an environment leaves its agents running in the company default rather than broken", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const box = await anEnvironment(ctx, company.id, { config: { host: "h", user: "u" } });
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", environmentId: box.id })) as { id: string };
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/environments/${box.id}`)).status).toBe(204);
    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()) as { environmentId: string | null };
    expect(after.environmentId).toBeNull();
  });

  it("refuses to delete the company default", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const local = await theLocalEnvironment(ctx, company.id);
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/environments/${local.id}`)).status).toBe(409);
  });

  it("an agent key cannot see an environment at all", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer" })) as { id: string };
    // `keys`, not `agentKeys`: that is the name the services object returns at `apps/server/src/app.ts`.
    const key = await ctx.services.keys.issueForAgent(company.id, agent.id, "test", "standing");
    const res = await ctx.request("GET", `/api/v1/companies/${company.id}/environments`, undefined, asAgent(key.token));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("operator_only");
  });
});

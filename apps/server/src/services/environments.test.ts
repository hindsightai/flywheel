import { findEnvironment, type EnvironmentRow } from "../repos/environments";
import { anEnvironment, createCompany, theLocalEnvironment } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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
      config: { host: "build.internal", user: "hos", remoteCwd: "/srv/work", privateKey: { secretKey: "BUILD_BOX_KEY" } },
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

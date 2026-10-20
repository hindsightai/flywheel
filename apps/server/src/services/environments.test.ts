import { createCompany, theLocalEnvironment } from "../test/fixtures";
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

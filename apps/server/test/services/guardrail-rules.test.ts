import { ORGANIZATION_DEFAULT_RULES } from "@hindsight-os/shared";
import { ensureDefaultRulesOfEveryOrganization } from "../../src/services/guardrail-rules";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "guardrailrules" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const quiet = { error: () => {} } as never;
const start = () => ensureDefaultRulesOfEveryOrganization(ctx.db, ctx.services.rules, quiet);
const withNoAct = async () => (await ctx.services.rules.list(companyId)).filter((rule) => rule.businessFunctionId === null && rule.act === null && rule.status === "active");

/** Every organization has the rule, also an organization that makes no new function. */
describe("the default rule with no act, at the start of the server", () => {
  it("is written for an organization that never had it, 1 time", async () => {
    expect(await withNoAct()).toEqual([]);
    await start();
    await start();
    expect((await withNoAct()).map((rule) => [rule.text, rule.source])).toEqual(ORGANIZATION_DEFAULT_RULES.map((rule) => [rule.text, "guardrail"]));
  });

  it("keeps the person's text after a change, and writes no second rule", async () => {
    await start();
    const [rule] = await withNoAct();
    await ctx.services.rules.change(companyId, rule!.id, { text: "Never write what I decided. Quote my words.", reason: "My own words" }, person());
    await start();
    expect((await withNoAct()).map((one) => one.text)).toEqual(["Never write what I decided. Quote my words."]);
  });

  it("does not come back after the person removed it", async () => {
    await start();
    const [rule] = await withNoAct();
    await ctx.services.rules.drop(companyId, rule!.id, person(), "Not needed");
    await start();
    expect(await withNoAct()).toEqual([]);
  });
});

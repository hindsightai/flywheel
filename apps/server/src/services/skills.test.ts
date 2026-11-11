import { and, eq } from "drizzle-orm";
import { businessFunctions } from "@hindsight-os/db";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "skillsservice" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const installEntry = (key: string) => ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {} }, { kind: "user", id: ctx.operator.id });
const skillSlugs = async (agentId: string) => (await ctx.services.skills.forAgent(companyId, agentId)).map((skill) => skill.slug);
const setTrait = (functionId: string, hasArms: boolean) => ctx.db.update(businessFunctions).set({ hasArms }).where(eq(businessFunctions.id, functionId));

describe("the skills in an agent's prompt", () => {
  it("gives testing-a-strategy only to agents of a function that tests", async () => {
    const made = await installEntry("start-from-nothing");
    const lead = made.agentIds[0]!;
    await setTrait(made.businessFunctionId, false);
    expect(await skillSlugs(lead)).not.toContain("testing-a-strategy");
    await setTrait(made.businessFunctionId, true);
    expect(await skillSlugs(lead)).toContain("testing-a-strategy");
    await setTrait(made.businessFunctionId, false);
    expect(await skillSlugs(lead)).not.toContain("testing-a-strategy");
  });

  it("keeps every other skill when testing is off", async () => {
    const made = await installEntry("start-from-nothing");
    const lead = made.agentIds[0]!;
    await setTrait(made.businessFunctionId, true);
    const on = await skillSlugs(lead);
    await setTrait(made.businessFunctionId, false);
    expect(await skillSlugs(lead)).toEqual(on.filter((slug) => slug !== "testing-a-strategy"));
  });

  it("gives the skill to a YouTube agent, whose entry has testing on", async () => {
    const made = await installEntry("run-a-youtube-channel");
    const [row] = await ctx.db.select().from(businessFunctions).where(and(eq(businessFunctions.id, made.businessFunctionId)));
    expect(row?.hasArms).toBe(true);
    const slugs = await Promise.all(made.agentIds.map(skillSlugs));
    expect(slugs.some((list) => list.includes("testing-a-strategy"))).toBe(true);
  });
});

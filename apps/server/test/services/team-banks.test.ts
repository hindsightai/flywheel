import { defaultBankId } from "../../src/slots/defaults";
import { eq } from "drizzle-orm";
import { businessFunctions, pipelines, teams as teamsTable } from "@hindsightai/db";
import { createBusinessFunction, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let teamId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "teambanks" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
  teamId = (await createTeam(ctx, companyId, { name: "Media Network", slug: "media-network", agentIds: [writer.id] })).id;
});
afterAll(() => ctx.close());

describe("one bank for each team", () => {
  it("a new team gets its own bank, with the disposition of the organization", async () => {
    const bank = ctx.hindsight.banks.get(defaultBankId("acme", "media-network", teamId));
    expect(bank?.disposition).toEqual({ skepticism: 3, literalism: 3, empathy: 3 });
    const [row] = await ctx.db.query.teams.findMany({ where: (t, { eq: is }) => is(t.id, teamId) });
    expect(row?.hindsightBankId).toBe(defaultBankId("acme", "media-network", teamId));
    // The organization keeps no bank.
    expect(ctx.hindsight.banks.has("flywheel-acme")).toBe(false);
  });

  it("a team with no bank gets its bank, with the purpose of the plan, when its plan changes", async () => {
    const person = { kind: "user" as const, id: ctx.operator.id };
    const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Videos", slug: "videos" });
    const pipelineId = (await ctx.db.insert(pipelines).values({ id: crypto.randomUUID(), companyId, key: "videos", name: "Videos", description: "", intakeForm: [], businessFunctionId: fn.id }).returning())[0]!.id;
    await ctx.db.update(businessFunctions).set({ pipelineId }).where(eq(businessFunctions.id, fn.id));
    const plan = await ctx.services.documents.create(companyId, { ownerKind: "pipeline", ownerId: pipelineId, key: "plan", title: "Plan", body: "Publish one video a week." }, person);
    await ctx.db.update(teamsTable).set({ hindsightBankId: null }).where(eq(teamsTable.id, teamId));
    ctx.hindsight.reset();

    await ctx.services.documents.revise(companyId, plan.id, { body: "Publish two videos a week.", summary: "One video a week is too slow." }, person);
    const bankOfTeam = async () => (await ctx.db.query.teams.findMany({ where: (t, { eq: is }) => is(t.id, teamId) }))[0]?.hindsightBankId;
    const deadline = Date.now() + 5000;
    while ((await bankOfTeam()) === null && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    expect(await bankOfTeam()).toBe(defaultBankId("acme", "media-network", teamId));
    expect(ctx.hindsight.banks.get(defaultBankId("acme", "media-network", teamId))?.reflectMission).toBe("Publish two videos a week.");
  });
});

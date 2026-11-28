import { eq } from "drizzle-orm";
import { businessFunctions, pipelines, teams as teamsTable } from "@hindsight-os/db";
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
  it("a new team gets its own bank, with the retain mission and the memory defense of every bank", async () => {
    const bank = ctx.hindsight.banks.get("hos-acme-media-network");
    expect(bank).toBeTruthy();
    expect(bank?.retainMission).toBeTruthy();
    expect(bank?.memoryDefense?.enabled).toBe(true);
    const [row] = await ctx.db.query.teams.findMany({ where: (t, { eq: is }) => is(t.id, teamId) });
    expect(row?.hindsightBankId).toBe("hos-acme-media-network");
    // The organization keeps no bank.
    expect(ctx.hindsight.banks.has("hos-acme")).toBe(false);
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
    expect(await bankOfTeam()).toBe("hos-acme-media-network");
    expect(ctx.hindsight.banks.get("hos-acme-media-network")?.reflectMission).toBe("Publish two videos a week.");
  });
});

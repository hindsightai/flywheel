import { and, eq } from "drizzle-orm";
import { businessFunctions, skills } from "@hindsight-os/db";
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

describe("a team owns its skills", () => {
  const actor = () => ({ kind: "user" as const, id: ctx.operator.id });
  const newTeam = (name: string) => ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {}, team: { kind: "new", name } }, actor());
  const skillsOfTeam = (teamId: string) => ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId)));
  const promptOf = async (agentId: string, slug: string) => (await ctx.services.skills.forAgent(companyId, agentId)).find((skill) => skill.slug === slug)?.body;
  const rewrite = async (skillId: string, line: string) => {
    const detail = await ctx.services.skills.get(companyId, skillId, null);
    const files = detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n\n${line}\n` } : file));
    return ctx.services.skills.write(companyId, skillId, { files, summary: "The findings say so" }, actor());
  };

  it("gives two teams of one entry two copies of each skill, each at version 1 from the catalog", async () => {
    const one = await newTeam("Team one");
    const two = await newTeam("Team two");
    const first = await skillsOfTeam(one.teamId);
    const second = await skillsOfTeam(two.teamId);
    expect(first.length).toBeGreaterThan(0);
    expect(second.map((row) => row.slug).sort()).toEqual(first.map((row) => row.slug).sort());
    expect(new Set([...first, ...second].map((row) => row.id)).size).toBe(first.length + second.length);
    for (const row of [...first, ...second]) expect(row.origin).toBe("catalog");
    const listed = await ctx.services.skills.list(companyId, null);
    for (const skill of listed.filter((row) => row.teamId === one.teamId)) expect(skill.currentVersion).toBe(1);
  });

  it("changes the prompt of team 1 with a version of team 1, and leaves team 2 as it was", async () => {
    const one = await newTeam("Team one");
    const two = await newTeam("Team two");
    const [skill] = (await skillsOfTeam(one.teamId)).filter((row) => row.slug !== "testing-a-strategy");
    const lead1 = one.agentIds[0]!;
    const lead2 = two.agentIds[0]!;
    const before = await promptOf(lead2, skill!.slug);
    expect(before).toBeDefined();
    await rewrite(skill!.id, "Team one learned this.");
    expect(await promptOf(lead1, skill!.slug)).toContain("Team one learned this.");
    expect(await promptOf(lead2, skill!.slug)).toBe(before);
  });

  it("keeps the edit of a team when a second entry in the same team names the same skill", async () => {
    const one = await newTeam("Team one");
    const [skill] = (await skillsOfTeam(one.teamId)).filter((row) => row.slug !== "testing-a-strategy");
    await rewrite(skill!.id, "Team one learned this.");
    await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "Second", variables: {}, team: { kind: "existing", teamId: one.teamId } }, actor());
    const after = await ctx.services.skills.get(companyId, skill!.id, null);
    expect(after.currentVersion).toBe(2);
    expect(after.files.find((file) => file.path === "SKILL.md")?.body).toContain("Team one learned this.");
  });

  it("lists only the skills of one team, with the reason of the last change", async () => {
    const one = await newTeam("Team one");
    const two = await newTeam("Team two");
    const [skill] = await skillsOfTeam(one.teamId);
    await rewrite(skill!.id, "Team one learned this.");
    const listed = await ctx.services.skills.list(companyId, null, { teamId: one.teamId });
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.every((row) => row.teamId === one.teamId)).toBe(true);
    expect(listed.some((row) => row.teamId === two.teamId)).toBe(false);
    const changed = listed.find((row) => row.id === skill!.id);
    expect(changed?.lastChange?.summary).toBe("The findings say so");
    expect(changed?.lastChange?.author).toEqual(actor());
    expect(changed?.agentIds.length).toBeGreaterThan(0);
  });

  it("refuses to give a skill of team 1 to an agent of team 2", async () => {
    const one = await newTeam("Team one");
    const two = await newTeam("Team two");
    const [skill] = await skillsOfTeam(one.teamId);
    await expect(ctx.services.skills.giveToAgent(companyId, two.agentIds[0]!, skill!.id, null)).rejects.toThrow(/team/);
    await expect(ctx.services.skills.putAgents(companyId, skill!.id, [two.agentIds[0]!], null)).rejects.toThrow(/team/);
  });

  it("deletes the skills of a team with the team", async () => {
    const one = await newTeam("Team one");
    const two = await newTeam("Team two");
    expect((await skillsOfTeam(one.teamId)).length).toBeGreaterThan(0);
    await ctx.services.functionRemoval.removeTeam(companyId, one.teamId, actor());
    expect(await skillsOfTeam(one.teamId)).toEqual([]);
    expect((await skillsOfTeam(two.teamId)).length).toBeGreaterThan(0);
  });
});

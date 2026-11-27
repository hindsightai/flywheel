import { and, eq } from "drizzle-orm";
import { agentSkills, skills } from "@hindsight-os/db";
import { findSolution, START_FROM_NOTHING, type Solution } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { TESTING_SKILLS } from "../../src/services/skills";

/** A new lead of a team gets the skills that the lead role of each function's entry holds. */
let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "leadskills" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const ENTRY = findSolution("watch-competitors")!;
/** The skills that the entry gives to its lead role. A testing skill reaches a run only on a team that tests. */
const leadSkillsOf = (solution: Solution): string[] => {
  const role = solution.roles.find((candidate) => candidate.lead)!;
  return solution.skills.filter((declared) => declared.roles.includes(role.key) && !TESTING_SKILLS.includes(declared.slug)).map((declared) => declared.slug);
};
const anAgent = async (name: string) => ((await hireAgent(ctx, companyId, { role: "general", name })) as { id: string }).id;
const readBy = async (agentId: string) => (await ctx.services.skills.forAgent(companyId, agentId)).map((skill) => skill.slug);
/** The skills of the team that the agent holds. */
const heldOf = async (agentId: string, teamId: string) =>
  (await ctx.db.select({ slug: skills.slug }).from(agentSkills).innerJoin(skills, eq(skills.id, agentSkills.skillId)).where(and(eq(agentSkills.agentId, agentId), eq(skills.teamId, teamId)))).map((row) => row.slug);
const patchTeam = (teamId: string, body: unknown) => ctx.request("PATCH", `/api/v1/companies/${companyId}/teams/${teamId}`, body);
/** A team from a catalog entry, with its lead and a second agent of the team. */
async function anInstalledTeam() {
  const made = await ctx.services.solutions.instantiate(companyId, ENTRY.key, { name: "", variables: {}, team: { kind: "new", name: "Watchers" } }, person());
  const lead = made.agentIds[0]!;
  const second = await anAgent("Second");
  expect((await patchTeam(made.teamId, { agentIds: [lead, second] })).status).toBe(200);
  return { teamId: made.teamId, lead, second };
}

describe("an agent that becomes the lead of a team", () => {
  it("gets the skills of the lead role of the team's catalog entry, and the earlier lead keeps them", async () => {
    const { teamId, lead, second } = await anInstalledTeam();
    const wanted = leadSkillsOf(ENTRY);
    expect(wanted.length).toBeGreaterThan(0);
    expect(await readBy(lead)).toEqual(expect.arrayContaining(wanted));
    expect((await readBy(second)).filter((slug) => wanted.includes(slug))).toEqual([]);

    const changed = await patchTeam(teamId, { leadAgentId: second });
    expect(changed.status, await changed.clone().text()).toBe(200);

    expect(await readBy(second)).toEqual(expect.arrayContaining(wanted));
    expect(await readBy(lead)).toEqual(expect.arrayContaining(wanted));
    // The new lead holds the copies of the team that the install made. No second copy exists.
    const copies = await ctx.db.select({ slug: skills.slug }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId)));
    expect(new Set(copies.map((row) => row.slug)).size).toBe(copies.length);
  });

  it("gets the lead skills of the entry for a team built by hand when the function has no entry, and the earlier lead keeps its skills", async () => {
    const first = await anAgent("First");
    const second = await anAgent("Second");
    const teamId = (await createTeam(ctx, companyId, { name: "By hand", slug: "by-hand", leadAgentId: first, agentIds: [first, second] })).id;
    await createBusinessFunction(ctx, companyId, { teamId, name: "Work by hand", slug: "work-by-hand" });
    const before = await heldOf(first, teamId);
    const wanted = leadSkillsOf(START_FROM_NOTHING);
    expect((await readBy(second)).filter((slug) => wanted.includes(slug))).toEqual([]);

    const changed = await patchTeam(teamId, { leadAgentId: second });
    expect(changed.status, await changed.clone().text()).toBe(200);

    expect(await readBy(second)).toEqual(expect.arrayContaining(wanted));
    expect(await heldOf(first, teamId)).toEqual(expect.arrayContaining(before));
  });

  it("gets no skill of the team when it is an agent of another team", async () => {
    const { teamId } = await anInstalledTeam();
    const outsider = await anAgent("Outsider");
    await createTeam(ctx, companyId, { name: "Other", slug: "other", leadAgentId: null, agentIds: [outsider] });
    const before = await readBy(outsider);

    const changed = await patchTeam(teamId, { leadAgentId: outsider });
    expect(changed.status, await changed.clone().text()).toBe(200);

    expect(await heldOf(outsider, teamId)).toEqual([]);
    expect(await readBy(outsider)).toEqual(before);
  });

  it("does not become the lead when the skill policy refuses a skill of the lead role", async () => {
    const { teamId, lead, second } = await anInstalledTeam();
    // The allowed list has no skill of the lead role.
    const policy = await ctx.request("PUT", `/api/v1/companies/${companyId}/skill-policy`, { allowedSlugs: ["memory-protocol"] });
    expect(policy.status, await policy.clone().text()).toBe(200);

    const changed = await patchTeam(teamId, { leadAgentId: second });

    expect(changed.status).toBe(409);
    expect((await ctx.services.teams.get(companyId, teamId)).leadAgentId).toBe(lead);
    expect(await heldOf(second, teamId)).toEqual([]);
  });
});

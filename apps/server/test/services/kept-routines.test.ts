import { agentSkills, businessFunctions, routines as routinesTable, routineSkills, routineTriggers, skills } from "@hindsight-os/db";
import type { Routine } from "@hindsight-os/shared";
import { and, eq, isNotNull } from "drizzle-orm";
import { createBusinessFunction, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { KEPT_ROUTINES } from "../../src/services/kept-routines";
import { nextDueAt } from "../../src/services/routine-schedule";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const daily = { kind: "cron", expression: "0 7 * * *", timeZone: "America/Chicago" } as const;

async function anAgent(name: string): Promise<string> {
  return ((await hireAgent(ctx, companyId, { role: "general", name })) as { id: string }).id;
}

async function aTeam(slug: string, leadAgentId: string | null, agentIds: string[] = leadAgentId ? [leadAgentId] : []): Promise<string> {
  return (await createTeam(ctx, companyId, { name: slug, slug, leadAgentId, agentIds })).id;
}

async function aFunction(teamId: string, slug = "example-channel"): Promise<string> {
  return (await createBusinessFunction(ctx, companyId, { teamId, name: "Example channel", slug, commitment: { kind: "clock_slot", times: ["08:00"], timezone: "America/Chicago" } })).id;
}

/** The kept routines of the function, as the API shows them. */
async function keptOf(businessFunctionId: string): Promise<Routine[]> {
  return (await ctx.services.routines.list(companyId)).filter((routine) => routine.businessFunctionId === businessFunctionId && routine.keptKey !== null);
}

async function patch(path: string, body: unknown): Promise<void> {
  const res = await ctx.request("PATCH", `${base()}${path}`, body);
  if (res.status !== 200) throw new Error(`PATCH ${path} failed with ${res.status}: ${await res.text()}`);
}

describe("the routines that the server keeps (plan 2026-11-24, Part C)", () => {
  it("a new business function with a lead gets Plan the schedule, assigned to the lead, once a day, with planning-the-schedule-of-a-goal", async () => {
    const leadId = await anAgent("Lead");
    const before = new Date();
    const functionId = await aFunction(await aTeam("media", leadId));
    const [routine] = await keptOf(functionId);
    expect(await keptOf(functionId)).toHaveLength(1);
    expect(routine).toMatchObject({
      name: "Plan the schedule",
      keptKey: "plan-the-schedule",
      agentId: leadId,
      enabled: true,
      skipWhenOpen: true,
      onMissed: "skip",
      instructions: KEPT_ROUTINES[0]!.instructions,
    });
    expect(routine!.instructions.split("\n")[0]).toBe("1. Call read_plan_needs with your business function's id.");
    expect(routine!.skills.map((skill) => skill.slug)).toEqual(["planning-the-schedule-of-a-goal"]);
    expect(routine!.triggers).toEqual([expect.objectContaining({ kind: "schedule", enabled: true, schedule: daily })]);
    // The first run is the next 07:00 in Chicago. The routine does not run at once.
    const [trigger] = await ctx.db.select().from(routineTriggers).where(eq(routineTriggers.routineId, routine!.id));
    expect(trigger!.nextDueAt!.getTime()).toBe(nextDueAt(daily, before)!.getTime());
    expect(trigger!.nextDueAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("it installs planning-the-schedule-of-a-goal for a lead that does not have it", async () => {
    const leadId = await anAgent("Lead");
    const teamId = await aTeam("media", leadId);
    expect(await ctx.db.select().from(skills).where(and(eq(skills.teamId, teamId), eq(skills.slug, "planning-the-schedule-of-a-goal")))).toEqual([]);
    await aFunction(teamId);
    const [skill] = await ctx.db.select().from(skills).where(and(eq(skills.teamId, teamId), eq(skills.slug, "planning-the-schedule-of-a-goal")));
    expect(skill).toMatchObject({ origin: "catalog" });
    expect(await ctx.db.select().from(agentSkills).where(and(eq(agentSkills.skillId, skill!.id), eq(agentSkills.agentId, leadId)))).toHaveLength(1);
  });

  it("running it twice creates one routine", async () => {
    const functionId = await aFunction(await aTeam("media", await anAgent("Lead")));
    expect(await ctx.db.transaction((tx) => ctx.services.keptRoutines.ensureKeptRoutinesWithin(tx, companyId, functionId))).toBe(0);
    expect(await ctx.services.keptRoutines.ensureAll()).toBe(0);
    expect(await keptOf(functionId)).toHaveLength(1);
    // The startup step creates the routine of a function made before this version.
    await ctx.db.delete(routinesTable).where(and(eq(routinesTable.businessFunctionId, functionId), isNotNull(routinesTable.keptKey)));
    expect(await ctx.services.keptRoutines.ensureAll()).toBe(1);
    expect(await ctx.services.keptRoutines.ensureAll()).toBe(0);
    expect(await keptOf(functionId)).toHaveLength(1);
  });

  it("a new lead gets the routine that the old lead had", async () => {
    const oldLead = await anAgent("Old lead");
    const newLead = await anAgent("New lead");
    const functionId = await aFunction(await aTeam("media", oldLead));
    const [had] = await keptOf(functionId);
    expect(had!.agentId).toBe(oldLead);
    await patch(`/business-functions/${functionId}`, { teamId: await aTeam("studio", newLead) });
    const after = await keptOf(functionId);
    expect(after.map((routine) => ({ id: routine.id, agentId: routine.agentId }))).toEqual([{ id: had!.id, agentId: newLead }]);
    const revisions = await ctx.services.routines.revisions(companyId, had!.id);
    expect(revisions.map((revision) => revision.summary)).toContain("The lead of the business function changed.");
  });

  it("a function that moves to another team gives its routine the new team's planning-the-schedule-of-a-goal, and drops the old team's copy", async () => {
    const oldLead = await anAgent("Old lead");
    const newLead = await anAgent("New lead");
    const oldTeam = await aTeam("media", oldLead);
    const functionId = await aFunction(oldTeam);
    const skillOf = async (teamId: string) => (await ctx.db.select().from(skills).where(and(eq(skills.teamId, teamId), eq(skills.slug, "planning-the-schedule-of-a-goal"))))[0];
    const [had] = await keptOf(functionId);
    expect(had!.skills.map((skill) => skill.id)).toEqual([(await skillOf(oldTeam))!.id]);
    const newTeam = await aTeam("studio", newLead);
    expect(await skillOf(newTeam)).toBeUndefined();
    await patch(`/business-functions/${functionId}`, { teamId: newTeam });
    // The new team gets the skill for its lead, and the routine gives that copy.
    const installed = await skillOf(newTeam);
    expect(installed).toMatchObject({ origin: "catalog" });
    expect(await ctx.db.select().from(agentSkills).where(and(eq(agentSkills.skillId, installed!.id), eq(agentSkills.agentId, newLead)))).toHaveLength(1);
    const rows = await ctx.db.select().from(routineSkills).where(eq(routineSkills.routineId, had!.id));
    expect(rows.map((row) => row.skillId)).toEqual([installed!.id]);
    const revisions = await ctx.services.routines.revisions(companyId, had!.id);
    expect(revisions.map((revision) => revision.summary)).toContain("The business function moved to another team.");
  });

  it("a function that moves to a team with no lead drops the skill that the new team cannot read", async () => {
    const oldLead = await anAgent("Old lead");
    const functionId = await aFunction(await aTeam("media", oldLead));
    const [had] = await keptOf(functionId);
    await ctx.db.update(businessFunctions).set({ leadAgentId: null }).where(eq(businessFunctions.id, functionId));
    await patch(`/business-functions/${functionId}`, { teamId: await aTeam("studio", null) });
    expect(await ctx.db.select().from(routineSkills).where(eq(routineSkills.routineId, had!.id))).toEqual([]);
    // With no lead, the routine stays with the agent it had.
    expect((await keptOf(functionId)).map((routine) => routine.agentId)).toEqual([oldLead]);
  });

  it("a routine the Boss gave to another agent stays with that agent when the lead changes", async () => {
    const oldLead = await anAgent("Old lead");
    const newLead = await anAgent("New lead");
    const other = await anAgent("Writer");
    const teamId = await aTeam("media", oldLead, [oldLead, newLead, other]);
    const functionId = await aFunction(teamId);
    const [routine] = await keptOf(functionId);
    await patch(`/routines/${routine!.id}`, { agentId: other });
    await patch(`/teams/${teamId}`, { leadAgentId: newLead });
    expect((await keptOf(functionId)).map((kept) => kept.agentId)).toEqual([other]);
  });

  it("a function with no lead gets no routine; when its team gets a lead, it gets the routine", async () => {
    const leadId = await anAgent("Lead");
    const teamId = await aTeam("media", null, [leadId]);
    const functionId = await aFunction(teamId);
    expect(await keptOf(functionId)).toEqual([]);
    await patch(`/teams/${teamId}`, { leadAgentId: leadId });
    expect((await keptOf(functionId)).map((routine) => ({ name: routine.name, agentId: routine.agentId }))).toEqual([{ name: "Plan the schedule", agentId: leadId }]);
  });

  it("a change of the team lead with the team patch moves the routine to the new lead", async () => {
    const oldLead = await anAgent("Old lead");
    const newLead = await anAgent("New lead");
    const teamId = await aTeam("media", oldLead, [oldLead, newLead]);
    const functionId = await aFunction(teamId);
    const [had] = await keptOf(functionId);
    await patch(`/teams/${teamId}`, { leadAgentId: newLead });
    expect((await keptOf(functionId)).map((routine) => ({ id: routine.id, agentId: routine.agentId }))).toEqual([{ id: had!.id, agentId: newLead }]);
    // The team keeps the copy of the skill it had. The move installs no second copy.
    expect(await ctx.db.select().from(skills).where(and(eq(skills.teamId, teamId), eq(skills.slug, "planning-the-schedule-of-a-goal")))).toHaveLength(1);
  });
});

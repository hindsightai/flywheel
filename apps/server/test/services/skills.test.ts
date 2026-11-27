import { and, asc, eq } from "drizzle-orm";
import { agentSkills, businessFunctions, lessonSets, newId, pipelineStages, skillVersions, skills } from "@hindsight-os/db";
import { AgentSkillWrite, RoutineCreate } from "@hindsight-os/shared";
import { builtInOf, shippedSkills } from "@hindsight-os/skills-catalog";
import { LESSON_TOKEN_BUDGET, estimateTokens, lessonsSection } from "../../src/services/lessons";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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
  it("gives testing-two-values-of-a-choice only to agents of a function that tests", async () => {
    const made = await installEntry("start-from-nothing");
    const lead = made.agentIds[0]!;
    await setTrait(made.businessFunctionId, false);
    expect(await skillSlugs(lead)).not.toContain("testing-two-values-of-a-choice");
    await setTrait(made.businessFunctionId, true);
    expect(await skillSlugs(lead)).toContain("testing-two-values-of-a-choice");
    await setTrait(made.businessFunctionId, false);
    expect(await skillSlugs(lead)).not.toContain("testing-two-values-of-a-choice");
  });

  it("keeps every other skill when testing is off", async () => {
    const made = await installEntry("start-from-nothing");
    const lead = made.agentIds[0]!;
    await setTrait(made.businessFunctionId, true);
    const on = await skillSlugs(lead);
    await setTrait(made.businessFunctionId, false);
    expect(await skillSlugs(lead)).toEqual(on.filter((slug) => slug !== "testing-two-values-of-a-choice"));
  });

  it("gives the skill to a YouTube agent, whose entry has testing on", async () => {
    const made = await installEntry("run-a-youtube-channel");
    const [row] = await ctx.db.select().from(businessFunctions).where(and(eq(businessFunctions.id, made.businessFunctionId)));
    expect(row?.hasArms).toBe(true);
    const slugs = await Promise.all(made.agentIds.map(skillSlugs));
    expect(slugs.some((list) => list.includes("testing-two-values-of-a-choice"))).toBe(true);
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
    const [skill] = await skillsOfTeam(one.teamId);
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
    const [skill] = await skillsOfTeam(one.teamId);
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

describe("a built-in skill of an organization", () => {
  const actor = () => ({ kind: "user" as const, id: ctx.operator.id });
  const installed = (slug: string) => ctx.services.skills.install(companyId, slug, null, [], actor());

  it("says in the API that it is built in, and a skill that is not built in says no", async () => {
    expect((await installed("memory-protocol")).builtIn).toBe(true);
    expect((await installed("working-in-a-browser")).builtIn).toBe(false);
  });

  it("cannot be deleted, turned off or renamed, and its text can change", async () => {
    const skill = await installed("starting-and-ending-a-task");
    const refusal = "starting-and-ending-a-task is a built-in skill. Every agent reads it. You can change its text.";
    await expect(ctx.services.skills.remove(companyId, skill.id)).rejects.toThrow(`${refusal} You cannot delete it.`);
    await expect(ctx.services.skills.patch(companyId, skill.id, { enabled: false }, ctx.operator.id)).rejects.toThrow(`${refusal} You cannot turn it off.`);
    await expect(ctx.services.skills.rename(companyId, skill.id, "another-name", actor())).rejects.toThrow(`${refusal} You cannot rename it.`);
    const files = skill.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n\nRead the brief first.\n` } : file));
    expect(await ctx.services.skills.write(companyId, skill.id, { files, summary: "The person asked for it" }, actor())).toMatchObject({ builtIn: true, enabled: true, edited: true });
  });

  it("leaves a team's copy of the slug to the team: a person can delete it", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {}, team: { kind: "new", name: "Own copy" } }, actor());
    const body = "---\nname: memory-protocol\ndescription: The copy of the team.\n---\n\n# It\n\nThe method.\n";
    const [have] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, made.teamId), eq(skills.slug, "memory-protocol")));
    const copy = have?.id ?? (await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body }] }, actor(), { teamId: made.teamId })).id;
    expect((await ctx.services.skills.get(companyId, copy, null)).builtIn).toBe(false);
    await ctx.db.delete(agentSkills).where(eq(agentSkills.skillId, copy));
    await ctx.services.skills.remove(companyId, copy);
  });

  const slugs = () => builtInOf(shippedSkills).map((skill) => skill.slug);
  const ofOrganization = async () => (await ctx.services.skills.list(companyId, null)).filter((skill) => skill.teamId === null);
  const one = async (slug: string) => (await ofOrganization()).find((skill) => skill.slug === slug)!;

  it("is a skill of a new organization, with no team, from the catalog", async () => {
    const rows = await ofOrganization();
    expect(rows.map((skill) => skill.slug)).toEqual(slugs());
    for (const skill of rows) expect(skill, skill.slug).toMatchObject({ builtIn: true, origin: "catalog", enabled: true, edited: false, agentCount: 0 });
  });

  it("is written again when it is missing, and nothing is written when none is missing", async () => {
    await ctx.db.delete(skills).where(eq(skills.id, (await one("memory-protocol")).id));
    expect(await ctx.services.skills.ensureBuiltIn(companyId)).toEqual({ written: ["memory-protocol"], turnedOn: [] });
    expect(await ctx.services.skills.ensureBuiltIn(companyId)).toEqual({ written: [], turnedOn: [] });
    expect((await ofOrganization()).map((skill) => skill.slug)).toEqual(slugs());
  });

  it("is turned on again when it is off", async () => {
    await ctx.db.update(skills).set({ enabled: false }).where(eq(skills.id, (await one("memory-protocol")).id));
    expect(await ctx.services.skills.ensureBuiltIn(companyId)).toEqual({ written: [], turnedOn: ["memory-protocol"] });
    expect((await one("memory-protocol")).enabled).toBe(true);
  });

  it("keeps a row of its slug that a person wrote, and writes no second row", async () => {
    await ctx.db.delete(skills).where(eq(skills.id, (await one("memory-protocol")).id));
    const body = "---\nname: memory-protocol\ndescription: Open this when you use the memory.\n---\n\n# Ours\n\nOur own method.\n";
    const own = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body }] }, actor());
    expect(await ctx.services.skills.ensureBuiltIn(companyId)).toEqual({ written: [], turnedOn: [] });
    expect((await ofOrganization()).filter((skill) => skill.slug === "memory-protocol").map((skill) => [skill.id, skill.origin])).toEqual([[own.id, "authored"]]);
  });

  /** Makes the current version of a skill look older than the shipped file. */
  const makeOld = async (skillId: string) => {
    const [row] = await ctx.db.select({ versionId: skills.currentVersionId }).from(skills).where(eq(skills.id, skillId));
    await ctx.db.update(skillVersions).set({ declaredVersion: "0" }).where(eq(skillVersions.id, row!.versionId!));
  };
  const changeText = async (skillId: string) => {
    const detail = await ctx.services.skills.get(companyId, skillId, null);
    const files = detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n\nRead the brief first.\n` } : file));
    return ctx.services.skills.write(companyId, skillId, { files, summary: "The person asked for it" }, actor());
  };

  it("takes the shipped version at the start when nobody changed it, and keeps a copy that a person changed", async () => {
    const unchanged = await one("memory-protocol");
    const changed = await one("starting-and-ending-a-task");
    await changeText(changed.id);
    await makeOld(unchanged.id);
    await makeOld(changed.id);
    await ctx.services.skills.bringUpToShippedAll();
    expect(await one("memory-protocol")).toMatchObject({ currentVersion: unchanged.currentVersion + 1, updateAvailable: false, edited: false });
    // The write of the person made version 2. The start made no version.
    expect(await one("starting-and-ending-a-task")).toMatchObject({ currentVersion: 2, updateAvailable: true, edited: true });
  });

  it("takes the shipped version of a team's unchanged copy of any shipped skill", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {}, team: { kind: "new", name: "A team" } }, actor());
    const [copy] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, made.teamId), eq(skills.slug, "changing-the-plan")));
    await makeOld(copy!.id);
    await ctx.services.skills.bringUpToShippedAll();
    expect(await ctx.services.skills.get(companyId, copy!.id, null)).toMatchObject({ currentVersion: 2, updateAvailable: false, edited: false });
  });

  it("shows a row of its slug that a person wrote as changed, with an update that the person can take", async () => {
    await ctx.db.delete(skills).where(eq(skills.id, (await one("memory-protocol")).id));
    const body = "---\nname: memory-protocol\ndescription: Open this when you use the memory.\n---\n\n# Ours\n\nOur own method.\n";
    const own = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body }] }, actor());
    await ctx.services.skills.bringUpToShippedAll();
    expect(await one("memory-protocol")).toMatchObject({ id: own.id, builtIn: true, origin: "authored", edited: true, updateAvailable: true, currentVersion: 1 });
    const taken = await ctx.services.skills.installUpdate(companyId, own.id, actor());
    expect(taken).toMatchObject({ origin: "catalog", edited: false, updateAvailable: false, currentVersion: 2 });
    expect(taken.files[0]!.body).not.toContain("Our own method.");
  });
});

describe("the skills that every agent reads", () => {
  const actor = () => ({ kind: "user" as const, id: ctx.operator.id });
  const slugs = () => builtInOf(shippedSkills).map((skill) => skill.slug).sort();
  const organizationSkill = async (slug: string, extra = "") =>
    (await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: `---\nname: ${slug}\ndescription: Open this when a test needs ${slug}.\n${extra}---\n\n# ${slug}\n\nThe method of ${slug}.\n` }] }, actor())).id;
  /** A team with 1 agent that holds no skill. */
  const aTeam = async (name: string) => {
    const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {}, team: { kind: "new", name } }, actor());
    await ctx.db.delete(agentSkills).where(eq(agentSkills.agentId, made.agentIds[0]!));
    return { teamId: made.teamId, agent: made.agentIds[0]! };
  };
  const run = (agentId: string) => ctx.services.skills.forAgent(companyId, agentId);

  it("are the built-in skills, for an agent that holds no skill", async () => {
    const { agent } = await aTeam("No skill");
    const got = await run(agent);
    // No function of this team tests, so the testing skill stays out.
    expect(got.map((skill) => skill.slug).sort()).toEqual(slugs().filter((slug) => slug !== "testing-two-values-of-a-choice"));
    expect(got.every((skill) => skill.builtIn === true)).toBe(true);
  });

  it("gives the testing skill to an agent that holds no skill, only while a function of its team tests", async () => {
    const { teamId, agent } = await aTeam("Tests");
    expect((await run(agent)).map((skill) => skill.slug)).not.toContain("testing-two-values-of-a-choice");
    await ctx.db.update(businessFunctions).set({ hasArms: true }).where(eq(businessFunctions.teamId, teamId));
    expect((await run(agent)).map((skill) => skill.slug)).toContain("testing-two-values-of-a-choice");
  });

  it("are the team's copy of a built-in slug, also for an agent that does not hold that copy", async () => {
    const { teamId, agent } = await aTeam("Own copy");
    const [have] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, "memory-protocol")));
    const copy = have?.id ?? (await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: "---\nname: memory-protocol\ndescription: The copy of the team.\n---\n\n# It\n\nThe method.\n" }] }, actor(), { teamId })).id;
    await ctx.db.update(skills).set({ description: "The copy of the team." }).where(eq(skills.id, copy));
    expect((await run(agent)).find((skill) => skill.slug === "memory-protocol")?.description).toBe("The copy of the team.");
  });

  it("are on the agent's page, apart from the skills given to the agent", async () => {
    const { agent } = await aTeam("The page");
    const page = await ctx.services.skills.forAgentList(companyId, agent, null);
    expect(page.items).toEqual([]);
    expect(page.everyAgent.map((skill) => skill.slug)).toEqual(slugs());
    expect(page.required).toEqual([]);
  });

  it("are each organization skill that always prints, marked, and no other organization skill", async () => {
    const { agent } = await aTeam("Always");
    await organizationSkill("the-house-rules", "always: true\n");
    await organizationSkill("a-plain-skill");
    const got = await run(agent);
    expect(got.find((skill) => skill.slug === "the-house-rules")).toMatchObject({ always: true, body: expect.stringContaining("The method of the-house-rules.") });
    expect(got.map((skill) => skill.slug)).not.toContain("a-plain-skill");
    // The writing rules are a built-in skill that always prints.
    expect(got.filter((skill) => skill.always).map((skill) => skill.slug)).toEqual(["the-house-rules", "writing-for-a-reader"]);
  });

  it("do not hold a skill that always prints and is turned off", async () => {
    const { agent } = await aTeam("Off");
    const id = await organizationSkill("the-house-rules", "always: true\n");
    await ctx.services.skills.patch(companyId, id, { enabled: false }, ctx.operator.id);
    expect((await run(agent)).map((skill) => skill.slug)).not.toContain("the-house-rules");
  });

  it("read always for a built-in slug from the shipped file, so an edit of the copy cannot change it", async () => {
    const { agent } = await aTeam("Shipped flag");
    const own = (await ctx.services.skills.list(companyId, null)).find((skill) => skill.teamId === null && skill.slug === "asking-the-person-to-connect-a-tool")!;
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    const files = detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: file.body.replace("builtIn: true", "builtIn: true\nalways: true") } : file));
    expect(files[0]!.body).toContain("always: true");
    await ctx.services.skills.write(companyId, own.id, { files, summary: "A person added the flag" }, actor());
    const read = (await run(agent)).find((skill) => skill.slug === "asking-the-person-to-connect-a-tool");
    expect(read).toMatchObject({ builtIn: true });
    expect(read?.always).toBeUndefined();
  });
});

describe("an agent and a built-in skill that its team has no copy of", () => {
  const SLUG = "asking-the-person-to-connect-a-tool";
  const actor = () => ({ kind: "user" as const, id: ctx.operator.id });
  const aTeam = async (name: string) => {
    const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {}, team: { kind: "new", name } }, actor());
    return { teamId: made.teamId, agent: made.agentIds[0]! };
  };

  it("list_skills and get_skill show the organization's copy", async () => {
    const { agent } = await aTeam("Reads");
    const listed = (await ctx.services.skills.listForTeamOfAgent(companyId, agent)).items.find((skill) => skill.slug === SLUG);
    expect(listed).toMatchObject({ teamId: null, builtIn: true });
    expect((await ctx.services.skills.readForAgent(companyId, agent, SLUG)).files[0]!.path).toBe("SKILL.md");
  });

  it("write_skill makes the team's copy from the organization's version, and the organization's copy keeps its text", async () => {
    const { teamId, agent } = await aTeam("Writes");
    const read = await ctx.services.skills.readForAgent(companyId, agent, SLUG);
    const files = read.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n\nOur team asks on the first day.\n` } : file));
    const { held } = await ctx.services.skills.writeByAgent(companyId, { agentId: agent, runId: null }, AgentSkillWrite.parse({ slug: SLUG, files, reason: "The person said so" }));
    expect(held).toBe(false);
    const [copy] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, SLUG)));
    expect(await ctx.services.skills.get(companyId, copy!.id, null)).toMatchObject({ origin: "catalog", currentVersion: 2, edited: true, agentCount: 0, builtIn: false });
    expect((await ctx.services.skills.filesAt(companyId, copy!.id, 1))[0]!.body).toBe(read.files[0]!.body);
    expect((await ctx.services.skills.get(companyId, read.id, null)).currentVersion).toBe(read.currentVersion);
    expect((await ctx.services.skills.forAgent(companyId, agent)).find((skill) => skill.slug === SLUG)?.body).toContain("Our team asks on the first day.");
  });
  it("write_skill records that the first version of the team's copy is the organization's text, also after a person changed that text", async () => {
    const { teamId, agent } = await aTeam("History");
    const own = (await ctx.services.skills.list(companyId, null)).find((skill) => skill.teamId === null && skill.slug === SLUG)!;
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    await ctx.services.skills.write(companyId, own.id, { files: detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n\nThe person wrote this line.\n` } : file)), summary: "The person asked for it" }, actor());
    const read = await ctx.services.skills.readForAgent(companyId, agent, SLUG);
    const files = read.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n\nOur team asks on the first day.\n` } : file));
    await ctx.services.skills.writeByAgent(companyId, { agentId: agent, runId: null }, AgentSkillWrite.parse({ slug: SLUG, files, reason: "The person said so" }));
    const [copy] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, SLUG)));
    const written = await ctx.services.skills.get(companyId, copy!.id, null);
    expect(written.versions.map((version) => [version.versionNumber, version.summary])).toEqual([[2, "The person said so"], [1, "Copied from the organization's skill"]]);
    expect((await ctx.services.skills.filesAt(companyId, copy!.id, 1))[0]!.body).toContain("The person wrote this line.");
    expect(written).toMatchObject({ origin: "catalog", edited: true });
  });

  it("write_skill answers with a conflict when another agent makes the team's copy at the same time", async () => {
    const { teamId, agent } = await aTeam("Two writers");
    const read = await ctx.services.skills.readForAgent(companyId, agent, SLUG);
    const files = read.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n\nOur team asks on the first day.\n` } : file));
    let commitTheFirst = () => {};
    const gate = new Promise<void>((resolve) => (commitTheFirst = resolve));
    // The first writer has made the row of the team and has not committed.
    const first = ctx.db.transaction(async (tx) => {
      await tx.insert(skills).values({ id: newId(), companyId, teamId, slug: SLUG, name: SLUG, description: "The copy of the first writer.", origin: "catalog", originRef: SLUG });
      await gate;
    });
    const second = ctx.services.skills.writeByAgent(companyId, { agentId: agent, runId: null }, AgentSkillWrite.parse({ slug: SLUG, files, reason: "The person said so" }));
    const refused = expect(second).rejects.toMatchObject({ status: 409, message: `Another write made the skill ${SLUG} of this team at the same time. Read the skill again. Then write the change on that text.` });
    // The second writer waits on the row of the first. Then the first commits.
    for (;;) {
      const waiting = await ctx.sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
      if (waiting[0]!.n > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    commitTheFirst();
    await first;
    await refused;
  });
});

describe("plan Task B2: the lessons of a skill in an agent's prompt", () => {
  const actor = () => ({ kind: "user" as const, id: ctx.operator.id });
  /** An agent and one skill it reads. The lesson texts are placeholders. They teach no work. */
  async function agentAndSkill() {
    const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {} }, actor());
    const agentId = made.agentIds[0]!;
    const [first] = await ctx.services.skills.forAgent(companyId, agentId);
    const [row] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.slug, first!.slug)));
    return { agentId, skillId: row!.id, slug: first!.slug, plain: first!.body };
  }
  const bodyOf = async (agentId: string, slug: string) => (await ctx.services.skills.forAgent(companyId, agentId)).find((skill) => skill.slug === slug)?.body;
  const activate = async (skillId: string, texts: string[]) => {
    const set = await ctx.services.lessons.propose(companyId, { skillId }, texts.map((text) => ({ text, authority: "agent" as const })), "inputs");
    await ctx.services.lessons.activate(companyId, set.setId);
  };

  it("renders each active lesson as one bullet under #### Lessons, after the body", async () => {
    const { agentId, skillId, slug, plain } = await agentAndSkill();
    await activate(skillId, ["Lesson one", "Lesson two"]);
    expect(await bodyOf(agentId, slug)).toBe(`${plain}\n\n#### Lessons\n\n- Lesson one\n- Lesson two`);
  });

  it("renders nothing of a reverted set", async () => {
    const { agentId, skillId, slug, plain } = await agentAndSkill();
    await activate(skillId, ["Lesson one"]);
    await activate(skillId, ["Lesson two"]);
    await ctx.services.lessons.revert(companyId, { skillId });
    expect(await bodyOf(agentId, slug)).toBe(`${plain}\n\n#### Lessons\n\n- Lesson one`);
    // With every set reverted, no set is active, and the body is as it was written.
    await ctx.db.update(lessonSets).set({ status: "reverted" }).where(eq(lessonSets.skillId, skillId));
    expect(await bodyOf(agentId, slug)).toBe(plain);
  });

  it("leaves a skill with no lessons as it was", async () => {
    const { agentId, slug, plain } = await agentAndSkill();
    expect(await bodyOf(agentId, slug)).toBe(plain);
    expect(plain).not.toContain("#### Lessons");
  });

  it("stops at the token budget, and keeps the order of the set", async () => {
    const { agentId, skillId, slug } = await agentAndSkill();
    // Each lesson is 200 characters, about 51 tokens with its bullet. The budget of 500 tokens holds 9 of the 30.
    const texts = Array.from({ length: 30 }, (_, i) => `Lesson ${String(i).padStart(2, "0")} ${"x".repeat(190)}`);
    await activate(skillId, texts);
    const section = `#### Lessons${(await bodyOf(agentId, slug))!.split("#### Lessons")[1]!}`;
    const bullets = section.split("\n").filter((line) => line.startsWith("- "));
    expect(bullets).toEqual(texts.slice(0, 9).map((text) => `- ${text}`));
    expect(estimateTokens(section)).toBeLessThanOrEqual(LESSON_TOKEN_BUDGET);
  });
});

describe("lessonsSection", () => {
  it("is empty with no lessons, and puts each lesson on one line", () => {
    expect(lessonsSection([])).toBe("");
    expect(lessonsSection(["Two\nlines"])).toBe("#### Lessons\n\n- Two lines");
  });

  it("never spends more than its budget", () => {
    const texts = Array.from({ length: 100 }, (_, i) => `Lesson ${i}`);
    for (const budget of [10, 50, 200, LESSON_TOKEN_BUDGET]) expect(estimateTokens(lessonsSection(texts, budget))).toBeLessThanOrEqual(budget);
    expect(lessonsSection(texts, 1)).toBe("");
  });
});

describe("review of Part B: lesson text stays inside its skill", () => {
  /** A Markdown line that opens a heading or a fence. Each one must stay text in the prompt. */
  const opensABlock = (line: string) => /^\s{0,3}(#{1,6}(\s|$)|`{3,}|~{3,})/.test(line);

  it("renders the lessons under #### Lessons, below the skill's ### heading", () => {
    expect(lessonsSection(["Lesson one"])).toBe("#### Lessons\n\n- Lesson one");
  });

  it("lets no lesson open a fence or a heading", () => {
    const section = lessonsSection(["```js", "# A heading", "## Another heading", "~~~", "Uses ``` inside", "Text\n## on a new line"]);
    const lines = section.split("\n");
    expect(lines.filter(opensABlock)).toEqual(["#### Lessons"]);
    // A list item can hold a block too: "- ```" or "- # x". The text after the marker must not open one.
    expect(lines.filter((line) => line.startsWith("- ")).map((line) => line.slice(2)).filter(opensABlock)).toEqual([]);
    expect(section).not.toMatch(/(^|[^\\])`{3}/m);
  });

  it("keeps the next skill as its own section in the prompt", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {} }, { kind: "user", id: ctx.operator.id });
    const agentId = made.agentIds[0]!;
    const before = await ctx.services.skills.forAgent(companyId, agentId);
    expect(before.length).toBeGreaterThan(1);
    const [row] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.slug, before[0]!.slug)));
    const set = await ctx.services.lessons.propose(companyId, { skillId: row!.id }, ["```js", "# A heading", "## Another heading"].map((text) => ({ text, authority: "agent" as const })), "inputs");
    await ctx.services.lessons.activate(companyId, set.setId);
    const after = await ctx.services.skills.forAgent(companyId, agentId);
    // The prompt renders each skill as `### Skill: slug` and then its body (runtime/prompt/skills.ts).
    const prompt = after.map((skill) => `### Skill: ${skill.slug}\n${skill.description}\n\n${skill.body}`).join("\n\n");
    expect(after.slice(1)).toEqual(before.slice(1));
    const fences = prompt.split("\n").filter((line) => /^\s{0,3}(`{3,}|~{3,})/.test(line)).length;
    const fencesBefore = before.map((skill) => skill.body).join("\n").split("\n").filter((line) => /^\s{0,3}(`{3,}|~{3,})/.test(line)).length;
    expect(fences).toBe(fencesBefore);
    expect(prompt).toContain(`### Skill: ${after[1]!.slug}`);
    expect(after[0]!.body.split("#### Lessons")[1]!.split("\n").filter(opensABlock)).toEqual([]);
  });
});

describe("plan Part A, Task A3: the files of a skill in an agent's prompt", () => {
  it("forAgent returns the other files of a skill, and not SKILL.md", async () => {
    const made = await installEntry("start-from-nothing");
    const agentId = made.agentIds[0]!;
    const [first] = await ctx.services.skills.forAgent(companyId, agentId);
    const [row] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.slug, first!.slug)));
    const detail = await ctx.services.skills.get(companyId, row!.id, null);
    const files = [...detail.files.filter((file) => file.path !== "examples/check.md"), { path: "examples/check.md", body: "Check it." }];
    await ctx.services.skills.write(companyId, row!.id, { files, summary: "Add an example" }, { kind: "user", id: ctx.operator.id });
    const after = (await ctx.services.skills.forAgent(companyId, agentId)).find((skill) => skill.slug === first!.slug);
    expect(after?.files).toContainEqual({ path: "examples/check.md", body: "Check it." });
    expect(after?.files.map((file) => file.path)).not.toContain("SKILL.md");
  });
});

describe("the skills a routine gives to the run of its task (plan 2026-11-24, Part B)", () => {
  const actor = () => ({ kind: "user" as const, id: ctx.operator.id });
  const newTeam = (name: string) => ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {}, team: { kind: "new", name } }, actor());
  /** One skill row with no version. `teamId` null makes an organization skill. */
  const aSkill = async (teamId: string | null, slug: string) => {
    const id = newId();
    await ctx.db.insert(skills).values({ id, companyId, teamId, slug, name: slug, description: `How to do ${slug}.` });
    return id;
  };
  const aRoutine = async (businessFunctionId: string, slugs: string[]) =>
    (await ctx.services.routines.create(companyId, RoutineCreate.parse({ name: "Weekly summary", taskTitle: "Summary", businessFunctionId, skills: slugs }), actor())).routine.id;
  const slugsOf = async (agentId: string, routineId?: string) => (await ctx.services.skills.forAgent(companyId, agentId, { stageKey: null, routineId: routineId ?? null })).map((skill) => skill.slug);

  it("a run of a routine's task reads the routine's skills, and the agent's", async () => {
    const one = await newTeam("Team one");
    const lead = one.agentIds[0]!;
    await aSkill(one.teamId, "routine-only-skill");
    await aSkill(null, "organization-routine-skill");
    const routineId = await aRoutine(one.businessFunctionId, ["routine-only-skill", "organization-routine-skill"]);
    const own = await slugsOf(lead);
    expect(own.length).toBeGreaterThan(0);
    expect(own).not.toContain("routine-only-skill");
    const withRoutine = await slugsOf(lead, routineId);
    expect(withRoutine).toEqual(expect.arrayContaining([...own, "routine-only-skill", "organization-routine-skill"]));

    // An agent with no skills of its own still reads the routine's skills.
    await ctx.db.delete(agentSkills).where(eq(agentSkills.agentId, lead));
    const builtIn = new Set(builtInOf(shippedSkills).map((skill) => skill.slug));
    expect((await slugsOf(lead)).filter((slug) => !builtIn.has(slug))).toEqual([]);
    expect((await slugsOf(lead, routineId)).filter((slug) => !builtIn.has(slug)).sort()).toEqual(["organization-routine-skill", "routine-only-skill"]);
  });

  it("a routine's skill of another team does not reach the run", async () => {
    const one = await newTeam("Team one");
    const two = await newTeam("Team two");
    await aSkill(two.teamId, "team-two-skill");
    const routineId = await aRoutine(two.businessFunctionId, ["team-two-skill"]);
    expect(await slugsOf(two.agentIds[0]!, routineId)).toContain("team-two-skill");
    // A person moves the task to an agent of team one. The run of that agent does not read the skill.
    expect(await slugsOf(one.agentIds[0]!, routineId)).not.toContain("team-two-skill");
  });

  it("a skill both give appears once", async () => {
    const one = await newTeam("Team one");
    const lead = one.agentIds[0]!;
    const own = await slugsOf(lead);
    const shared = own.find((slug) => slug !== "testing-two-values-of-a-choice")!;
    const routineId = await aRoutine(one.businessFunctionId, [shared]);
    const withRoutine = await slugsOf(lead, routineId);
    expect(withRoutine.filter((slug) => slug === shared)).toHaveLength(1);
    expect(withRoutine).toEqual(own);
  });
});

describe("the skill of the task's stage", () => {
  const actor = () => ({ kind: "user" as const, id: ctx.operator.id });
  /** A team whose lead holds no skill, so each test sees only the skills that the stage gives. */
  const aLeadWithNoSkill = async (name: string) => {
    const team = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {}, team: { kind: "new", name } }, actor());
    const lead = team.agentIds[0]!;
    await ctx.db.delete(agentSkills).where(eq(agentSkills.agentId, lead));
    return { teamId: team.teamId, lead };
  };
  /** A skill of the team with its file, so it can require another skill. Answers its id. */
  const aSkillWithFiles = async (teamId: string, slug: string, requires: string[] = []) =>
    (await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: `---\nname: ${slug}\ndescription: Open this when a test needs ${slug}.\nrequires: [${requires.join(", ")}]\n---\n\n# ${slug}\n\nThe method.\n` }] }, actor(), { teamId })).id;
  /** The skills of a run of the agent, each as its slug. The skill of the stage has a mark. */
  const skillsOf = async (agentId: string, stageSkillId: string | null) =>
    (await ctx.services.skills.forAgent(companyId, agentId, { stageKey: "draft", stageSkillId })).filter((skill) => !skill.builtIn).map((skill) => (skill.ofStage ? `${skill.slug} (of the stage)` : skill.slug));
  /** An installed function with stages. Answers its team, its lead with no skill, its pipeline and its first stage. */
  const aFunctionWithStages = async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch", variables: {} }, actor());
    const lead = made.agentIds[0]!;
    await ctx.db.delete(agentSkills).where(eq(agentSkills.agentId, lead));
    const [stage] = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId)).orderBy(asc(pipelineStages.position)).limit(1);
    return { teamId: made.teamId, lead, pipelineId: made.pipelineId, stage: stage! };
  };

  it("reaches the run with each skill it requires, and reaches no other run", async () => {
    const { teamId, lead } = await aLeadWithNoSkill("Stage skills");
    await aSkillWithFiles(teamId, "a-required-skill");
    const stageSkill = await aSkillWithFiles(teamId, "a-stage-skill", ["a-required-skill"]);
    expect(await skillsOf(lead, stageSkill)).toEqual(["a-required-skill", "a-stage-skill (of the stage)"]);
    expect(await skillsOf(lead, null)).toEqual([]);
    expect((await ctx.services.skills.forAgent(companyId, lead)).filter((skill) => !skill.builtIn)).toEqual([]);
  });

  it("is in the list once when the agent also holds it, and still brings what it requires", async () => {
    const { teamId, lead } = await aLeadWithNoSkill("Held too");
    await aSkillWithFiles(teamId, "a-required-skill");
    const stageSkill = await aSkillWithFiles(teamId, "a-stage-skill", ["a-required-skill"]);
    await ctx.db.insert(agentSkills).values({ agentId: lead, skillId: stageSkill });
    expect(await skillsOf(lead, stageSkill)).toEqual(["a-required-skill", "a-stage-skill (of the stage)"]);
    // Without the stage, the agent holds the same skill, and it has no mark.
    expect(await skillsOf(lead, null)).toEqual(["a-required-skill", "a-stage-skill"]);
  });

  it("reaches the run when it is a skill of the organization", async () => {
    const { lead } = await aLeadWithNoSkill("Organization skill");
    const stageSkill = (await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: "---\nname: an-organization-skill\ndescription: Open this when a test needs it.\n---\n\n# It\n\nThe method.\n" }] }, actor())).id;
    expect(await skillsOf(lead, stageSkill)).toEqual(["an-organization-skill (of the stage)"]);
  });

  it("follows the stage: an agent of another team on the task gets it, with what it requires in the stage's team", async () => {
    const { lead } = await aLeadWithNoSkill("The agent's team");
    const stageTeam = (await aLeadWithNoSkill("The stage's team")).teamId;
    await aSkillWithFiles(stageTeam, "a-required-skill");
    const stageSkill = await aSkillWithFiles(stageTeam, "a-stage-skill", ["a-required-skill"]);
    expect(await skillsOf(lead, stageSkill)).toEqual(["a-required-skill", "a-stage-skill (of the stage)"]);
  });

  it("is the skill of its slug in the run, when the agent holds another skill of that slug", async () => {
    const { teamId, lead } = await aLeadWithNoSkill("The agent's team");
    const own = await aSkillWithFiles(teamId, "one-slug");
    await ctx.db.insert(agentSkills).values({ agentId: lead, skillId: own });
    const stageSkill = await aSkillWithFiles((await aLeadWithNoSkill("The stage's team")).teamId, "one-slug");
    await ctx.db.update(skills).set({ description: "The skill of the stage." }).where(eq(skills.id, stageSkill));
    const got = await ctx.services.skills.forAgent(companyId, lead, { stageKey: "draft", stageSkillId: stageSkill });
    expect(got.filter((skill) => !skill.builtIn).map((skill) => [skill.slug, skill.description, skill.ofStage])).toEqual([["one-slug", "The skill of the stage.", true]]);
  });

  it("is left out when it is turned off", async () => {
    const { teamId, lead } = await aLeadWithNoSkill("Left out");
    const stageSkill = await aSkillWithFiles(teamId, "a-stage-skill");
    expect(await skillsOf(lead, stageSkill)).toEqual(["a-stage-skill (of the stage)"]);
    await ctx.db.update(skills).set({ enabled: false }).where(eq(skills.id, stageSkill));
    expect(await skillsOf(lead, stageSkill)).toEqual([]);
  });

  it("cannot be turned off or deleted while a stage uses it", async () => {
    const { teamId, stage } = await aFunctionWithStages();
    const stageSkill = await aSkillWithFiles(teamId, "a-stage-skill");
    await ctx.db.update(pipelineStages).set({ skillId: stageSkill }).where(eq(pipelineStages.id, stage.id));
    const refusal = `The stage ${JSON.stringify(stage.name)} uses this skill. Give the stage another skill, or none.`;
    await expect(ctx.services.skills.patch(companyId, stageSkill, { enabled: false }, ctx.operator.id)).rejects.toThrow(`${refusal} Then turn it off.`);
    await expect(ctx.services.skills.remove(companyId, stageSkill)).rejects.toThrow(`${refusal} Then delete it.`);
    expect((await ctx.db.select({ enabled: skills.enabled }).from(skills).where(eq(skills.id, stageSkill)))[0]).toEqual({ enabled: true });

    // The stage gets no skill. Then the person can turn the skill off, and delete it.
    await ctx.db.update(pipelineStages).set({ skillId: null }).where(eq(pipelineStages.id, stage.id));
    expect((await ctx.services.skills.patch(companyId, stageSkill, { enabled: false }, ctx.operator.id)).enabled).toBe(false);
    await ctx.services.skills.remove(companyId, stageSkill);
  });

  it("is refused for a stage when it is turned off", async () => {
    const { teamId, pipelineId, stage } = await aFunctionWithStages();
    const stageSkill = await aSkillWithFiles(teamId, "a-stage-skill");
    await ctx.db.update(skills).set({ enabled: false }).where(eq(skills.id, stageSkill));
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/pipelines/${pipelineId}/stages/${stage.id}`, { skillId: stageSkill });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("This skill is turned off. Turn it on, or give the stage another skill.");
  });

  it("is refused for a stage when it is built in, for the organization's copy and for a team's copy", async () => {
    const { teamId, pipelineId, stage } = await aFunctionWithStages();
    const own = (await ctx.services.skills.install(companyId, "memory-protocol", null, [], actor())).id;
    const body = "---\nname: memory-protocol\ndescription: The copy of the team.\n---\n\n# It\n\nThe method.\n";
    const [have] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, "memory-protocol")));
    const copy = have?.id ?? (await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body }] }, actor(), { teamId })).id;
    for (const skillId of [own, copy]) {
      const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/pipelines/${pipelineId}/stages/${stage.id}`, { skillId });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: { code: string; message: string } }).error).toMatchObject({ code: "built_in_skill", message: "memory-protocol is a built-in skill. Every agent reads it in every run. Give the stage a skill for the work of this stage." });
    }
  });
});

import { and, eq } from "drizzle-orm";
import { agentSkills, companies, lessonSets, lessons, newId, pipelineStages, routineSkills, skillAmendments, skillFiles, skillVersions, skills, tasks, teams } from "@hindsight-os/db";
import { AgentSkillWrite, RoutineCreate, type CompanyBundle, type RuleQuote, type Skill, type SkillDetail } from "@hindsight-os/shared";
import { builtInOf, shippedSkills, type CatalogSkill } from "@hindsight-os/skills-catalog";
import { createAmendmentWithin } from "../../src/services/skill-amendments";
import { createSkillService } from "../../src/services/skills";
import { expectFactLines } from "../support/fact-lines";
import { createCompany, hireAgent } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";

/**
 * The start of the server gives each unchanged copy of a shipped skill the shipped text. Each test here changes what
 * an agent reads for a skill in 1 way, ships a new version of the file, starts the server, and reads the skill as the
 * run reads it.
 */
const SLUG = "metrics-and-ledger";
/** A line of the shipped file. An amendment of a rule replaces it. */
const SHIPPED_LINE = "A number lives in a reading. Record it with `record_reading`.";
const NEXT_LINE = "The next shipped version adds this line.";
const OTHER = "changing-the-plan";

/** What the server ships now. A test changes it to ship a new version. */
let shipped: CatalogSkill[];
let ctx: TestContext;
let companyId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "skillsstart", skillCatalog: () => shipped });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  shipped = shippedSkills();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const withLine = (body: string, line: string) => `${body.trimEnd()}\n\n${line}\n`;
/** Ships the next version of 1 skill: the declared version goes up by 1, and `change` writes the new body. */
function shipNext(slug = SLUG, change: (body: string) => string = (body) => withLine(body, NEXT_LINE)): void {
  shipped = shipped.map((entry) => {
    if (entry.slug !== slug) return entry;
    const version = String(Number(entry.frontmatter.version) + 1);
    return { ...entry, frontmatter: { ...entry.frontmatter, version }, files: entry.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: change(file.body.replace(/^version: .*$/m, `version: ${version}`)) } : file)) };
  });
}
const start = () => ctx.services.skills.bringUpToShippedAll();
/** A team with 1 agent. */
async function aTeam(name: string, entry = "start-from-nothing") {
  const made = await ctx.services.solutions.instantiate(companyId, entry, { name: "", variables: {}, team: { kind: "new", name } }, person());
  return { teamId: made.teamId, functionId: made.businessFunctionId, agent: made.agentIds[0]! };
}
/** The body of the skill as the run of the agent reads it, with no marker of an amendment. */
async function reads(agentId: string, slug = SLUG, organizationId = companyId): Promise<string> {
  const body = (await ctx.services.skills.forAgent(organizationId, agentId)).find((skill) => skill.slug === slug)?.body ?? "";
  return body.replace(/<!--hos-amendment:[^>]*-->/g, "").replace(/<!--\/hos-amendment-->/g, "");
}
const ofOrganization = async (slug = SLUG, organizationId = companyId) => (await ctx.services.skills.list(organizationId, null)).find((skill) => skill.teamId === null && skill.slug === slug)!;
const versionsOf = async (skillId: string) => (await ctx.db.select({ n: skillVersions.versionNumber }).from(skillVersions).where(eq(skillVersions.skillId, skillId))).length;
const quote = (text: string): RuleQuote => ({ sourceId: "comment:1", taskId: null, quote: text, at: "2026-11-20T10:00:00.000Z" });
/** A rule of the person. A function has it, or the organization with `null`. Answers its key. */
async function aRule(functionId: string | null, text: string): Promise<string> {
  return (await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: functionId, text, reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: null, checkQuestion: null, quotes: [quote(text)], supersedesRuleKey: null }, person())).id;
}
/** An amendment of a rule of the person, with the scope of the rule. It replaces `SHIPPED_LINE` in 1 skill. */
const anAmendment = async (functionId: string | null, skillId: string, text: string, replacement: string, ruleKey?: string): Promise<string> =>
  createAmendmentWithin(ctx.db, { companyId, skillId, ruleKey: ruleKey ?? (await aRule(functionId, text)), businessFunctionId: functionId, quote: SHIPPED_LINE, replacement });
const mainOf = (detail: SkillDetail) => detail.files.find((file) => file.path === "SKILL.md")!.body;

describe("the start keeps each change of a skill", () => {
  it("nobody changes the skill, the server starts, and the agent reads the new shipped text", async () => {
    const { agent } = await aTeam("Control");
    expect(await reads(agent)).toContain(SHIPPED_LINE);
    shipNext();
    await start();
    expect(await reads(agent)).toContain(NEXT_LINE);
  });

  it("a person edits the skill on its page, the server starts, and the change is still what the agent reads", async () => {
    const { agent } = await aTeam("Person");
    const own = await ofOrganization();
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    const saved = await ctx.request("PUT", `/api/v1/companies/${companyId}/skills/${own.id}`, { files: detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withLine(file.body, "The person wrote this line.") } : file)) });
    expect(saved.status, await saved.clone().text()).toBe(200);
    shipNext();
    await start();
    const read = await reads(agent);
    expect(read).toContain("The person wrote this line.");
    expect(read).not.toContain(NEXT_LINE);
    expect(await versionsOf(own.id)).toBe(2);
  });

  it("an agent edits the skill with write_skill, the server starts, and the change is still what the agent reads", async () => {
    const { teamId, agent } = await aTeam("Agent");
    const other = await aTeam("Other team");
    const read = await ctx.services.skills.readForAgent(companyId, agent, SLUG);
    const files = read.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withLine(file.body, "The agent wrote this line.") } : file));
    await ctx.services.skills.writeByAgent(companyId, { agentId: agent, runId: null }, AgentSkillWrite.parse({ slug: SLUG, files, reason: "The results say so" }));
    const [copy] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, SLUG)));
    const before = await versionsOf(copy!.id);
    shipNext();
    await start();
    const after = await reads(agent);
    expect(after).toContain("The agent wrote this line.");
    expect(after).not.toContain(NEXT_LINE);
    expect(await versionsOf(copy!.id)).toBe(before);
    // The organization's copy has no change, so the other team reads the new shipped text.
    expect(await reads(other.agent)).toContain(NEXT_LINE);
  });

  it("the skill gets a lesson, the server starts, and the agent reads the lesson under the new shipped text", async () => {
    const { agent } = await aTeam("Lesson");
    const own = await ofOrganization();
    const set = await ctx.services.lessons.propose(companyId, { skillId: own.id }, [{ text: "A placeholder lesson of the test.", authority: "agent" }], "inputs");
    await ctx.services.lessons.activate(companyId, set.setId);
    shipNext();
    await start();
    const read = await reads(agent);
    expect(read).toContain(NEXT_LINE);
    expect(read.endsWith("#### Lessons\n\n- A placeholder lesson of the test.")).toBe(true);
  });

  it("the learning job puts an earlier lesson set back, the server starts, and the agent reads the earlier lesson", async () => {
    const { agent } = await aTeam("Revert");
    const own = await ofOrganization();
    const first = await ctx.services.lessons.propose(companyId, { skillId: own.id }, [{ text: "The first placeholder lesson.", authority: "agent" }], "inputs");
    await ctx.services.lessons.activate(companyId, first.setId);
    const second = await ctx.services.lessons.propose(companyId, { skillId: own.id }, [{ text: "The second placeholder lesson.", authority: "agent" }], "inputs");
    await ctx.services.lessons.activate(companyId, second.setId);
    expect(await ctx.services.lessons.revertSet(companyId, { skillId: own.id }, second.setId)).toBe("earlier");
    shipNext();
    await start();
    const read = await reads(agent);
    expect(read).toContain(NEXT_LINE);
    expect(read.endsWith("#### Lessons\n\n- The first placeholder lesson.")).toBe(true);
  });

  describe("an amendment from a rule of the person", () => {
    const RULE = "Record no number by hand.";
    const REPLACEMENT = "The rule of the person replaced this line.";
    const amended = (functionId: string, skillId: string) => anAmendment(functionId, skillId, RULE, REPLACEMENT);

    it("replaces a line, the server starts with a version that still has the line, and the agent still reads the replacement", async () => {
      const { agent, functionId } = await aTeam("Amended");
      await amended(functionId, (await ofOrganization()).id);
      expect(await reads(agent)).toContain(REPLACEMENT);
      shipNext();
      await start();
      const read = await reads(agent);
      expect(read).toContain(NEXT_LINE);
      expect(read).toContain(REPLACEMENT);
      expect(read).not.toContain(SHIPPED_LINE);
    });

    it("replaces a line, the server starts with a version that has no such line, the agent reads the shipped text, and the lead gets a task", async () => {
      const { agent, functionId, teamId } = await aTeam("Line gone");
      const id = await amended(functionId, (await ofOrganization()).id);
      shipNext(SLUG, (body) => withLine(body.replace(SHIPPED_LINE, "The next shipped version says this in other words."), NEXT_LINE));
      await start();
      const read = await reads(agent);
      expect(read).toContain("The next shipped version says this in other words.");
      expect(read).not.toContain(REPLACEMENT);
      // The amendment is kept as a row. It has no line to replace, so the lead of the team checks the new text.
      expect(await ctx.db.select({ status: skillAmendments.status }).from(skillAmendments).where(eq(skillAmendments.id, id))).toEqual([{ status: "stale" }]);
      const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.id, teamId));
      const checks = await ctx.db.select({ assigneeId: tasks.assigneeId, description: tasks.description }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, `Check the skill ${SLUG} against the person's rules`)));
      expect(checks.map((task) => task.assigneeId)).toEqual([team!.leadAgentId]);
      expectFactLines(checks[0]!.description, "changing-the-plan");
      expect(checks[0]!.description).toContain(`- Changed skill: ${SLUG}`);
      expect(checks[0]!.description).toContain("- Changed by: the catalog");
      expect(checks[0]!.description).toContain(`- Line that is gone: ${SHIPPED_LINE}`);
    });
  });

  it("a person puts an old version back, the server starts, and the old version is still what the agent reads", async () => {
    const { agent } = await aTeam("Reset");
    const own = await ofOrganization();
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    await ctx.services.skills.write(companyId, own.id, { files: detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withLine(file.body, "The person wrote this line.") } : file)) }, person());
    await ctx.services.skills.reset(companyId, own.id, 1, person());
    shipNext();
    await start();
    const read = await reads(agent);
    expect(read).not.toContain(NEXT_LINE);
    expect(read).not.toContain("The person wrote this line.");
    expect(await ofOrganization()).toMatchObject({ currentVersion: 3, edited: true });
  });

  it("a person renames a team's copy of a shipped skill, the server starts, and the agent reads the copy under its new name", async () => {
    const { teamId, agent } = await aTeam("Rename");
    const entry = shipped.find((candidate) => candidate.slug === OTHER)!;
    const copy = await ctx.db.transaction((tx) => ctx.services.skills.installForAgentsWithin(tx, companyId, teamId, entry, [agent], null));
    await ctx.services.skills.rename(companyId, copy, "our-way-to-change-the-plan", person());
    const before = await reads(agent, "our-way-to-change-the-plan");
    expect(before).not.toBe("");
    shipNext(OTHER);
    await start();
    expect(await reads(agent, "our-way-to-change-the-plan")).toBe(before);
    expect(await ctx.db.select({ slug: skills.slug }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.teamId, teamId), eq(skills.slug, OTHER)))).toEqual([]);
  });

  it("a bundle brings a changed built-in skill, the server starts, and the text of the bundle is still what the agent reads", async () => {
    const own = await ofOrganization();
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    await ctx.services.skills.write(companyId, own.id, { files: detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withLine(file.body, "The first organization wrote this line.") } : file)) }, person());
    const exported = await (await ctx.request("POST", `/api/v1/companies/${companyId}/exports`, { include: {}, agents: "all" })).json();
    const bundle = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/exports/${exported.id}/content`, undefined)).json()) as CompanyBundle;
    const applied = await ctx.request("POST", `/api/v1/companies/${companyId}/imports/apply`, { source: { type: "inline", bundle }, target: { mode: "new_company", name: "Second", slug: "second" } });
    expect(applied.status, await applied.clone().text()).toBe(201);
    const target = ((await applied.json()) as { company: { id: string } }).company.id;
    const agent = (await hireAgent(ctx, target, { name: "Reader", title: "Reader" })) as { id: string };
    shipNext();
    await start();
    const read = await reads(agent.id, SLUG, target);
    expect(read).toContain("The first organization wrote this line.");
    expect(read).not.toContain(NEXT_LINE);
  });

  it("a skill comes from a source, the server starts, and the agent still reads the text of the source", async () => {
    // An agent on no team reads the organization's row. A team from an entry has its own copy of this slug.
    const agent = ((await hireAgent(ctx, companyId, { name: "Reader", title: "Reader" })) as { id: string }).id;
    const installed = await ctx.services.skills.install(companyId, OTHER, null, [agent], person());
    // The row as an install from a source leaves it. A refresh of the source writes the checkout and no skill.
    await ctx.db.update(skills).set({ origin: "source" }).where(eq(skills.id, installed.id));
    const before = await reads(agent, OTHER);
    shipNext(OTHER);
    await start();
    expect(await reads(agent, OTHER)).toBe(before);
    expect(((await ctx.services.skills.get(companyId, installed.id, null)) satisfies Skill).currentVersion).toBe(1);
    expect(mainOf(await ctx.services.skills.get(companyId, installed.id, null))).not.toContain(NEXT_LINE);
  });
});

/** The log lines of 1 start, as the message and the fields of each. */
async function logOfStart(): Promise<{ level: "info" | "warn"; msg: string; meta: Record<string, unknown> }[]> {
  const lines: { level: "info" | "warn"; msg: string; meta: Record<string, unknown> }[] = [];
  const info = vi.spyOn(silentLog, "info").mockImplementation((msg, meta) => void lines.push({ level: "info", msg, meta: meta ?? {} }));
  const warn = vi.spyOn(silentLog, "warn").mockImplementation((msg, meta) => void lines.push({ level: "warn", msg, meta: meta ?? {} }));
  try {
    await start();
  } finally {
    info.mockRestore();
    warn.mockRestore();
  }
  return lines;
}

describe("at the start, a team's unchanged copy of a built-in skill goes", () => {
  const DELETED = "the start deleted a team's unchanged copy of a built-in skill, so the team reads the organization's skill";
  const CHANGED = "a changed copy of a built-in skill keeps its text";
  const USED = "a team's unchanged copy of a built-in skill stays, because a stage uses it";
  const ORGANIZATION_RULE = "a team's unchanged copy of a built-in skill stays, because a rule of the organization changes a line of it for this team only";
  const RULE = "Record no number by hand.";
  const REPLACEMENT = "The rule of the person replaced this line.";
  const amendmentsOf = (skillId: string) => ctx.db.select({ id: skillAmendments.id, status: skillAmendments.status, businessFunctionId: skillAmendments.businessFunctionId }).from(skillAmendments).where(eq(skillAmendments.skillId, skillId));
  const leadOf = async (teamId: string) => (await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.id, teamId)))[0]!.leadAgentId;
  const checks = () => ctx.db.select({ assigneeId: tasks.assigneeId, description: tasks.description }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, `Check the skill ${SLUG} against the person's rules`)));
  /** A team's copy as an install wrote it before the built-in skills: a catalog copy at version 1, held by the agents. */
  async function anOldCopy(teamId: string, agentIds: string[]): Promise<string> {
    const entry = shippedSkills().find((candidate) => candidate.slug === SLUG)!;
    const id = newId();
    const versionId = newId();
    await ctx.db.insert(skills).values({ id, companyId, teamId, slug: SLUG, name: entry.frontmatter.name, description: entry.frontmatter.description, origin: "catalog", originRef: SLUG, tags: entry.frontmatter.tags });
    await ctx.db.insert(skillVersions).values({ id: versionId, companyId, skillId: id, versionNumber: 1, declaredVersion: entry.frontmatter.version ?? null, summary: "Installed from catalog" });
    await ctx.db.insert(skillFiles).values(entry.files.map((file) => ({ id: newId(), companyId, versionId, path: file.path, body: file.body })));
    await ctx.db.update(skills).set({ currentVersionId: versionId }).where(eq(skills.id, id));
    if (agentIds.length > 0) await ctx.db.insert(agentSkills).values(agentIds.map((agentId) => ({ agentId, skillId: id })));
    return id;
  }
  const addLine = async (skillId: string, line: string) => {
    const detail = await ctx.services.skills.get(companyId, skillId, null);
    await ctx.services.skills.write(companyId, skillId, { files: detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: withLine(file.body, line) } : file)) }, person());
  };
  const teamCopies = async () => (await ctx.db.select({ id: skills.id }).from(skills).where(and(eq(skills.companyId, companyId), eq(skills.slug, SLUG)))).map((row) => row.id).sort();

  it("deletes the unchanged copy with its lesson, moves its amendment to the organization's skill, keeps the changed copy, and a second start changes nothing", async () => {
    const first = await aTeam("Unchanged copy");
    const second = await aTeam("Changed copy");
    const third = await aTeam("No copy");
    const own = await ofOrganization();
    await addLine(own.id, "The organization wrote this line.");
    const unchanged = await anOldCopy(first.teamId, [first.agent]);
    const set = await ctx.services.lessons.propose(companyId, { skillId: unchanged }, [{ text: "A placeholder lesson of the test.", authority: "agent" }], "inputs");
    await ctx.services.lessons.activate(companyId, set.setId);
    const amendment = await anAmendment(first.functionId, unchanged, RULE, REPLACEMENT);
    const changed = await anOldCopy(second.teamId, [second.agent]);
    await addLine(changed, "The second team wrote this line.");
    expect(await reads(first.agent)).not.toContain("The organization wrote this line.");

    const lines = await logOfStart();

    expect(await reads(first.agent)).toContain("The organization wrote this line.");
    expect(await reads(first.agent)).toContain(REPLACEMENT);
    expect(await reads(first.agent)).not.toContain(SHIPPED_LINE);
    expect(await reads(first.agent)).not.toContain("#### Lessons");
    // The rule is a rule of the first team's function. An agent of another team reads the line as it was.
    expect(await reads(third.agent)).toContain(SHIPPED_LINE);
    expect(await reads(third.agent)).not.toContain(REPLACEMENT);
    expect(await reads(second.agent)).toContain("The second team wrote this line.");
    expect(await reads(second.agent)).not.toContain("The organization wrote this line.");
    expect(await reads(third.agent)).toContain("The organization wrote this line.");
    expect(await teamCopies()).toEqual([own.id, changed].sort());
    expect(await ctx.db.select({ id: lessons.id }).from(lessons).where(eq(lessons.skillId, unchanged))).toEqual([]);
    expect(await ctx.db.select({ id: lessonSets.id }).from(lessonSets).where(eq(lessonSets.skillId, unchanged))).toEqual([]);
    expect(await amendmentsOf(own.id)).toEqual([{ id: amendment, status: "active", businessFunctionId: first.functionId }]);
    expect(await checks()).toEqual([]);
    expect(await ctx.db.select({ id: agentSkills.skillId }).from(agentSkills).where(eq(agentSkills.skillId, unchanged))).toEqual([]);
    expect(lines.filter((line) => line.msg === DELETED)).toEqual([{ level: "info", msg: DELETED, meta: { companyId, teamId: first.teamId, skillId: unchanged, slug: SLUG, lessons: 1, lessonInputs: 0, amendmentsMoved: 1, amendmentsAlreadyThere: 0, routinesMoved: 0, tasksMoved: 0 } }]);
    expect(lines.filter((line) => line.msg === CHANGED).map((line) => [line.level, line.meta.skillId, line.meta.teamId])).toEqual([["warn", changed, second.teamId], ["warn", own.id, null]]);

    const again = await logOfStart();
    expect(again.filter((line) => line.msg === DELETED)).toEqual([]);
    expect(again.filter((line) => line.msg === CHANGED)).toHaveLength(2);
    expect(await teamCopies()).toEqual([own.id, changed].sort());
    expect(await versionsOf(changed)).toBe(2);
    expect(await versionsOf(own.id)).toBe(2);
    expect(await amendmentsOf(own.id)).toHaveLength(1);
  });

  it("moves the amendment when a person changed the line in the organization's skill, and the lead of the team gets the task to check it", async () => {
    const { teamId, agent, functionId } = await aTeam("Line changed");
    const own = await ofOrganization();
    const detail = await ctx.services.skills.get(companyId, own.id, null);
    await ctx.services.skills.write(companyId, own.id, { files: detail.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: file.body.replace(SHIPPED_LINE, "The person wrote this line in its place.") } : file)) }, person());
    const copy = await anOldCopy(teamId, [agent]);
    const amendment = await anAmendment(functionId, copy, RULE, REPLACEMENT);
    expect(await reads(agent)).toContain(REPLACEMENT);

    await start();

    expect(await teamCopies()).toEqual([own.id]);
    const read = await reads(agent);
    expect(read).toContain("The person wrote this line in its place.");
    expect(read).not.toContain(REPLACEMENT);
    expect(await amendmentsOf(own.id)).toEqual([{ id: amendment, status: "stale", businessFunctionId: functionId }]);
    const opened = await checks();
    expect(opened.map((task) => task.assigneeId)).toEqual([await leadOf(teamId)]);
    expect(opened[0]!.description).toContain("- Changed by: the person");
    expect(opened[0]!.description).toContain(`- Rule: ${RULE}`);
    expect(opened[0]!.description).toContain(`- Line that is gone: ${SHIPPED_LINE}`);
    await start();
    expect(await checks()).toHaveLength(1);
  });

  it("marks an active amendment of a dropped rule removed, and opens no task when the shipped text loses its line", async () => {
    const { functionId } = await aTeam("Dropped rule");
    const own = await ofOrganization();
    const key = await aRule(functionId, RULE);
    const amendment = await anAmendment(functionId, own.id, RULE, REPLACEMENT, key);
    await ctx.db.transaction((tx) => ctx.services.rules.dropWithin(tx, companyId, key, person(), null));
    // An earlier server dropped a rule and left its amendment active.
    await ctx.db.update(skillAmendments).set({ status: "active" }).where(eq(skillAmendments.id, amendment));
    shipNext(SLUG, (body) => body.replace(SHIPPED_LINE, NEXT_LINE));

    await start();

    expect(await amendmentsOf(own.id)).toEqual([{ id: amendment, status: "removed", businessFunctionId: functionId }]);
    expect(await checks()).toEqual([]);
  });

  it("keeps 1 amendment when the organization's skill already has the amendment of the same rule on the same line", async () => {
    const { teamId, agent, functionId } = await aTeam("Same amendment");
    const own = await ofOrganization();
    const copy = await anOldCopy(teamId, [agent]);
    const ruleKey = await aRule(functionId, RULE);
    const there = await anAmendment(functionId, own.id, RULE, REPLACEMENT, ruleKey);
    await anAmendment(functionId, copy, RULE, REPLACEMENT, ruleKey);

    const lines = await logOfStart();

    expect(await teamCopies()).toEqual([own.id]);
    expect(await amendmentsOf(own.id)).toEqual([{ id: there, status: "active", businessFunctionId: functionId }]);
    expect(await reads(agent)).toContain(REPLACEMENT);
    expect(lines.filter((line) => line.msg === DELETED).map((line) => line.meta)).toEqual([expect.objectContaining({ skillId: copy, amendmentsMoved: 0, amendmentsAlreadyThere: 1 })]);
  });

  it("moves the amendment of each of 2 teams, and each team reads the replacement of its own rule", async () => {
    const first = await aTeam("First team");
    const second = await aTeam("Second team");
    const third = await aTeam("Third team");
    const own = await ofOrganization();
    const ofFirst = await anAmendment(first.functionId, await anOldCopy(first.teamId, [first.agent]), RULE, "The rule of the first team replaced this line.");
    await new Promise((r) => setTimeout(r, 5));
    const ofSecond = await anAmendment(second.functionId, await anOldCopy(second.teamId, [second.agent]), "Record each number 2 times.", "The rule of the second team replaced this line.");

    await start();

    expect(await teamCopies()).toEqual([own.id]);
    expect((await amendmentsOf(own.id)).sort((a, b) => a.id.localeCompare(b.id))).toEqual([{ id: ofFirst, status: "active", businessFunctionId: first.functionId }, { id: ofSecond, status: "active", businessFunctionId: second.functionId }].sort((a, b) => a.id.localeCompare(b.id)));
    expect(await reads(first.agent)).toContain("The rule of the first team replaced this line.");
    expect(await reads(first.agent)).not.toContain("The rule of the second team replaced this line.");
    expect(await reads(second.agent)).toContain("The rule of the second team replaced this line.");
    expect(await reads(second.agent)).not.toContain("The rule of the first team replaced this line.");
    expect(await reads(third.agent)).toContain(SHIPPED_LINE);
  });

  it("keeps an unchanged copy with an amendment of a rule of the organization, and says so in the log", async () => {
    const first = await aTeam("Organization rule");
    const second = await aTeam("Reads the organization's skill");
    const copy = await anOldCopy(first.teamId, [first.agent]);
    const amendment = await anAmendment(null, copy, RULE, REPLACEMENT);

    const lines = await logOfStart();

    expect(await teamCopies()).toContain(copy);
    expect(await amendmentsOf(copy)).toEqual([{ id: amendment, status: "active", businessFunctionId: null }]);
    expect(await reads(first.agent)).toContain(REPLACEMENT);
    expect(await reads(second.agent)).not.toContain(REPLACEMENT);
    expect(lines.filter((line) => line.msg === ORGANIZATION_RULE).map((line) => line.meta)).toEqual([{ companyId, teamId: first.teamId, skillId: copy, slug: SLUG, amendments: 1 }]);
    expect(lines.filter((line) => line.msg === DELETED)).toEqual([]);
  });

  it("keeps a copy that a team wrote itself under the slug", async () => {
    const { teamId, agent } = await aTeam("Own skill");
    const body = `---\nname: ${SLUG}\ndescription: The skill of the team.\n---\n\n# It\n\nThe method of the team.\n`;
    const written = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body }] }, person(), { teamId });
    const lines = await logOfStart();
    expect(await reads(agent)).toContain("The method of the team.");
    expect(lines.filter((line) => line.msg === CHANGED).map((line) => line.meta)).toEqual([{ companyId, teamId, skillId: written.id, slug: SLUG, origin: "authored" }]);
  });

  it("keeps an unchanged copy that a stage points at, and says so in the log", async () => {
    const { teamId, agent } = await aTeam("In use", "watch-competitors");
    const copy = await anOldCopy(teamId, [agent]);
    const [stage] = await ctx.db.select({ id: pipelineStages.id }).from(pipelineStages).where(eq(pipelineStages.companyId, companyId)).limit(1);
    await ctx.db.update(pipelineStages).set({ skillId: copy }).where(eq(pipelineStages.id, stage!.id));
    const lines = await logOfStart();
    expect(await teamCopies()).toContain(copy);
    expect(lines.filter((line) => line.msg === USED).map((line) => line.meta)).toEqual([{ companyId, teamId, skillId: copy, slug: SLUG, stages: 1 }]);
    expect(lines.filter((line) => line.msg === DELETED)).toEqual([]);
  });

  it("deletes an unchanged copy that a task and a routine point at, and they point at the organization's skill", async () => {
    const { teamId, agent, functionId } = await aTeam("In use", "watch-competitors");
    const own = await ofOrganization();
    const copy = await anOldCopy(teamId, [agent]);
    const routine = await ctx.services.routines.create(companyId, RoutineCreate.parse({ name: "A routine of the test", taskTitle: "The work of the routine", businessFunctionId: functionId }), person());
    await ctx.db.insert(routineSkills).values({ routineId: routine.routine.id, skillId: copy });
    const [task] = await ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.companyId, companyId)).limit(1);
    await ctx.db.update(tasks).set({ skillId: copy }).where(eq(tasks.id, task!.id));

    const lines = await logOfStart();

    expect(await teamCopies()).toEqual([own.id]);
    expect(await ctx.db.select({ skillId: tasks.skillId }).from(tasks).where(eq(tasks.id, task!.id))).toEqual([{ skillId: own.id }]);
    expect(await ctx.db.select({ skillId: routineSkills.skillId }).from(routineSkills).where(eq(routineSkills.routineId, routine.routine.id))).toEqual([{ skillId: own.id }]);
    expect(lines.filter((line) => line.msg === DELETED).map((line) => line.meta)).toEqual([expect.objectContaining({ skillId: copy, routinesMoved: 1, tasksMoved: 1 })]);
  });

  it("writes 1 log line for each row it writes, each copy it turns on and each copy it updates", async () => {
    const written = await ofOrganization("memory-protocol");
    const off = await ofOrganization("learning-from-results");
    const updated = await ofOrganization();
    await ctx.db.delete(skills).where(eq(skills.id, written.id));
    await ctx.db.update(skills).set({ enabled: false }).where(eq(skills.id, off.id));
    shipNext();
    const lines = await logOfStart();
    expect(lines.map((line) => [line.level, line.msg, line.meta.slug, line.meta.teamId ?? null])).toEqual([
      ["info", "a built-in skill was off, and the server turned it on", "learning-from-results", null],
      ["info", "the start wrote a built-in skill that the organization did not have", "memory-protocol", null],
      ["info", "a skill took the shipped version", SLUG, null],
    ]);
    expect(lines.at(-1)!.meta).toMatchObject({ companyId, skillId: updated.id, declaredVersion: String(Number(updated.declaredVersion) + 1) });
    expect(await logOfStart()).toEqual([]);
  });
});

describe("the update of a built-in skill that the organization wrote itself", () => {
  it("leaves the skill as it was when the shipped file cannot be written", async () => {
    await ctx.db.delete(skills).where(eq(skills.id, (await ofOrganization()).id));
    const body = `---\nname: ${SLUG}\ndescription: The skill of the organization.\n---\n\n# Ours\n\nThe method of the organization.\n`;
    const own = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body }] }, person());
    shipped = shipped.map((entry) => (entry.slug === SLUG ? { ...entry, files: [{ path: "SKILL.md", body: "A file with no frontmatter." }] } : entry));
    await expect(ctx.services.skills.installUpdate(companyId, own.id, person())).rejects.toThrow();
    expect(await ctx.db.select({ origin: skills.origin, originRef: skills.originRef }).from(skills).where(eq(skills.id, own.id))).toEqual([{ origin: "authored", originRef: null }]);
  });
});

describe("2 servers that start at the same time", () => {
  it("give an unchanged copy the shipped version once", async () => {
    const own = await ofOrganization();
    shipNext();
    // The second server read the list before the first server wrote the version.
    const stale = await ctx.services.skills.list(companyId, null);
    await start();
    expect(await versionsOf(own.id)).toBe(2);
    const list = vi.spyOn(ctx.services.skills, "list").mockResolvedValueOnce(stale);
    try {
      expect(await ctx.services.skills.updateUnedited(companyId, null)).toEqual({ updated: [], skipped: [], failed: [] });
    } finally {
      list.mockRestore();
    }
    expect(await versionsOf(own.id)).toBe(2);
  });
});

describe("an agent never runs with no method", () => {
  it("a new organization is not made when its built-in skills cannot be written", async () => {
    shipped = shipped.map((entry) => (entry.slug === SLUG ? { ...entry, files: [{ path: "SKILL.md", body: "A file with no frontmatter." }] } : entry));
    const refused = await ctx.request("POST", "/api/v1/companies", { name: "Second", slug: "second" });
    expect(refused.status).toBe(400);
    expect(await ctx.db.select({ id: companies.id }).from(companies).where(eq(companies.slug, "second"))).toEqual([]);
    shipped = shippedSkills();
    const made = await ctx.request("POST", "/api/v1/companies", { name: "Second", slug: "second" });
    expect(made.status, await made.clone().text()).toBe(201);
    const organizationId = ((await made.json()) as { id: string }).id;
    expect((await ctx.services.skills.list(organizationId, null)).map((skill) => skill.slug)).toEqual(builtInOf(() => shipped).map((entry) => entry.slug));
  });

  it("the start throws a sentence for the log when the shipped skills cannot be read", () => {
    const unreadable = createSkillService({ db: ctx.db, log: silentLog, git: {} as never, secrets: { readValue: async () => null }, tasks: { createWithin: ctx.services.tasks.createWithin, openTriggered: ctx.services.tasks.openTriggered }, solutionCatalog: () => [], catalog: () => {
      throw new Error("ENOENT: no such file or directory, scandir 'skills'");
    } });
    expect(() => unreadable.readCatalogAtStart()).toThrow("The server cannot read the shipped skills, so no agent would have a method: ENOENT: no such file or directory, scandir 'skills'");
    shipped = shippedSkills();
    expect(ctx.services.skills.readCatalogAtStart()).toBe(shipped.length);
  });

  it("the read of an agent's skills logs an error for a built-in skill with no row", async () => {
    const { teamId, agent } = await aTeam("A row is gone");
    await ctx.db.delete(skills).where(eq(skills.id, (await ofOrganization()).id));
    const error = vi.spyOn(silentLog, "error").mockImplementation(() => {});
    try {
      expect((await ctx.services.skills.forAgent(companyId, agent)).map((skill) => skill.slug)).not.toContain(SLUG);
      expect(error.mock.calls).toEqual([["a built-in skill has no row that is on, so the agent reads no such skill", { companyId, teamId, slug: SLUG }]]);
    } finally {
      error.mockRestore();
    }
  });
});

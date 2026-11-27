import { and, eq } from "drizzle-orm";
import { skillAmendments, skillVersions, skills } from "@hindsight-os/db";
import { AgentSkillWrite, type CompanyBundle, type RuleQuote, type Skill, type SkillDetail } from "@hindsight-os/shared";
import { shippedSkills, type CatalogSkill } from "@hindsight-os/skills-catalog";
import { createAmendmentWithin } from "../../src/services/skill-amendments";
import { createCompany, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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
async function aTeam(name: string) {
  const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "", variables: {}, team: { kind: "new", name } }, person());
  return { teamId: made.teamId, functionId: made.businessFunctionId, agent: made.agentIds[0]! };
}
/** The body of the skill as the run of the agent reads it, with no marker of an amendment. */
async function reads(agentId: string, slug = SLUG, organizationId = companyId): Promise<string> {
  const body = (await ctx.services.skills.forAgent(organizationId, agentId)).find((skill) => skill.slug === slug)?.body ?? "";
  return body.replace(/<!--hos-amendment:[^>]*-->/g, "").replace(/<!--\/hos-amendment-->/g, "");
}
const ofOrganization = async (slug = SLUG, organizationId = companyId) => (await ctx.services.skills.list(organizationId, null)).find((skill) => skill.teamId === null && skill.slug === slug)!;
const versionsOf = async (skillId: string) => (await ctx.db.select({ n: skillVersions.versionNumber }).from(skillVersions).where(eq(skillVersions.skillId, skillId))).length;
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
    const quote = (text: string): RuleQuote => ({ sourceId: "comment:1", taskId: null, quote: text, at: "2026-11-20T10:00:00.000Z" });
    async function amended(functionId: string, skillId: string): Promise<string> {
      const rule = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: functionId, text: RULE, reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: null, checkQuestion: null, quotes: [quote(RULE)], supersedesRuleKey: null }, person());
      return createAmendmentWithin(ctx.db, { companyId, skillId, ruleKey: rule.id, quote: SHIPPED_LINE, replacement: REPLACEMENT });
    }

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

    it("replaces a line, the server starts with a version that has no such line, and the agent reads the shipped text", async () => {
      const { agent, functionId } = await aTeam("Line gone");
      const id = await amended(functionId, (await ofOrganization()).id);
      shipNext(SLUG, (body) => withLine(body.replace(SHIPPED_LINE, "The next shipped version says this in other words."), NEXT_LINE));
      await start();
      const read = await reads(agent);
      expect(read).toContain("The next shipped version says this in other words.");
      expect(read).not.toContain(REPLACEMENT);
      // The amendment is kept as a row. It has no line to replace.
      expect(await ctx.db.select({ id: skillAmendments.id }).from(skillAmendments).where(eq(skillAmendments.id, id))).toHaveLength(1);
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

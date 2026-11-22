import { and, eq } from "drizzle-orm";
import { newId, skillAmendments, tasks, teams } from "@hindsight-os/db";
import type { RuleQuote } from "@hindsight-os/shared";
import type { CatalogSkill } from "@hindsight-os/skills-catalog";
import { createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { withAmendments } from "./skill-amendments";

/** Plan Part D, Task D1: an amendment changes one line of a skill for one organization. */
const OLD_LINE = "Praise the competitor when the work is good.";
const NEW_LINE = "Name no competitor.";
const RULE = "Never praise a competitor.";
const skillMd = (version: string, line: string) => `---\nname: hook-craft\ndescription: How the team writes a hook.\nversion: ${version}\n---\n\n# Hook craft\n\nOpen with the question.\n${line}\n`;
const entryAt = (version: string, line: string): CatalogSkill => ({
  slug: "hook-craft",
  frontmatter: { name: "hook-craft", description: "How the team writes a hook.", version, inputs: [], outputs: [], tags: [], requires: [] },
  files: [{ path: "SKILL.md", body: skillMd(version, line) }],
});
/** What the catalog ships now. A test changes it to ship an update. */
let shipped = entryAt("1", OLD_LINE);

let ctx: TestContext;
let companyId: string;
let teamId: string;
let functionId: string;
let lead: { id: string };
let writer: { id: string };
let skillId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "skillamendments", runtime: "manual", skillCatalog: () => [], skillSolutionCatalog: () => [shipped] });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  shipped = entryAt("1", OLD_LINE);
  companyId = (await createCompany(ctx)).id;
  lead = (await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" })) as typeof lead;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })) as typeof writer;
  teamId = (await createTeam(ctx, companyId, { name: "Media Network", slug: "media-network", agentIds: [lead.id, writer.id] })).id;
  await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
  functionId = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Videos", slug: "videos" })).id;
  skillId = await ctx.db.transaction((tx) => ctx.services.skills.installForAgentsWithin(tx, companyId, teamId, shipped, [lead.id, writer.id], null));
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const rulesBase = () => `/api/v1/companies/${companyId}/rules`;
const quote = (text: string): RuleQuote => ({ sourceId: "comment:1", taskId: null, quote: text, at: "2026-11-20T10:00:00.000Z" });

/** A person rule of the function, as a note makes it. Answers its key. */
async function aPersonRule(text = RULE): Promise<string> {
  const made = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: functionId, text, reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: null, checkQuestion: null, quotes: [quote(text)], supersedesRuleKey: null }, person());
  return made.id;
}
async function anAmendment(ruleKey: string): Promise<string> {
  const id = newId();
  await ctx.db.insert(skillAmendments).values({ id, companyId, skillId, ruleKey, quote: OLD_LINE, replacement: NEW_LINE });
  return id;
}
const statusOf = async (id: string) => (await ctx.db.select({ status: skillAmendments.status }).from(skillAmendments).where(eq(skillAmendments.id, id)))[0]?.status;
const promptOf = async (agentId: string) => (await ctx.services.skills.forAgent(companyId, agentId)).find((skill) => skill.slug === "hook-craft")?.body ?? "";
const getSkill = async (agentId: string) => (await ctx.services.skills.readForAgent(companyId, agentId, "hook-craft")).files.find((file) => file.path === "SKILL.md")!.body;
const amended = (ruleText: string) => `${NEW_LINE} (Amended to follow the person's rule: "${ruleText}".)`;
const checkTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, lead.id)));

describe("withAmendments", () => {
  it("puts the replacement and the note where the quote is, and leaves a body without the quote as it is", () => {
    const body = `One.\n${OLD_LINE}\nTwo.`;
    expect(withAmendments(body, [{ quote: OLD_LINE, replacement: NEW_LINE, ruleText: RULE }])).toBe(`One.\n${amended(RULE)}\nTwo.`);
    expect(withAmendments("One.\nTwo.", [{ quote: OLD_LINE, replacement: NEW_LINE, ruleText: RULE }])).toBe("One.\nTwo.");
  });
});

describe("a skill amendment", () => {
  it("changes the line in forAgent and in get_skill, and the skill's own files stay as they are", async () => {
    await anAmendment(await aPersonRule());
    for (const body of [await promptOf(writer.id), await getSkill(writer.id)]) {
      expect(body).toContain(amended(RULE));
      expect(body).not.toContain(OLD_LINE);
    }
    const detail = await ctx.services.skills.get(companyId, skillId, null);
    expect(detail.files[0]!.body).toContain(OLD_LINE);
    expect(detail).toMatchObject({ edited: false, currentVersion: 1 });
  });

  it("names the current text of the rule, so an edit of the rule changes the note", async () => {
    const key = await aPersonRule();
    await anAmendment(key);
    expect((await ctx.request("PATCH", `${rulesBase()}/${key}`, { text: "Never praise a rival." })).status).toBe(200);
    expect(await promptOf(writer.id)).toContain(amended("Never praise a rival."));
  });

  it("becomes applied after an agent's edit that starts from the amended body", async () => {
    const id = await anAmendment(await aPersonRule());
    const read = await ctx.services.skills.readForAgent(companyId, writer.id, "hook-craft");
    const files = read.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\nClose with a question.\n` } : file));
    const { held } = await ctx.services.skills.writeByAgent(companyId, { agentId: writer.id, runId: null }, { slug: "hook-craft", files, reason: "The best videos closed with a question." });
    expect(held).toBe(false);
    expect(await statusOf(id)).toBe("applied");
    const body = await promptOf(writer.id);
    expect(body).toContain(amended(RULE));
    expect(body.split("Amended to follow").length).toBe(2);
  });

  it("becomes stale after a catalog update that removes the quote, and the team lead gets one task", async () => {
    const id = await anAmendment(await aPersonRule());
    shipped = entryAt("2", "Compare the work with the best in the field.");
    await ctx.services.skills.installUpdate(companyId, skillId, person());
    expect(await statusOf(id)).toBe("stale");
    const opened = await checkTasks();
    expect(opened).toHaveLength(1);
    expect(opened[0]!.description).toContain(RULE);
    expect(opened[0]!.description).toContain(OLD_LINE);
    expect(opened[0]!.title).toBe("Check the skill hook-craft against the person's rules");
    expect(await promptOf(writer.id)).toContain("Compare the work with the best in the field.");
  });

  it("becomes stale when the solution install updates the team's copy, with one task", async () => {
    const id = await anAmendment(await aPersonRule());
    shipped = entryAt("2", "Compare the work with the best in the field.");
    await ctx.db.transaction((tx) => ctx.services.skills.installForAgentsWithin(tx, companyId, teamId, shipped, [], null));
    expect(await statusOf(id)).toBe("stale");
    expect(await checkTasks()).toHaveLength(1);
  });

  it("does not stop the skill from installing a catalog update", async () => {
    const id = await anAmendment(await aPersonRule());
    shipped = entryAt("2", OLD_LINE);
    const before = await ctx.services.skills.get(companyId, skillId, null);
    expect(before).toMatchObject({ edited: false, updateAvailable: true });
    const { updated } = await ctx.services.skills.updateUnedited(companyId, person());
    expect(updated.map((skill) => skill.id)).toEqual([skillId]);
    expect((await ctx.services.skills.get(companyId, skillId, null)).declaredVersion).toBe("2");
    expect(await statusOf(id)).toBe("active");
    expect(await promptOf(writer.id)).toContain(amended(RULE));
    expect(await checkTasks()).toHaveLength(0);
  });

  it("becomes removed when the person removes the rule, and the body has the original line again", async () => {
    const key = await aPersonRule();
    const id = await anAmendment(key);
    expect((await ctx.request("POST", `${rulesBase()}/${key}/drop`)).status).toBe(200);
    expect(await statusOf(id)).toBe("removed");
    const body = await promptOf(writer.id);
    expect(body).toContain(OLD_LINE);
    expect(body).not.toContain(NEW_LINE);
  });

  it("becomes active again when the person restores the rule and the quote is still in the skill", async () => {
    const key = await aPersonRule();
    const id = await anAmendment(key);
    await ctx.request("POST", `${rulesBase()}/${key}/drop`);
    expect((await ctx.request("POST", `${rulesBase()}/${key}/restore`)).status).toBe(200);
    expect(await statusOf(id)).toBe("active");
    expect(await promptOf(writer.id)).toContain(amended(RULE));
  });

  it("stays removed after a restore when a catalog update removed the quote in the meantime", async () => {
    const key = await aPersonRule();
    const id = await anAmendment(key);
    await ctx.request("POST", `${rulesBase()}/${key}/drop`);
    shipped = entryAt("2", "Compare the work with the best in the field.");
    await ctx.services.skills.installUpdate(companyId, skillId, person());
    await ctx.request("POST", `${rulesBase()}/${key}/restore`);
    expect(await statusOf(id)).toBe("removed");
    expect(await checkTasks()).toHaveLength(0);
  });

  it("changes nothing when the rule is no longer active", async () => {
    const key = await aPersonRule();
    await anAmendment(key);
    await ctx.db.transaction((tx) => ctx.services.rules.dropWithin(tx, companyId, key, person(), "A later note of the person replaced this rule."));
    expect(await promptOf(writer.id)).toContain(OLD_LINE);
  });
});

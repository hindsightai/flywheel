import { and, eq } from "drizzle-orm";
import { newId, skillAmendments, tasks, teams } from "@hindsight-os/db";
import type { RuleQuote } from "@hindsight-os/shared";
import type { CatalogSkill } from "@hindsight-os/skills-catalog";
import { createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { stripNotes, staleCheckDescription, withAmendments } from "./skill-amendments";

/** Plan Part D, Task D1: an amendment changes one line of a skill for one organization. */
const OLD_LINE = "Praise the competitor when the work is good.";
const NEW_LINE = "Name no competitor.";
const RULE = "Never praise a competitor.";
const skillMd = (version: string, line: string, slug = "hook-craft") => `---\nname: ${slug}\ndescription: How the team writes a hook.\nversion: ${version}\n---\n\n# Hook craft\n\nOpen with the question.\n${line}\n`;
const entryAt = (version: string, line: string, slug = "hook-craft"): CatalogSkill => ({
  slug,
  frontmatter: { name: slug, description: "How the team writes a hook.", version, inputs: [], outputs: [], tags: [], requires: [] },
  files: [{ path: "SKILL.md", body: skillMd(version, line, slug) }],
});
/** What the solution ships now. A test changes it to ship an update. */
let shipped = entryAt("1", OLD_LINE);
/** An organization skill the general catalog ships. */
let shippedForAll = entryAt("1", OLD_LINE, "post-craft");

let ctx: TestContext;
let companyId: string;
let teamId: string;
let functionId: string;
let lead: { id: string };
let writer: { id: string };
let skillId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "skillamendments", runtime: "manual", skillCatalog: () => [shippedForAll], skillSolutionCatalog: () => [shipped] });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  shipped = entryAt("1", OLD_LINE);
  shippedForAll = entryAt("1", OLD_LINE, "post-craft");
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
async function anAmendment(ruleKey: string, over: { quote?: string; replacement?: string; skillId?: string } = {}): Promise<string> {
  const id = newId();
  await ctx.db.insert(skillAmendments).values({ id, companyId, skillId: over.skillId ?? skillId, ruleKey, quote: over.quote ?? OLD_LINE, replacement: over.replacement ?? NEW_LINE });
  // Rows made in one test keep their order, oldest first.
  await new Promise((r) => setTimeout(r, 5));
  return id;
}
const storedBody = async () => (await ctx.services.skills.get(companyId, skillId, null)).files.find((file) => file.path === "SKILL.md")!.body;
/** The agent saves what it read with get_skill, plus one line. */
async function agentSavesWhatItRead(extra = "Close with a question.") {
  const read = await ctx.services.skills.readForAgent(companyId, writer.id, "hook-craft");
  const files = read.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: `${file.body.trimEnd()}\n${extra}\n` } : file));
  return ctx.services.skills.writeByAgent(companyId, { agentId: writer.id, runId: null }, { slug: "hook-craft", files, reason: "The best videos closed with a question." });
}
const count = (text: string, part: string) => text.split(part).length - 1;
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

  it("changes a quote only when it occurs exactly once", () => {
    expect(withAmendments("Post. Post.", [{ quote: "Post.", replacement: "Wait.", ruleText: RULE }])).toBe("Post. Post.");
  });

  it("does not change a body that already holds the replacement", () => {
    const body = "Post daily. Skip Sundays.";
    expect(withAmendments(body, [{ quote: "Post daily.", replacement: "Post daily. Skip Sundays.", ruleText: RULE }])).toBe(body);
  });

  it("applies the oldest first, and skips a later quote that the earlier change removed", () => {
    const out = withAmendments("X Y Z", [
      { quote: "X Y", replacement: "A", ruleText: "One." },
      { quote: "Y Z", replacement: "B", ruleText: "Two." },
    ]);
    expect(out).toBe(`A (Amended to follow the person's rule: "One.".) Z`);
  });

  it("stripNotes removes every note and keeps the replacement", () => {
    expect(stripNotes(`One.\n${amended(RULE)}\nTwo. (Amended to follow the person's rule: "Be short.".)`)).toBe(`One.\n${NEW_LINE}\nTwo.`);
  });
});

describe("the task to check a stale amendment", () => {
  const lines = [{ rule: RULE, quote: OLD_LINE, replacement: NEW_LINE }];
  it("names the catalog for a catalog update and the source for a source update", () => {
    const catalog = staleCheckDescription({ slug: "hook-craft", origin: "catalog", sourceName: null, organizationWide: false, lines });
    expect(catalog).toContain("The catalog has a new version of the skill hook-craft.");
    expect(catalog).toContain("write_skill");
    const source = staleCheckDescription({ slug: "hook-craft", origin: "source", sourceName: "Team playbooks", organizationWide: false, lines });
    expect(source).toContain("The source Team playbooks has a new version of the skill hook-craft.");
    expect(source).not.toContain("catalog");
  });
  it("tells the lead to ask the person when the skill belongs to the organization", () => {
    const text = staleCheckDescription({ slug: "post-craft", origin: "catalog", sourceName: null, organizationWide: true, lines });
    expect(text).not.toContain("write_skill");
    expect(text).toContain("Ask the person");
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
    expect(count(body, NEW_LINE)).toBe(1);
    expect(body).not.toContain("Amended to follow");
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

describe("an edit of an amended skill", () => {
  it("saves no note, and a replacement that keeps the quote reads once", async () => {
    const id = await anAmendment(await aPersonRule("Post on six days a week."), { quote: "Open with the question.", replacement: "Open with the question. Skip Sundays." });
    expect((await agentSavesWhatItRead()).held).toBe(false);
    expect(await storedBody()).not.toContain("Amended to follow");
    expect(await statusOf(id)).toBe("applied");
    const body = await promptOf(writer.id);
    expect(count(body, "Skip Sundays.")).toBe(1);
    expect(count(body, "Amended to follow")).toBe(0);
  });

  it("stays active when the edit keeps the quote and not the replacement", async () => {
    const id = await anAmendment(await aPersonRule());
    const files = [{ path: "SKILL.md", body: `${skillMd("1", OLD_LINE).trimEnd()}\nClose with a question.\n` }];
    await ctx.services.skills.writeByAgent(companyId, { agentId: writer.id, runId: null }, { slug: "hook-craft", files, reason: "The best videos closed with a question." });
    expect(await statusOf(id)).toBe("active");
    expect(count(await promptOf(writer.id), amended(RULE))).toBe(1);
  });

  it("marks the earlier of two overlapping amendments applied and keeps the later one active", async () => {
    const first = await anAmendment(await aPersonRule("Ask first."), { quote: "Open with the", replacement: "Begin by asking the" });
    const second = await anAmendment(await aPersonRule("Use a number."), { quote: "with the question", replacement: "with a number" });
    expect(await getSkill(writer.id)).toContain("Begin by asking the (Amended");
    await agentSavesWhatItRead();
    expect(await statusOf(first)).toBe("applied");
    expect(await statusOf(second)).toBe("active");
  });

  it("strips a note from a studio write, and settles it the same as an agent edit", async () => {
    const id = await anAmendment(await aPersonRule());
    const files = [{ path: "SKILL.md", body: skillMd("1", amended(RULE)) }];
    await ctx.services.skills.write(companyId, skillId, { files, summary: "The person took the change" }, person());
    expect(await storedBody()).not.toContain("Amended to follow");
    expect(await statusOf(id)).toBe("applied");
  });

  it("is active again after a reset to the catalog body, and a rename keeps it", async () => {
    const id = await anAmendment(await aPersonRule());
    await agentSavesWhatItRead();
    expect(await statusOf(id)).toBe("applied");
    await ctx.services.skills.reset(companyId, skillId, 1, person());
    expect(await statusOf(id)).toBe("active");
    expect(count(await promptOf(writer.id), amended(RULE))).toBe(1);
    expect(await checkTasks()).toHaveLength(0);
    await ctx.services.skills.rename(companyId, skillId, "hook-making", person());
    expect(await statusOf(id)).toBe("active");
    expect((await ctx.services.skills.forAgent(companyId, writer.id)).find((skill) => skill.slug === "hook-making")?.body).toContain(amended(RULE));
  });
});

describe("a stale amendment", () => {
  it("stays active when the team has no lead, and a later update with a lead opens the task", async () => {
    const id = await anAmendment(await aPersonRule());
    await ctx.db.update(teams).set({ leadAgentId: null }).where(eq(teams.id, teamId));
    shipped = entryAt("2", "Compare the work with the best in the field.");
    await ctx.services.skills.installUpdate(companyId, skillId, person());
    expect(await statusOf(id)).toBe("active");
    expect(await checkTasks()).toHaveLength(0);
    await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
    shipped = entryAt("3", "Compare the work with the best in the field.");
    await ctx.services.skills.installUpdate(companyId, skillId, person());
    expect(await statusOf(id)).toBe("stale");
    const opened = await checkTasks();
    expect(opened).toHaveLength(1);
    expect(opened[0]!.description).toContain("The catalog has a new version of the skill hook-craft.");
  });

  it("of an organization skill opens one task for the lead of each team whose agent has the skill", async () => {
    const lead2 = (await hireAgent(ctx, companyId, { name: "Lead two", title: "Lead" })) as { id: string };
    const writer2 = (await hireAgent(ctx, companyId, { name: "Writer two", title: "Writer" })) as { id: string };
    const team2 = (await createTeam(ctx, companyId, { name: "Search", slug: "search", agentIds: [lead2.id, writer2.id] })).id;
    await ctx.db.update(teams).set({ leadAgentId: lead2.id }).where(eq(teams.id, team2));
    const forAll = await ctx.services.skills.install(companyId, "post-craft", null, [writer.id, writer2.id], person());
    const id = await anAmendment(await aPersonRule(), { skillId: forAll.id });
    shippedForAll = entryAt("2", "Compare the work with the best in the field.", "post-craft");
    await ctx.services.skills.installUpdate(companyId, forAll.id, person());
    expect(await statusOf(id)).toBe("stale");
    const opened = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, "Check the skill post-craft against the person's rules")));
    expect(opened.map((task) => task.assigneeId).sort()).toEqual([lead.id, lead2.id].sort());
  });
});

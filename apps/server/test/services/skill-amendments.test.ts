import { and, eq } from "drizzle-orm";
import { agents, newId, skillAmendments, tasks, teams } from "@hindsight-os/db";
import type { RuleQuote } from "@hindsight-os/shared";
import type { CatalogSkill } from "@hindsight-os/skills-catalog";
import { asAgent, boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { amendmentNote, createAmendmentWithin, stripNotes, staleCheckDescription, withAmendments } from "../../src/services/skill-amendments";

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
async function aPersonRule(text = RULE, scope: { stageKey?: string; roleKey?: string } = {}): Promise<string> {
  const made = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: functionId, text, reason: null, act: null, setting: null, source: "person", status: "active", stageKey: scope.stageKey ?? null, roleKey: scope.roleKey ?? null, checkQuestion: null, quotes: [quote(text)], supersedesRuleKey: null }, person());
  return made.id;
}
async function anAmendment(ruleKey: string, over: { quote?: string; replacement?: string; skillId?: string } = {}): Promise<string> {
  const id = await createAmendmentWithin(ctx.db, { companyId, skillId: over.skillId ?? skillId, ruleKey, quote: over.quote ?? OLD_LINE, replacement: over.replacement ?? NEW_LINE });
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
/** The text without the markers around each note, so a test reads the note as the agent reads it. */
const visible = (text: string) => text.replace(/<!--hos-amendment:[^>]*-->/g, "").replace(/<!--\/hos-amendment-->/g, "");
const promptOf = async (agentId: string) => visible((await ctx.services.skills.forAgent(companyId, agentId)).find((skill) => skill.slug === "hook-craft")?.body ?? "");
const getSkill = async (agentId: string) => visible((await ctx.services.skills.readForAgent(companyId, agentId, "hook-craft")).files.find((file) => file.path === "SKILL.md")!.body);
const amended = (ruleText: string) => `${NEW_LINE} (Amended to follow the person's rule: "${ruleText}".)`;
const checkTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, lead.id)));

describe("withAmendments", () => {
  it("puts the replacement and the note where the quote is, and leaves a body without the quote as it is", () => {
    const body = `One.\n${OLD_LINE}\nTwo.`;
    expect(withAmendments(body, [{ id: "a1", quote: OLD_LINE, replacement: NEW_LINE, ruleText: RULE }])).toBe(`One.\n${NEW_LINE}<!--hos-amendment:a1--> (Amended to follow the person's rule: "${RULE}".)<!--/hos-amendment-->\nTwo.`);
    expect(withAmendments("One.\nTwo.", [{ id: "a1", quote: OLD_LINE, replacement: NEW_LINE, ruleText: RULE }])).toBe("One.\nTwo.");
  });

  it("changes a quote only when it occurs exactly once", () => {
    expect(withAmendments("Post. Post.", [{ id: "a1", quote: "Post.", replacement: "Wait.", ruleText: RULE }])).toBe("Post. Post.");
  });

  it("does not change a body that already holds the replacement", () => {
    const body = "Post daily. Skip Sundays.";
    expect(withAmendments(body, [{ id: "a1", quote: "Post daily.", replacement: "Post daily. Skip Sundays.", ruleText: RULE }])).toBe(body);
  });

  it("applies the oldest first, and skips a later quote that the earlier change removed", () => {
    const out = visible(withAmendments("X Y Z", [
      { id: "a1", quote: "X Y", replacement: "A", ruleText: "One." },
      { id: "a2", quote: "Y Z", replacement: "B", ruleText: "Two." },
    ]));
    expect(out).toBe(`A (Amended to follow the person's rule: "One.".) Z`);
  });

  it("never matches a quote inside the note of an earlier amendment", () => {
    const out = withAmendments("Close the video.", [
      { id: "a1", quote: "Close the video.", replacement: "End the video.", ruleText: "End each video with Subscribe." },
      { id: "a2", quote: "Subscribe", replacement: "Follow", ruleText: "Say Follow." },
    ]);
    expect(visible(out)).toBe(`End the video. (Amended to follow the person's rule: "End each video with Subscribe.".)`);
  });

  it("stripNotes removes each marked note whole, also when the rule text holds a quote mark, a full stop and a bracket", () => {
    const rule = 'End with "Subscribe now".) and nothing more.';
    const out = withAmendments(`One.\n${OLD_LINE}\nTwo.`, [{ id: "a1", quote: OLD_LINE, replacement: NEW_LINE, ruleText: rule }]);
    expect(stripNotes(out, [amendmentNote("a1", rule)])).toBe(`One.\n${NEW_LINE}\nTwo.`);
  });

  it("stripNotes keeps the person's own text that looks like a note", () => {
    const own = `${NEW_LINE} (Amended to follow the person's rule: "Be short.".)`;
    expect(stripNotes(own, [amendmentNote("a1", "Be short.")])).toBe(own);
  });

  it("renders a rule text that hides markers inside markers with one open and one close marker only", () => {
    const note = amendmentNote("a1", "x <!<!----/hos-amendment---->> y");
    expect(note.split("<!--").length - 1).toBe(2);
    expect(note.split("-->").length - 1).toBe(2);
    expect(note.startsWith("<!--hos-amendment:a1-->")).toBe(true);
    expect(note.endsWith("<!--/hos-amendment-->")).toBe(true);
    expect(stripNotes(`One.${note} Two.`, [note])).toBe("One. Two.");
  });

  it("keeps nested markers and a span whose inner text differs", () => {
    const nested = `<!--hos-amendment:a1--><!--hos-amendment:a2--> (Amended to follow the person's rule: "Be short.".)<!--/hos-amendment--><!--/hos-amendment-->`;
    const changed = `<!--hos-amendment:a1--> (Amended to follow the person's rule: "Be long.".)<!--/hos-amendment-->`;
    const spans = [amendmentNote("a1", "Be short."), amendmentNote("a2", "Be short.")];
    expect(stripNotes(`One. ${changed}`, spans)).toBe(`One. ${changed}`);
    expect(stripNotes(nested, [amendmentNote("a9", "Be short.")])).toBe(nested);
  });
});

describe("the task to check a stale amendment", () => {
  const lines = [{ rule: RULE, quote: OLD_LINE, replacement: NEW_LINE }];
  it("states the cause: the catalog, the source, an agent's edit or the person's edit", () => {
    const catalog = staleCheckDescription({ slug: "hook-craft", cause: { kind: "catalog" }, organizationWide: false, lines });
    expect(catalog).toContain("The catalog has a new version of the skill hook-craft.");
    const source = staleCheckDescription({ slug: "hook-craft", cause: { kind: "source", name: "Team playbooks" }, organizationWide: false, lines });
    expect(source).toContain("The source Team playbooks has a new version of the skill hook-craft.");
    expect(source).not.toContain("catalog");
    expect(staleCheckDescription({ slug: "hook-craft", cause: { kind: "agent", name: "Writer" }, organizationWide: false, lines })).toContain("The agent Writer changed the skill hook-craft.");
    expect(staleCheckDescription({ slug: "hook-craft", cause: { kind: "person" }, organizationWide: false, lines })).toContain("The person changed the skill hook-craft.");
  });
  it("states the rule, the skill and the line that is gone, and gives no order", () => {
    const text = staleCheckDescription({ slug: "hook-craft", cause: { kind: "catalog" }, organizationWide: false, lines });
    expect(text.split("\n\n")).toEqual([
      "The catalog has a new version of the skill hook-craft. A rule of the person changed 1 line of the skill. The skill does not have that line now, so the rule changes nothing in the skill.",
      "The skill belongs to your team.",
      `The rule: ${RULE}\nThe line that is gone: ${OLD_LINE}\nThe line that the rule put in its place: ${NEW_LINE}`,
    ]);
    expect(text).not.toMatch(/\b(Read|Check|Ask|Change|Use|Call|Put|Write)\b|write_skill|get_skill|must|should/);
  });
  it("says that the skill belongs to the organization", () => {
    const text = staleCheckDescription({ slug: "post-craft", cause: { kind: "catalog" }, organizationWide: true, lines });
    expect(text).toContain("The skill belongs to the organization.");
    expect(text).not.toContain("your team");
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

  it("names the current text of the rule, so an edit of the rule's check keeps the amendment and its note", async () => {
    const key = await aPersonRule();
    await anAmendment(key);
    expect((await ctx.request("PATCH", `${rulesBase()}/${key}`, { checkQuestion: "Does the work praise a competitor?" })).status).toBe(200);
    expect(await promptOf(writer.id)).toContain(amended(RULE));
  });

  it("becomes stale when the person edits the rule's text, and the sweep amends the line again with the new text", async () => {
    const key = await aPersonRule();
    const id = await anAmendment(key);
    ctx.hindsight.setReflectAnswer("hos-acme-media-network", (query) => query.includes('"Never praise a rival."') && query.includes("The skill:"), { text: "", structured: { conflicts: [{ quote: OLD_LINE, replacement: NEW_LINE }] }, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
    expect((await ctx.request("PATCH", `${rulesBase()}/${key}`, { text: "Never praise a rival." })).status).toBe(200);
    await ctx.services.personRules.idle();
    expect(await statusOf(id)).toBe("stale");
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

  it("becomes removed in the transaction that drops the rule, with no call after the commit", async () => {
    const key = await aPersonRule();
    const id = await anAmendment(key);
    const inside = await ctx.db.transaction(async (tx) => {
      await ctx.services.rules.dropWithin(tx, companyId, key, person(), "A later note of the person replaced this rule.");
      return (await tx.select({ status: skillAmendments.status }).from(skillAmendments).where(eq(skillAmendments.id, id)))[0]?.status;
    });
    expect(inside).toBe("removed");
    expect(await promptOf(writer.id)).toContain(OLD_LINE);
  });

  it("stays active when the transaction that drops the rule rolls back", async () => {
    const key = await aPersonRule();
    const id = await anAmendment(key);
    await expect(
      ctx.db.transaction(async (tx) => {
        await ctx.services.rules.dropWithin(tx, companyId, key, person(), null);
        throw new Error("the caller fails after the drop");
      }),
    ).rejects.toThrow("the caller fails after the drop");
    expect(await statusOf(id)).toBe("active");
    expect(await promptOf(writer.id)).toContain(amended(RULE));
  });

  it("of an older rule becomes removed when a restore of the later rule drops the older rule again", async () => {
    const older = await aPersonRule();
    const id = await anAmendment(older);
    const later = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: functionId, text: "Praise a competitor only for a true fact.", reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: null, checkQuestion: null, quotes: [quote("Praise a competitor only for a true fact.")], supersedesRuleKey: older }, person());
    const dropped = await ctx.db.transaction((tx) => ctx.services.rules.dropWithin(tx, companyId, later.id, person(), null));
    expect(await statusOf(id)).toBe("active");
    expect((await ctx.request("POST", `${rulesBase()}/${dropped.id}/restore`)).status).toBe(200);
    expect(await statusOf(id)).toBe("removed");
  });

  it("becomes removed when the person stops a hold of the rule", async () => {
    const held = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: functionId, text: "Ask before a work product goes out.", reason: null, act: "send_out_deliverable", setting: null, effect: "hold", tool: null, source: "person", status: "active" }, person());
    const id = await anAmendment(held.id);
    await ctx.services.rules.stopHolding(companyId, held.id, person());
    expect(await statusOf(id)).toBe("removed");
  });
});

/**
 * Plan Part E, Task E1: the run prompt shows a rule only for its stage and its role. A note in a skill names the rule
 * it follows, so the note reaches the same runs as the rule.
 */
describe("an amendment of a rule with a scope", () => {
  const promptAt = async (agentId: string, stageKey: string | null) => visible((await ctx.services.skills.forAgent(companyId, agentId, { stageKey })).find((skill) => skill.slug === "hook-craft")?.body ?? "");

  it("reaches only an agent of the rule's role, in the prompt and in get_skill", async () => {
    await ctx.db.update(agents).set({ solutionRoleKey: "editor" }).where(eq(agents.id, lead.id));
    await ctx.db.update(agents).set({ solutionRoleKey: "writer" }).where(eq(agents.id, writer.id));
    await anAmendment(await aPersonRule(RULE, { roleKey: "editor" }));
    expect(await promptOf(lead.id)).toContain(amended(RULE));
    expect(await getSkill(lead.id)).toContain(amended(RULE));
    for (const body of [await promptOf(writer.id), await getSkill(writer.id)]) {
      expect(body).toContain(OLD_LINE);
      expect(body).not.toContain("Amended to follow");
    }
  });

  /** The stages "script" and "publish", and a task of the writer at one stage. Answers the task's id. */
  async function aTaskAt(stageKey: string): Promise<string> {
    const pipeline = await ctx.services.pipelines.createPipeline(
      companyId,
      { key: `steps-${stageKey}`, name: "Steps", description: "", intakeForm: [], stages: ["script", "publish"].map((key, position) => ({ key, name: key, description: "", ownerAgentId: null, isTerminal: position === 1, slaMinutes: null, position })) },
      person(),
    );
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks`, { title: `Work at ${stageKey}`, businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id }, status: "todo" });
    const taskId = String((await res.json()).id);
    await ctx.db.update(tasks).set({ workProductStageId: pipeline.stages.find((stage) => stage.key === stageKey)!.id }).where(eq(tasks.id, taskId));
    return taskId;
  }
  const token = () => (writer as unknown as { apiKey: { token: string } }).apiKey.token;
  /** What get_skill answers the writer, in a run on the task, or with no run. */
  async function getSkillAs(taskId: string | null): Promise<string> {
    const headers = taskId ? boundAgent(token(), (await startRun(ctx, companyId, writer.id, taskId)).id) : asAgent(token());
    const res = await ctx.request("GET", "/api/v1/agents/me/skills/hook-craft", undefined, headers);
    expect(res.status).toBe(200);
    return visible(((await res.json()) as { files: { path: string; body: string }[] }).files.find((file) => file.path === "SKILL.md")!.body);
  }

  it("reaches get_skill only in a run on a task of the rule's stage", async () => {
    await anAmendment(await aPersonRule(RULE, { stageKey: "publish" }));
    expect(await getSkillAs(await aTaskAt("publish"))).toContain(amended(RULE));
    const onScript = await getSkillAs(await aTaskAt("script"));
    expect(onScript).toContain(OLD_LINE);
    expect(onScript).not.toContain("Amended to follow");
  });

  it("does not reach get_skill with no task, and reaches it when the rule has no stage", async () => {
    await anAmendment(await aPersonRule(RULE, { stageKey: "publish" }));
    const noTask = await getSkillAs(null);
    expect(noTask).toContain(OLD_LINE);
    expect(noTask).not.toContain("Amended to follow");
    await anAmendment(await aPersonRule("Never praise a rival.", {}), { quote: "Open with the question.", replacement: "Open with the claim." });
    expect(await getSkillAs(null)).toContain("Open with the claim.");
  });

  it("is not settled by an edit that starts from a read on a task of another stage", async () => {
    const id = await anAmendment(await aPersonRule(RULE, { stageKey: "publish" }));
    const taskId = await aTaskAt("script");
    const read = await getSkillAs(taskId);
    expect(read).not.toContain("Amended to follow");
    // The agent rewrites the line its read showed. The rule of the other stage did not change that line for it.
    const run = await startRun(ctx, companyId, writer.id, taskId);
    const res = await ctx.request("POST", "/api/v1/agents/me/skills", { slug: "hook-craft", files: [{ path: "SKILL.md", body: skillMd("1", "Compare the work with the best in the field.") }], reason: "A comparison reads better." }, boundAgent(token(), run.id));
    expect(res.status).toBe(201);
    expect(await statusOf(id)).toBe("active");
    expect(await checkTasks()).toHaveLength(0);
  });

  it("is settled by an edit that starts from a read on a task of the rule's stage", async () => {
    const id = await anAmendment(await aPersonRule(RULE, { stageKey: "publish" }));
    const taskId = await aTaskAt("publish");
    expect(await getSkillAs(taskId)).toContain(amended(RULE));
    const run = await startRun(ctx, companyId, writer.id, taskId);
    const res = await ctx.request("POST", "/api/v1/agents/me/skills", { slug: "hook-craft", files: [{ path: "SKILL.md", body: skillMd("1", "Compare the work with the best in the field.") }], reason: "A comparison reads better." }, boundAgent(token(), run.id));
    expect(res.status).toBe(201);
    expect(await statusOf(id)).toBe("stale");
  });

  it("reaches the prompt of a run only on a task of the rule's stage", async () => {
    await anAmendment(await aPersonRule(RULE, { stageKey: "draft" }));
    expect(await promptAt(writer.id, "draft")).toContain(amended(RULE));
    for (const stageKey of ["review", null]) {
      const body = await promptAt(writer.id, stageKey);
      expect(body).toContain(OLD_LINE);
      expect(body).not.toContain("Amended to follow");
    }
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

  it("applies the older of two overlapping amendments, and the save settles only the one the agent's read applied", async () => {
    const first = await anAmendment(await aPersonRule("Ask first."), { quote: "Open with the", replacement: "Begin by asking the" });
    const second = await anAmendment(await aPersonRule("Use a number."), { quote: "with the question", replacement: "with a number" });
    expect(await getSkill(writer.id)).toContain("Begin by asking the (Amended");
    await agentSavesWhatItRead();
    expect(await statusOf(first)).toBe("applied");
    // The agent's read did not apply the second, so the agent's save does not settle it.
    expect(await statusOf(second)).toBe("active");
    expect(await checkTasks()).toHaveLength(0);
  });

  it("keeps the person's own text that looks like a note when the person saves it", async () => {
    const own = `${NEW_LINE} (Amended to follow the person's rule: "Be short.".)`;
    await ctx.services.skills.write(companyId, skillId, { files: [{ path: "SKILL.md", body: skillMd("1", `${OLD_LINE}\n${own}`) }], summary: "The person wrote a line" }, person());
    expect(await storedBody()).toContain(own);
  });

  it("goes stale and opens a task when the person rewrites the quoted line in the studio", async () => {
    const id = await anAmendment(await aPersonRule());
    await ctx.services.skills.write(companyId, skillId, { files: [{ path: "SKILL.md", body: skillMd("1", "Compare the work with the best in the field.") }], summary: "The person rewrote a line" }, person());
    expect(await statusOf(id)).toBe("stale");
    const opened = await checkTasks();
    expect(opened).toHaveLength(1);
    expect(opened[0]!.description).toContain("The person changed the skill hook-craft.");
  });

  it("goes stale when it was made after the agent's read and the agent's write removes its quote", async () => {
    const read = await ctx.services.skills.readForAgent(companyId, writer.id, "hook-craft");
    const id = await anAmendment(await aPersonRule());
    const files = read.files.map((file) => (file.path === "SKILL.md" ? { ...file, body: file.body.replace(OLD_LINE, "Compare the work with the best in the field.") } : file));
    await ctx.services.skills.writeByAgent(companyId, { agentId: writer.id, runId: null }, { slug: "hook-craft", files, reason: "A comparison reads better." });
    expect(await statusOf(id)).toBe("stale");
    const opened = await checkTasks();
    expect(opened).toHaveLength(1);
    expect(opened[0]!.description).toContain("The agent Writer changed the skill hook-craft.");
  });

  it("strips a marked note from a studio write, and settles it the same as an agent edit", async () => {
    const id = await anAmendment(await aPersonRule());
    const raw = (await ctx.services.skills.readForAgent(companyId, writer.id, "hook-craft")).files.find((file) => file.path === "SKILL.md")!.body;
    expect(raw).toContain("<!--hos-amendment:");
    const files = [{ path: "SKILL.md", body: raw }];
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
    expect(visible((await ctx.services.skills.forAgent(companyId, writer.id)).find((skill) => skill.slug === "hook-making")?.body ?? "")).toContain(amended(RULE));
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

  describe("of a built-in skill, which no agent holds", () => {
    const builtIn = (version: string, line: string): CatalogSkill => ({ ...entryAt(version, line, "post-craft"), frontmatter: { ...entryAt(version, line, "post-craft").frontmatter, builtIn: true } });
    const opened = () => ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, "Check the skill post-craft against the person's rules")));
    /** A second team with a lead and a function. No rule of the tests is for that function. */
    async function aSecondTeam(): Promise<{ teamId: string; leadId: string }> {
      const lead2 = (await hireAgent(ctx, companyId, { name: "Lead two", title: "Lead" })) as { id: string };
      const team2 = (await createTeam(ctx, companyId, { name: "Search", slug: "search", agentIds: [lead2.id] })).id;
      await ctx.db.update(teams).set({ leadAgentId: lead2.id }).where(eq(teams.id, team2));
      await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team2, name: "Pages", slug: "pages" });
      return { teamId: team2, leadId: lead2.id };
    }
    /** The organization's row of the built-in skill, with an amendment of a rule of the function. */
    async function anAmendedBuiltIn(): Promise<{ rowId: string; id: string }> {
      shippedForAll = builtIn("1", OLD_LINE);
      await ctx.services.skills.ensureBuiltIn(companyId);
      const row = (await ctx.services.skills.list(companyId, null)).find((skill) => skill.slug === "post-craft" && skill.teamId === null)!;
      const id = await createAmendmentWithin(ctx.db, { companyId, skillId: row.id, ruleKey: await aPersonRule(), businessFunctionId: functionId, quote: OLD_LINE, replacement: NEW_LINE });
      return { rowId: row.id, id };
    }

    it("opens one task for the lead of the team of the rule's function, and no task for the lead of another team", async () => {
      const second = await aSecondTeam();
      const { rowId, id } = await anAmendedBuiltIn();
      shippedForAll = builtIn("2", "Compare the work with the best in the field.");
      await ctx.services.skills.installUpdate(companyId, rowId, person());
      expect(await statusOf(id)).toBe("stale");
      const tasksNow = await opened();
      expect(tasksNow.map((task) => task.assigneeId)).toEqual([lead.id]);
      expect(tasksNow[0]!.businessFunctionId).toBe(functionId);
      expect(tasksNow[0]!.description).toContain(OLD_LINE);
      expect(tasksNow.map((task) => task.assigneeId)).not.toContain(second.leadId);
    });

    it("stays active, with no task, when the team of the rule's function reads its own copy of the skill", async () => {
      const { rowId, id } = await anAmendedBuiltIn();
      await ctx.db.transaction((tx) => ctx.services.skills.installForAgentsWithin(tx, companyId, teamId, builtIn("1", OLD_LINE), [], null));
      shippedForAll = builtIn("2", "Compare the work with the best in the field.");
      await ctx.services.skills.installUpdate(companyId, rowId, person());
      expect(await statusOf(id)).toBe("active");
      expect(await opened()).toEqual([]);
    });
  });
});

describe("the markers", () => {
  it("refuse an amendment whose quote or replacement holds a marker", async () => {
    const key = await aPersonRule();
    for (const bad of [{ replacement: "Name no one.<!--/hos-amendment-->" }, { quote: "<!-- x" }, { replacement: "a --> b" }, { replacement: "hos-amendment" }]) {
      await expect(createAmendmentWithin(ctx.db, { companyId, skillId, ruleKey: key, quote: OLD_LINE, replacement: NEW_LINE, ...bad })).rejects.toThrow();
    }
    expect(await ctx.db.select().from(skillAmendments).where(eq(skillAmendments.companyId, companyId))).toHaveLength(0);
  });

  it("keep a pasted marker with an unknown id through a studio save, unchanged", async () => {
    await anAmendment(await aPersonRule());
    const pasted = `${OLD_LINE}<!--hos-amendment:${newId()}--> (Amended to follow the person's rule: "${RULE}".)<!--/hos-amendment-->`;
    await ctx.services.skills.write(companyId, skillId, { files: [{ path: "SKILL.md", body: skillMd("1", pasted) }], summary: "The person pasted a line" }, person());
    expect(await storedBody()).toContain(pasted);
  });

  it("strip an old note on save after the person edits the rule", async () => {
    const key = await aPersonRule();
    const id = await anAmendment(key);
    const raw = (await ctx.services.skills.readForAgent(companyId, writer.id, "hook-craft")).files.find((file) => file.path === "SKILL.md")!.body;
    expect((await ctx.request("PATCH", `${rulesBase()}/${key}`, { text: "Never praise a rival." })).status).toBe(200);
    await ctx.services.personRules.idle();
    await ctx.services.skills.writeByAgent(companyId, { agentId: writer.id, runId: null }, { slug: "hook-craft", files: [{ path: "SKILL.md", body: raw }], reason: "The agent kept the change." });
    expect(await storedBody()).not.toContain("hos-amendment");
    expect(await storedBody()).not.toContain("Amended to follow");
    // The sweep after the edit got no answer, so the amendment stayed live, and the save applied it.
    expect(await statusOf(id)).toBe("applied");
  });
});

describe("a held skill change", () => {
  it.each(["removed", "stale", "applied"] as const)("saves no note when the amendment is %s by the time the person approves", async (status) => {
    const key = await aPersonRule();
    const id = await anAmendment(key);
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent changes a skill.", act: "change_skill" }, person());
    const raw = (await ctx.services.skills.readForAgent(companyId, writer.id, "hook-craft")).files.find((file) => file.path === "SKILL.md")!.body;
    expect(raw).toContain("<!--hos-amendment:");
    const { held, result } = await ctx.services.skills.writeByAgent(companyId, { agentId: writer.id, runId: null }, { slug: "hook-craft", files: [{ path: "SKILL.md", body: `${raw.trimEnd()}\nClose with a question.\n` }], reason: "The best videos closed with a question." });
    expect(held).toBe(true);
    if (status === "removed") expect((await ctx.request("POST", `${rulesBase()}/${key}/drop`)).status).toBe(200);
    else await ctx.db.update(skillAmendments).set({ status }).where(eq(skillAmendments.id, id));
    expect(await statusOf(id)).toBe(status);
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${result.request!.id}/accept`, {});
    expect(res.status, await res.clone().text()).toBe(200);
    const body = await storedBody();
    expect(body).toContain("Close with a question.");
    expect(body).not.toContain("hos-amendment");
    expect(body).not.toContain("Amended to follow");
  });
});

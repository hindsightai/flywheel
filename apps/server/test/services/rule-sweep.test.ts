import { and, eq, isNull } from "drizzle-orm";
import type { ReflectResult } from "@hindsight-os/hindsight-client";
import { pipelineStages, agentSkills, agents, businessFunctions, documentRevisions, documents, newId, pipelines, ruleTasks, rules, skills, taskComments, skillAmendments, tasks, teams } from "@hindsight-os/db";
import { TaskCreate, type RuleQuote } from "@hindsight-os/shared";
import { builtInOf, shippedSkills, type CatalogSkill } from "@hindsight-os/skills-catalog";
import { createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { expectFactLines } from "../support/fact-lines";
import { createTestContext, type TestContext } from "../support/harness";
import { CHANGE_THE_PLAN, keepOnce, sweepQuery } from "../../src/services/rule-sweep";
import { functionsOfAgents } from "../../src/services/skill-amendments";

// A test waits up to 5 s for work that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/** Plan Part D, Task D2: a new rule amends the skill lines that conflict with it. */
const OLD_LINE = "Praise the competitor when the work is good.";
const NEW_LINE = "Name no competitor.";
const TWICE = "Check each fact.";
const MARKED = "Keep the hook short. <!-- the editor's note -->";
const RULE = "Never praise a competitor.";
const BANK = "hos-acme-videos-team";
const skillMd = `---\nname: hook-craft\ndescription: How the team writes a hook.\nversion: 1\n---\n\n# Hook craft\n\nOpen with the question.\n${OLD_LINE}\n${TWICE}\n${MARKED}\n${TWICE}\n`;
let shipped: CatalogSkill = {
  slug: "hook-craft",
  frontmatter: { name: "hook-craft", description: "How the team writes a hook.", version: "1", inputs: [], outputs: [], tags: [], requires: [] },
  files: [{ path: "SKILL.md", body: skillMd }],
};
const PLAN_LINE = "Praise a competitor in each video that beats ours.";

let ctx: TestContext;
let companyId: string;
let functionId: string;
let lead: { id: string };
let writer: { id: string };
let skillId: string;
let teamId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "rulesweep", runtime: "manual", skillSolutionCatalog: () => [shipped] });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  shipped = { ...shipped, frontmatter: { ...shipped.frontmatter, version: "1" }, files: [{ path: "SKILL.md", body: skillMd }] };
  companyId = (await createCompany(ctx)).id;
  lead = (await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" })) as typeof lead;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } })) as typeof writer;
  await ctx.db.update(agents).set({ solutionRoleKey: "writer" }).where(eq(agents.id, writer.id));
  teamId = (await createTeam(ctx, companyId, { name: "Videos", slug: "videos-team", agentIds: [lead.id, writer.id] })).id;
  await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
  functionId = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Videos", slug: "videos", deliverableTypes: [{ key: "script", label: "Script", isDeliverable: true }] })).id;
  // Plan 2026-11-24, Part C: the function gets Plan the schedule and its skill. These tests sweep one skill, so the test deletes that skill.
  await ctx.db.delete(skills).where(and(eq(skills.teamId, teamId), eq(skills.slug, "planning-the-schedule-of-a-goal")));
  skillId = await ctx.db.transaction((tx) => ctx.services.skills.installForAgentsWithin(tx, companyId, teamId, shipped, [writer.id], null));
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const quote = (text: string): RuleQuote => ({ sourceId: "comment:1", taskId: null, quote: text, at: "2026-11-20T10:00:00.000Z" });
async function aPersonRule(text = RULE, over: { roleKey?: string | null; businessFunctionId?: string | null } = {}): Promise<string> {
  const made = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: over.businessFunctionId === undefined ? functionId : over.businessFunctionId, text, reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: over.roleKey ?? null, checkQuestion: null, quotes: [quote(text)], supersedesRuleKey: null }, person());
  return made.id;
}
const conflicts = (list: Array<{ quote: string; replacement: string }>): ReflectResult => ({ text: "", structured: { conflicts: list }, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
/** The sweep's answer for the skill, or for the plan. */
const skillAnswer = (list: Array<{ quote: string; replacement: string }>) => ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes("The skill:"), conflicts(list));
const planAnswer = (list: Array<{ quote: string; replacement: string }>) => ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes("The plan:"), conflicts(list));
const amendmentsOf = () => ctx.db.select().from(skillAmendments).where(eq(skillAmendments.companyId, companyId));
const leadTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, lead.id), eq(tasks.title, CHANGE_THE_PLAN)));
const sweepQueries = () => ctx.hindsight.calls.filter((call) => call.operation === "reflect").map((call) => (call.input as { query: string }).query).filter((query) => query.includes("The skill:") || query.includes("The plan:"));
const promptOf = async (agentId: string) => (await ctx.services.skills.forAgent(companyId, agentId)).find((skill) => skill.slug === "hook-craft")?.body ?? "";
const promptBody = () => promptOf(writer.id);
const getSkillOf = async (agentId: string) => (await ctx.services.skills.readForAgent(companyId, agentId, "hook-craft")).files.find((file) => file.path === "SKILL.md")!.body;
const refreshes = () => ctx.hindsight.calls.filter((call) => call.operation === "refreshMentalModel");
const planTasksOpen = async () => (await leadTasks()).filter((task) => task.status !== "done" && task.status !== "cancelled");
/** A second function of the team, and an agent that works only for it and holds the skill. */
async function anotherFunctionAndAgent(): Promise<{ functionId: string; agentId: string }> {
  const other = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Shorts", slug: "shorts" })).id;
  const agent = (await hireAgent(ctx, companyId, { name: "Editor", title: "Editor" })) as { id: string };
  await ctx.db.update(agents).set({ teamId, businessFunctionId: other }).where(eq(agents.id, agent.id));
  await ctx.db.insert(agentSkills).values({ agentId: agent.id, skillId });
  return { functionId: other, agentId: agent.id };
}

/** The plan of the function, as one revision of its plan document. */
async function aPlan(body: string, functionId_ = functionId): Promise<void> {
  const functionId = functionId_;
  // A function made by hand has no pipeline. An install gives one, and the plan document belongs to it.
  const [had] = await ctx.db.select({ pipelineId: businessFunctions.pipelineId }).from(businessFunctions).where(eq(businessFunctions.id, functionId));
  if (!had?.pipelineId) {
    const pipelineId = newId();
    await ctx.db.insert(pipelines).values({ id: pipelineId, companyId, key: `plan-${functionId}`, name: "Plan", businessFunctionId: functionId });
    await ctx.db.update(businessFunctions).set({ pipelineId }).where(eq(businessFunctions.id, functionId));
  }
  const [fn] = await ctx.db.select({ pipelineId: businessFunctions.pipelineId }).from(businessFunctions).where(eq(businessFunctions.id, functionId));
  const [existing] = await ctx.db.select().from(documents).where(and(eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, fn!.pipelineId!), eq(documents.key, "plan")));
  const docId = existing?.id ?? newId();
  if (!existing) await ctx.db.insert(documents).values({ id: docId, companyId, ownerKind: "pipeline", ownerId: fn!.pipelineId!, key: "plan", title: "Plan" });
  const revisionId = newId();
  const number = existing ? 99 : 1;
  await ctx.db.insert(documentRevisions).values({ id: revisionId, companyId, documentId: docId, revisionNumber: number, body });
  await ctx.db.update(documents).set({ currentRevisionId: revisionId }).where(eq(documents.id, docId));
}
/** Waits for a condition that work after the commit makes true, bounded. */
async function eventually<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("keepOnce", () => {
  it("keeps a quote that occurs exactly once, and drops a quote that is not in the body or occurs twice", () => {
    const body = "One.\nTwo.\nOne more.\nTwo.";
    expect(keepOnce(body, [{ quote: "One more.", replacement: "A" }, { quote: "Three.", replacement: "B" }, { quote: "Two.", replacement: "C" }])).toEqual([{ quote: "One more.", replacement: "A" }]);
  });
});

describe("the sweep query", () => {
  it("holds the rule and the text, and gives no example answer", () => {
    const query = sweepQuery(RULE, "skill", skillMd);
    expect(query).toContain(`The person's rule: "${RULE}".`);
    expect(query).toContain(`The skill:\n${skillMd}`);
    expect(sweepQuery(RULE, "plan", "The plan text.")).toContain("The plan:\nThe plan text.");
  });
});

describe("the sweep of a skill", () => {
  it("makes an amendment for a quote that occurs once in the saved body, and the agent reads the new line", async () => {
    const key = await aPersonRule();
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    const result = await ctx.services.personRules.sweepRule(companyId, key);
    expect(result.amendments).toBe(1);
    expect((await amendmentsOf()).map((row) => ({ skillId: row.skillId, ruleKey: row.ruleKey, quote: row.quote, replacement: row.replacement, status: row.status }))).toEqual([{ skillId, ruleKey: key, quote: OLD_LINE, replacement: NEW_LINE, status: "active" }]);
    expect(await promptBody()).toContain(NEW_LINE);
    expect(await promptBody()).not.toContain(OLD_LINE);
  });

  it("makes nothing for a quote that is not in the body, or that occurs twice", async () => {
    const key = await aPersonRule();
    skillAnswer([{ quote: "Praise every competitor.", replacement: NEW_LINE }, { quote: TWICE, replacement: "Check the facts once." }]);
    expect((await ctx.services.personRules.sweepRule(companyId, key)).amendments).toBe(0);
    expect(await amendmentsOf()).toEqual([]);
  });

  it("refuses a quote or a replacement that holds a marker, and makes nothing for it", async () => {
    const key = await aPersonRule();
    skillAnswer([{ quote: MARKED, replacement: "Keep the hook short." }, { quote: OLD_LINE, replacement: `${NEW_LINE}<!--hos-amendment:x-->` }]);
    expect((await ctx.services.personRules.sweepRule(companyId, key)).amendments).toBe(0);
    expect(await amendmentsOf()).toEqual([]);
  });

  it("run a second time makes no second amendment and no second task", async () => {
    const key = await aPersonRule();
    await aPlan(`# Plan\n\n${PLAN_LINE}\n`);
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    planAnswer([{ quote: PLAN_LINE, replacement: "Name no competitor in a video." }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    const again = await ctx.services.personRules.sweepRule(companyId, key);
    expect(again).toMatchObject({ amendments: 0, planTasks: 0 });
    expect(await amendmentsOf()).toHaveLength(1);
    expect(await leadTasks()).toHaveLength(1);
  });

  it("does not read a skill that no agent in the rule's role holds", async () => {
    const key = await aPersonRule(RULE, { roleKey: "editor" });
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    expect(sweepQueries().filter((query) => query.includes("The skill:"))).toEqual([]);
    expect(await amendmentsOf()).toEqual([]);
  });

  it("reads a skill that no agent holds and a stage of the function gives", async () => {
    await ctx.db.delete(agentSkills).where(eq(agentSkills.skillId, skillId));
    const key = await aPersonRule();
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    expect((await ctx.services.personRules.sweepRule(companyId, key)).amendments).toBe(0);

    const pipelineId = newId();
    await ctx.db.insert(pipelines).values({ id: pipelineId, companyId, key: "hooks", name: "Hooks", businessFunctionId: functionId });
    await ctx.db.insert(pipelineStages).values({ id: newId(), companyId, pipelineId, key: "draft", name: "Draft", position: 0, skillId });
    expect((await ctx.services.personRules.sweepRule(companyId, key)).amendments).toBe(1);
    // The run of a task of that stage reads the new line.
    const read = (await ctx.services.skills.forAgent(companyId, writer.id, { stageKey: "draft", stageSkillId: skillId })).find((skill) => skill.ofStage);
    expect(read!.body).toContain(NEW_LINE);
    expect(read!.body).not.toContain(OLD_LINE);
  });

  /** Every agent reads the built-in skills, so a person's rule is checked against them too. */
  it("reads a built-in skill that no agent holds", async () => {
    const [own] = await ctx.db.select().from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId), eq(skills.slug, "starting-and-ending-a-task")));
    const key = await aPersonRule();
    const LINE = "Do the steps in their order.";
    ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes("# Starting and ending a task"), conflicts([{ quote: LINE, replacement: "Do the steps in the order of the rule." }]));
    await ctx.services.personRules.sweepRule(companyId, key);
    expect((await amendmentsOf()).filter((row) => row.skillId === own!.id).map((row) => [row.quote, row.status])).toEqual([[LINE, "active"]]);
  });

  it("whose reflect fails leaves the rule in place and makes nothing", async () => {
    const key = await aPersonRule();
    ctx.hindsight.setReflectError(BANK, new Error("Hindsight timed out."));
    const result = await ctx.services.personRules.sweepRule(companyId, key);
    // 1 reflect for the skill that the writer holds, and 1 for each built-in skill.
    expect(result).toMatchObject({ amendments: 0, failed: 1 + builtInOf(shippedSkills).length });
    const [rule] = await ctx.db.select().from(rules).where(eq(rules.id, key));
    expect(rule).toMatchObject({ status: "active", retiredAt: null });
    expect(await amendmentsOf()).toEqual([]);
  });
});

describe("the sweep of the plan", () => {
  it("opens one task for the lead that lists each quote that occurs once", async () => {
    const key = await aPersonRule();
    await aPlan(`# Plan\n\n${PLAN_LINE}\nPost each day.\nPost each day.\n`);
    planAnswer([{ quote: PLAN_LINE, replacement: "Name no competitor in a video." }, { quote: "Post each day.", replacement: "Post on weekdays." }]);
    expect((await ctx.services.personRules.sweepRule(companyId, key)).planTasks).toBe(1);
    const opened = await leadTasks();
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ businessFunctionId: functionId, status: "todo" });
    expect(opened[0]!.description).toContain(RULE);
    expectFactLines(opened[0]!.description, "changing-the-plan");
    expect(opened[0]!.description).toContain(`- Rule of the person: ${RULE}`);
    expect(opened[0]!.description).not.toMatch(/write_plan|Only you write the plan/);
    expect(opened[0]!.description).toContain(PLAN_LINE);
    expect(opened[0]!.description).toContain("Name no competitor in a video.");
    expect(opened[0]!.description).not.toContain("Post on weekdays.");
  });

  it("opens no task when no line of the plan conflicts", async () => {
    const key = await aPersonRule();
    await aPlan(`# Plan\n\n${PLAN_LINE}\n`);
    planAnswer([]);
    await ctx.services.personRules.sweepRule(companyId, key);
    expect(await leadTasks()).toEqual([]);
  });
});

describe("when the sweep runs", () => {
  const distilled = (words: string, rule = RULE) =>
    ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes(words), { text: "", structured: { isRule: true, rule, repeats: [], replaces: [], stage: null, role: null, check: null }, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
  const aTask = () => ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Hook video", assignee: { kind: "agent", id: writer.id }, status: "in_progress", businessFunctionId: functionId }), person());

  it("a note that makes a new rule amends the skill after the commit", async () => {
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    distilled("Never praise Mem0");
    const task = await aTask();
    const posted = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Never praise Mem0 in a script." });
    expect(posted.status).toBe(201);
    const made = await eventually(amendmentsOf, (rows) => rows.length > 0);
    expect(made.map((row) => row.quote)).toEqual([OLD_LINE]);
    const [rule] = await ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.source, "person")));
    expect(made[0]!.ruleKey).toBe(rule!.id);
  });

  it("a note whose sweep gets no answer still makes the rule", async () => {
    // No sweep answer is set, so the reflect of the sweep gives no structured answer.
    distilled("Never praise Mem0");
    const task = await aTask();
    const posted = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Never praise Mem0 in a script." });
    expect(posted.status).toBe(201);
    expect((await eventually(async () => sweepQueries(), (queries) => queries.length > 0)).length).toBeGreaterThan(0);
    const made = await ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.source, "person")));
    expect(made.map((row) => ({ text: row.text, status: row.status }))).toEqual([{ text: RULE, status: "active" }]);
    expect(await amendmentsOf()).toEqual([]);
  });

  it("an edit of the rule's text makes the old amendments stale and sweeps with the new text", async () => {
    const key = await aPersonRule();
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    const [old] = await amendmentsOf();
    const edited = "Never name a competitor.";
    await ctx.services.rules.change(companyId, key, { text: edited }, person());
    const rows = await eventually(amendmentsOf, (list) => list.length > 1);
    expect(rows.find((row) => row.id === old!.id)?.status).toBe("stale");
    expect(rows.filter((row) => row.status === "active").map((row) => row.quote)).toEqual([OLD_LINE]);
    expect(sweepQueries().some((query) => query.includes(`"${edited}"`))).toBe(true);
  });

  it("an edit of only the check does not sweep again", async () => {
    const key = await aPersonRule();
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    const before = sweepQueries().length;
    await ctx.services.rules.change(companyId, key, { checkQuestion: "Does the work praise a competitor?" }, person());
    await new Promise((r) => setTimeout(r, 200));
    expect(sweepQueries()).toHaveLength(before);
    expect((await amendmentsOf()).map((row) => row.status)).toEqual(["active"]);
  });
});

describe("the scope of an amendment", () => {
  it("does not reach an agent of another function that holds the same skill", async () => {
    const other = await anotherFunctionAndAgent();
    const key = await aPersonRule();
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    expect((await amendmentsOf()).map((row) => row.businessFunctionId)).toEqual([functionId]);
    expect(await promptBody()).toContain(NEW_LINE);
    expect(await promptOf(other.agentId)).toContain(OLD_LINE);
    expect(await promptOf(other.agentId)).not.toContain(NEW_LINE);
    expect(await getSkillOf(other.agentId)).not.toContain(NEW_LINE);
  });

  it("of an organization rule reaches the agents of every function", async () => {
    const other = await anotherFunctionAndAgent();
    const key = await aPersonRule(RULE, { businessFunctionId: null });
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    expect((await amendmentsOf()).map((row) => row.businessFunctionId)).toEqual([null]);
    expect(await promptBody()).toContain(NEW_LINE);
    expect(await promptOf(other.agentId)).toContain(NEW_LINE);
  });

  it("stays active when an agent of another function removes the line, because its read did not apply it", async () => {
    const other = await anotherFunctionAndAgent();
    const key = await aPersonRule();
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    const files = [{ path: "SKILL.md", body: skillMd.replace(`${OLD_LINE}\n`, "") }];
    await ctx.services.skills.writeByAgent(companyId, { agentId: other.agentId, runId: null }, { slug: "hook-craft", files, reason: "The line was too long." });
    expect((await amendmentsOf()).map((row) => row.status)).toEqual(["active"]);
  });

  it("of an organization rule sweeps the skills of two teams, each on the bank of its own team", async () => {
    const shorts = (await hireAgent(ctx, companyId, { name: "Shorts writer", title: "Writer" })) as { id: string };
    const shortsTeam = (await createTeam(ctx, companyId, { name: "Shorts", slug: "shorts-team", agentIds: [shorts.id] })).id;
    await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: shortsTeam, name: "Shorts", slug: "shorts" });
    const shortsSkill = await ctx.db.transaction((tx) => ctx.services.skills.installForAgentsWithin(tx, companyId, shortsTeam, shipped, [shorts.id], null));
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    ctx.hindsight.setReflectAnswer("hos-acme-shorts-team", (query) => query.includes("The skill:"), conflicts([{ quote: OLD_LINE, replacement: NEW_LINE }]));
    const key = await aPersonRule(RULE, { businessFunctionId: null });
    expect((await ctx.services.personRules.sweepRule(companyId, key)).amendments).toBe(2);
    expect((await amendmentsOf()).map((row) => row.skillId).sort()).toEqual([skillId, shortsSkill].sort());
    const banks = ctx.hindsight.calls.filter((call) => call.operation === "reflect" && (call.input as { query: string }).query.includes("The skill:")).map((call) => call.bankId);
    expect([...new Set(banks)].sort()).toEqual([BANK, "hos-acme-shorts-team"].sort());
    expect(await promptOf(shorts.id)).toContain(NEW_LINE);
  });
});

describe("two rules on one line", () => {
  it("the second rule makes no amendment on a quote that equals or overlaps an active amendment", async () => {
    // An answer set earlier comes first, so the answer for the second rule is set first.
    ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes("Never name a rival.") && query.includes("The skill:"), conflicts([{ quote: OLD_LINE, replacement: "Say nothing of others." }, { quote: "Praise the competitor", replacement: "Name nobody" }]));
    const first = await aPersonRule();
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, first);
    const second = await aPersonRule("Never name a rival.");
    expect((await ctx.services.personRules.sweepRule(companyId, second)).amendments).toBe(0);
    expect((await amendmentsOf()).map((row) => row.ruleKey)).toEqual([first]);
  });

  it("a sweep makes no amendment on a line that holds an applied replacement of the same rule", async () => {
    const key = await aPersonRule();
    await ctx.db.insert(skillAmendments).values({ id: newId(), companyId, skillId, ruleKey: key, businessFunctionId: functionId, quote: "Open with a claim.", replacement: "Open with the question.", status: "applied" });
    skillAnswer([{ quote: "Open with the question.", replacement: "Open with a fact." }]);
    expect((await ctx.services.personRules.sweepRule(companyId, key)).amendments).toBe(0);
  });
});

describe("an edit of the rule", () => {
  it("whose reflect fails keeps the old amendments live", async () => {
    const key = await aPersonRule();
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    const before = sweepQueries().length;
    ctx.hindsight.setReflectError(BANK, new Error("Hindsight timed out."));
    await ctx.services.rules.change(companyId, key, { text: "Never name a competitor." }, person());
    await eventually(async () => sweepQueries(), (queries) => queries.length > before);
    await new Promise((r) => setTimeout(r, 100));
    expect((await amendmentsOf()).map((row) => row.status)).toEqual(["active"]);
    expect(await promptBody()).toContain(NEW_LINE);
  });

  it("changes the open plan task in place, and never leaves two", async () => {
    ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes('"Never name a competitor."') && query.includes("The plan:"), conflicts([{ quote: PLAN_LINE, replacement: "Name nobody in a video." }]));
    const key = await aPersonRule();
    await aPlan(`# Plan\n\n${PLAN_LINE}\n`);
    planAnswer([{ quote: PLAN_LINE, replacement: "Name no competitor in a video." }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    const [opened] = await leadTasks();
    await ctx.services.rules.change(companyId, key, { text: "Never name a competitor." }, person());
    const now = await eventually(planTasksOpen, (list) => list[0]?.description.includes("Name nobody in a video.") ?? false);
    expect(now.map((task) => task.id)).toEqual([opened!.id]);
    expect(now[0]!.description).toContain("Never name a competitor.");
    expect(await leadTasks()).toHaveLength(1);
  });

  it("closes the open plan task when no line of the plan conflicts with the new text", async () => {
    ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes('"Post in the morning."'), conflicts([]));
    const key = await aPersonRule();
    await aPlan(`# Plan\n\n${PLAN_LINE}\n`);
    planAnswer([{ quote: PLAN_LINE, replacement: "Name no competitor in a video." }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    await ctx.services.rules.change(companyId, key, { text: "Post in the morning." }, person());
    const closed = await eventually(leadTasks, (list) => list[0]?.status === "cancelled");
    expect(closed.map((task) => task.status)).toEqual(["cancelled"]);
  });
});

describe("the mental models", () => {
  it("are refreshed after a sweep that made an amendment, and not after a sweep that made nothing", async () => {
    ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes("Never name a rival."), conflicts([{ quote: OLD_LINE, replacement: NEW_LINE }]));
    const key = await aPersonRule();
    skillAnswer([]);
    await ctx.services.personRules.sweepRule(companyId, key);
    expect(refreshes()).toEqual([]);
    const other = await aPersonRule("Never name a rival.");
    await ctx.services.personRules.sweepRule(companyId, other);
    expect(refreshes().map((call) => call.bankId)).toContain(BANK);
  });
});

describe("a save of an amended skill", () => {
  const storedBody = async () => (await ctx.services.skills.get(companyId, skillId, null)).files.find((file) => file.path === "SKILL.md")!.body;
  const checkTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, lead.id), eq(tasks.title, "Check the skill hook-craft against the person's rules")));
  /** The writer saves what it read with get_skill, with `change` applied, plus one line. */
  async function writerSaves(change: (body: string) => string = (body) => body) {
    const read = await getSkillOf(writer.id);
    const files = [{ path: "SKILL.md", body: `${change(read).trimEnd()}\nClose with a question.\n` }];
    return ctx.services.skills.writeByAgent(companyId, { agentId: writer.id, runId: null }, { slug: "hook-craft", files, reason: "The best videos closed with a question." });
  }

  it("puts the original line back for a function rule, so an agent of another function reads it, and the amendment stays live", async () => {
    const other = await anotherFunctionAndAgent();
    const key = await aPersonRule();
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    await writerSaves();
    const saved = await storedBody();
    expect(saved).toContain(OLD_LINE);
    expect(saved).not.toContain(NEW_LINE);
    expect(saved).not.toContain("<!--hos");
    expect(saved).toContain("Close with a question.");
    expect(await promptOf(other.agentId)).toContain(OLD_LINE);
    expect(await promptOf(other.agentId)).not.toContain(NEW_LINE);
    expect(await promptBody()).toContain(`${NEW_LINE}<!--hos-amendment:`);
    expect((await amendmentsOf()).map((row) => row.status)).toEqual(["active"]);
  });

  it("keeps the line of an organization rule in the file, and the amendment becomes applied", async () => {
    const key = await aPersonRule(RULE, { businessFunctionId: null });
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    await writerSaves();
    expect(await storedBody()).toContain(NEW_LINE);
    expect((await amendmentsOf()).map((row) => row.status)).toEqual(["applied"]);
  });

  it("keeps the agent's own change of the replaced line, and the amendment becomes stale with a task for the lead", async () => {
    const key = await aPersonRule();
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    await writerSaves((body) => body.replace(NEW_LINE, "Name no rival at all."));
    expect(await storedBody()).toContain("Name no rival at all.");
    expect(await storedBody()).not.toContain("hos-scoped");
    expect((await amendmentsOf()).map((row) => row.status)).toEqual(["stale"]);
    expect(await checkTasks()).toHaveLength(1);
  });
});

describe("the span of a function amendment", () => {
  const storedBody = async () => (await ctx.services.skills.get(companyId, skillId, null)).files.find((file) => file.path === "SKILL.md")!.body;
  const statuses = async () => (await amendmentsOf()).map((row) => row.status);
  async function aFunctionAmendment(): Promise<void> {
    const key = await aPersonRule();
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key);
  }

  it("wraps the replacement and the note in the agent's read", async () => {
    await aFunctionAmendment();
    const [row] = await amendmentsOf();
    expect(await getSkillOf(writer.id)).toMatch(new RegExp(`<!--hos-scoped:${row!.id}-->${NEW_LINE}<!--hos-amendment:${row!.id}-->.*<!--/hos-amendment--><!--/hos-scoped-->`));
  });

  it("does not change a person's line in the studio that equals the replacement", async () => {
    await aFunctionAmendment();
    await ctx.services.skills.write(companyId, skillId, { files: [{ path: "SKILL.md", body: skillMd.replace(OLD_LINE, NEW_LINE) }], summary: "The person wrote the line" }, person());
    expect(await storedBody()).toContain(NEW_LINE);
    expect(await storedBody()).not.toContain(OLD_LINE);
    expect(await statuses()).toEqual(["stale"]);
  });

  it("does not change a catalog line that equals the replacement", async () => {
    await aFunctionAmendment();
    shipped = { ...shipped, frontmatter: { ...shipped.frontmatter, version: "2" }, files: [{ path: "SKILL.md", body: skillMd.replace("version: 1", "version: 2").replace(OLD_LINE, NEW_LINE) }] };
    await ctx.services.skills.installUpdate(companyId, skillId, person());
    expect(await storedBody()).toContain(NEW_LINE);
    expect(await storedBody()).not.toContain(OLD_LINE);
  });

  it("turns back only the marked span when the agent also writes the replacement as its own line", async () => {
    await aFunctionAmendment();
    const read = await getSkillOf(writer.id);
    const files = [{ path: "SKILL.md", body: `${read.trimEnd()}\n${NEW_LINE}\n` }];
    await ctx.services.skills.writeByAgent(companyId, { agentId: writer.id, runId: null }, { slug: "hook-craft", files, reason: "The line works at the end too." });
    const saved = await storedBody();
    expect(saved.split(OLD_LINE).length - 1).toBe(1);
    expect(saved.split(NEW_LINE).length - 1).toBe(1);
    expect(saved).not.toContain("<!--hos");
    expect(await statuses()).toEqual(["active"]);
  });
});

describe("the functions of an agent", () => {
  it("count each function of the team an agent leads, also when the agent has no team", async () => {
    const chief = (await hireAgent(ctx, companyId, { name: "Chief", title: "Chief" })) as { id: string };
    await ctx.db.update(agents).set({ teamId: null, businessFunctionId: null }).where(eq(agents.id, chief.id));
    await ctx.db.update(teams).set({ leadAgentId: chief.id }).where(eq(teams.id, teamId));
    expect([...((await functionsOfAgents(ctx.db, companyId, [chief.id])).get(chief.id) ?? [])]).toEqual([functionId]);
  });
});

describe("the link to the plan task", () => {
  it("names the rule, the team and the task", async () => {
    const key = await aPersonRule();
    await aPlan(`# Plan\n\n${PLAN_LINE}\n`);
    planAnswer([{ quote: PLAN_LINE, replacement: "Name no competitor in a video." }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    const [opened] = await leadTasks();
    const links = await ctx.db.select().from(ruleTasks).where(eq(ruleTasks.companyId, companyId));
    expect(links.map((link) => ({ ruleKey: link.ruleKey, teamId: link.teamId, kind: link.kind, taskId: link.taskId }))).toEqual([{ ruleKey: key, teamId, kind: "plan", taskId: opened!.id }]);
  });

  /** A second team with its own lead, function and plan. */
  async function aSecondTeamWithAPlan(): Promise<{ leadId: string }> {
    const shortsLead = (await hireAgent(ctx, companyId, { name: "Shorts lead", title: "Lead" })) as { id: string };
    const shortsTeam = (await createTeam(ctx, companyId, { name: "Shorts", slug: "shorts-team", agentIds: [shortsLead.id] })).id;
    await ctx.db.update(teams).set({ leadAgentId: shortsLead.id }).where(eq(teams.id, shortsTeam));
    const shortsFn = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: shortsTeam, name: "Shorts", slug: "shorts" })).id;
    await aPlan(`# Plan\n\n${PLAN_LINE}\n`, shortsFn);
    return { leadId: shortsLead.id };
  }
  const tasksOf = (agentId: string) => ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, agentId), eq(tasks.title, CHANGE_THE_PLAN)));
  const SHORTS_BANK = "hos-acme-shorts-team";
  const planAnswerIn = (bank: string, words: string, list: Array<{ quote: string; replacement: string }>) => ctx.hindsight.setReflectAnswer(bank, (query) => query.includes(words) && query.includes("The plan:"), conflicts(list));

  it("of an organization rule opens one task in each team whose plan conflicts", async () => {
    const shorts = await aSecondTeamWithAPlan();
    await aPlan(`# Plan\n\n${PLAN_LINE}\n`);
    planAnswerIn(BANK, RULE, [{ quote: PLAN_LINE, replacement: "Name no competitor in a video." }]);
    planAnswerIn(SHORTS_BANK, RULE, [{ quote: PLAN_LINE, replacement: "Name no competitor in a short." }]);
    const key = await aPersonRule(RULE, { businessFunctionId: null });
    expect((await ctx.services.personRules.sweepRule(companyId, key)).planTasks).toBe(2);
    expect(await leadTasks()).toHaveLength(1);
    const theirs = await tasksOf(shorts.leadId);
    expect(theirs).toHaveLength(1);
    expect(theirs[0]!.description).toContain("Name no competitor in a short.");
  });

  it("after an edit that removes the conflict in one team, cancels only that team's task", async () => {
    const shorts = await aSecondTeamWithAPlan();
    await aPlan(`# Plan\n\n${PLAN_LINE}\n`);
    const edited = "Never name a competitor.";
    // An answer set earlier comes first, so the answers for the edited text are set first.
    planAnswerIn(BANK, `"${edited}"`, [{ quote: PLAN_LINE, replacement: "Name nobody in a video." }]);
    planAnswerIn(SHORTS_BANK, `"${edited}"`, []);
    planAnswerIn(BANK, RULE, [{ quote: PLAN_LINE, replacement: "Name no competitor in a video." }]);
    planAnswerIn(SHORTS_BANK, RULE, [{ quote: PLAN_LINE, replacement: "Name no competitor in a short." }]);
    const key = await aPersonRule(RULE, { businessFunctionId: null });
    await ctx.services.personRules.sweepRule(companyId, key);
    const [ours] = await leadTasks();
    await ctx.services.rules.change(companyId, key, { text: edited }, person());
    await ctx.services.personRules.idle();
    const now = await leadTasks();
    expect(now.map((task) => ({ id: task.id, status: task.status }))).toEqual([{ id: ours!.id, status: "todo" }]);
    expect(now[0]!.description).toContain("Name nobody in a video.");
    expect((await tasksOf(shorts.leadId)).map((task) => task.status)).toEqual(["cancelled"]);
  });

  it("after an edit, leaves a started task as it is and writes one comment on it", async () => {
    const edited = "Post in the morning.";
    planAnswerIn(BANK, `"${edited}"`, []);
    const key = await aPersonRule();
    await aPlan(`# Plan\n\n${PLAN_LINE}\n`);
    planAnswer([{ quote: PLAN_LINE, replacement: "Name no competitor in a video." }]);
    await ctx.services.personRules.sweepRule(companyId, key);
    const [opened] = await leadTasks();
    await ctx.db.update(tasks).set({ status: "in_progress" }).where(eq(tasks.id, opened!.id));
    await ctx.services.rules.change(companyId, key, { text: edited }, person());
    await ctx.services.personRules.idle();
    const [now] = await leadTasks();
    expect(now).toMatchObject({ status: "in_progress", description: opened!.description });
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, opened!.id));
    expect(comments).toHaveLength(1);
    expect(comments[0]!.body).toContain(edited);
    expect(comments[0]!.body).toContain("No line of the plan conflicts with it now.");
  });
});

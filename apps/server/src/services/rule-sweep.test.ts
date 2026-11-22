import { and, eq } from "drizzle-orm";
import type { ReflectResult } from "@hindsight-os/hindsight-client";
import { agents, businessFunctions, documentRevisions, documents, newId, pipelines, rules, skillAmendments, tasks, teams } from "@hindsight-os/db";
import { TaskCreate, type RuleQuote } from "@hindsight-os/shared";
import type { CatalogSkill } from "@hindsight-os/skills-catalog";
import { createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { CHANGE_THE_PLAN, keepOnce, sweepQuery } from "./rule-sweep";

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
const shipped: CatalogSkill = {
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

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "rulesweep", runtime: "manual", skillSolutionCatalog: () => [shipped] });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  lead = (await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" })) as typeof lead;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } })) as typeof writer;
  await ctx.db.update(agents).set({ solutionRoleKey: "writer" }).where(eq(agents.id, writer.id));
  const teamId = (await createTeam(ctx, companyId, { name: "Videos", slug: "videos-team", agentIds: [lead.id, writer.id] })).id;
  await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
  functionId = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Videos", slug: "videos", deliverableTypes: [{ key: "script", label: "Script", isDeliverable: true }] })).id;
  skillId = await ctx.db.transaction((tx) => ctx.services.skills.installForAgentsWithin(tx, companyId, teamId, shipped, [writer.id], null));
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const quote = (text: string): RuleQuote => ({ sourceId: "comment:1", taskId: null, quote: text, at: "2026-11-20T10:00:00.000Z" });
async function aPersonRule(text = RULE, over: { roleKey?: string | null } = {}): Promise<string> {
  const made = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: functionId, text, reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: over.roleKey ?? null, checkQuestion: null, quotes: [quote(text)], supersedesRuleKey: null }, person());
  return made.id;
}
const conflicts = (list: Array<{ quote: string; replacement: string }>): ReflectResult => ({ text: "", structured: { conflicts: list }, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } });
/** The sweep's answer for the skill, or for the plan. */
const skillAnswer = (list: Array<{ quote: string; replacement: string }>) => ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes("The skill:"), conflicts(list));
const planAnswer = (list: Array<{ quote: string; replacement: string }>) => ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes("The plan:"), conflicts(list));
const amendmentsOf = () => ctx.db.select().from(skillAmendments).where(eq(skillAmendments.companyId, companyId));
const leadTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeKind, "agent"), eq(tasks.assigneeId, lead.id), eq(tasks.title, CHANGE_THE_PLAN)));
const sweepQueries = () => ctx.hindsight.calls.filter((call) => call.operation === "reflect").map((call) => (call.input as { query: string }).query).filter((query) => query.includes("The skill:") || query.includes("The plan:"));
const promptBody = async () => (await ctx.services.skills.forAgent(companyId, writer.id)).find((skill) => skill.slug === "hook-craft")?.body ?? "";

/** The plan of the function, as one revision of its plan document. */
async function aPlan(body: string): Promise<void> {
  // A function made by hand has no pipeline. An install gives one, and the plan document belongs to it.
  const [had] = await ctx.db.select({ pipelineId: businessFunctions.pipelineId }).from(businessFunctions).where(eq(businessFunctions.id, functionId));
  if (!had?.pipelineId) {
    const pipelineId = newId();
    await ctx.db.insert(pipelines).values({ id: pipelineId, companyId, key: "videos", name: "Videos", businessFunctionId: functionId });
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
    const result = await ctx.services.personRules.sweepRule(companyId, key, null);
    expect(result.amendments).toBe(1);
    expect((await amendmentsOf()).map((row) => ({ skillId: row.skillId, ruleKey: row.ruleKey, quote: row.quote, replacement: row.replacement, status: row.status }))).toEqual([{ skillId, ruleKey: key, quote: OLD_LINE, replacement: NEW_LINE, status: "active" }]);
    expect(await promptBody()).toContain(NEW_LINE);
    expect(await promptBody()).not.toContain(OLD_LINE);
  });

  it("makes nothing for a quote that is not in the body, or that occurs twice", async () => {
    const key = await aPersonRule();
    skillAnswer([{ quote: "Praise every competitor.", replacement: NEW_LINE }, { quote: TWICE, replacement: "Check the facts once." }]);
    expect((await ctx.services.personRules.sweepRule(companyId, key, null)).amendments).toBe(0);
    expect(await amendmentsOf()).toEqual([]);
  });

  it("refuses a quote or a replacement that holds a marker, and makes nothing for it", async () => {
    const key = await aPersonRule();
    skillAnswer([{ quote: MARKED, replacement: "Keep the hook short." }, { quote: OLD_LINE, replacement: `${NEW_LINE}<!--hos-amendment:x-->` }]);
    expect((await ctx.services.personRules.sweepRule(companyId, key, null)).amendments).toBe(0);
    expect(await amendmentsOf()).toEqual([]);
  });

  it("run a second time makes no second amendment and no second task", async () => {
    const key = await aPersonRule();
    await aPlan(`# Plan\n\n${PLAN_LINE}\n`);
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    planAnswer([{ quote: PLAN_LINE, replacement: "Name no competitor in a video." }]);
    await ctx.services.personRules.sweepRule(companyId, key, null);
    const again = await ctx.services.personRules.sweepRule(companyId, key, null);
    expect(again).toMatchObject({ amendments: 0, planTasks: 0 });
    expect(await amendmentsOf()).toHaveLength(1);
    expect(await leadTasks()).toHaveLength(1);
  });

  it("does not read a skill that no agent in the rule's role holds", async () => {
    const key = await aPersonRule(RULE, { roleKey: "editor" });
    skillAnswer([{ quote: OLD_LINE, replacement: NEW_LINE }]);
    await ctx.services.personRules.sweepRule(companyId, key, null);
    expect(sweepQueries().filter((query) => query.includes("The skill:"))).toEqual([]);
    expect(await amendmentsOf()).toEqual([]);
  });

  it("whose reflect fails leaves the rule in place and makes nothing", async () => {
    const key = await aPersonRule();
    ctx.hindsight.setReflectError(BANK, new Error("Hindsight timed out."));
    const result = await ctx.services.personRules.sweepRule(companyId, key, null);
    expect(result).toMatchObject({ amendments: 0, failed: 1 });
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
    expect((await ctx.services.personRules.sweepRule(companyId, key, null)).planTasks).toBe(1);
    const opened = await leadTasks();
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ businessFunctionId: functionId, status: "todo" });
    expect(opened[0]!.description).toContain(RULE);
    expect(opened[0]!.description).toContain(PLAN_LINE);
    expect(opened[0]!.description).toContain("Name no competitor in a video.");
    expect(opened[0]!.description).not.toContain("Post on weekdays.");
  });

  it("opens no task when no line of the plan conflicts", async () => {
    const key = await aPersonRule();
    await aPlan(`# Plan\n\n${PLAN_LINE}\n`);
    planAnswer([]);
    await ctx.services.personRules.sweepRule(companyId, key, null);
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
    await ctx.services.personRules.sweepRule(companyId, key, null);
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
    await ctx.services.personRules.sweepRule(companyId, key, null);
    const before = sweepQueries().length;
    await ctx.services.rules.change(companyId, key, { checkQuestion: "Does the work praise a competitor?" }, person());
    await new Promise((r) => setTimeout(r, 200));
    expect(sweepQueries()).toHaveLength(before);
    expect((await amendmentsOf()).map((row) => row.status)).toEqual(["active"]);
  });
});

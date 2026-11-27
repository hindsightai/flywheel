import { and, eq, ne, sql } from "drizzle-orm";
import type { ReflectResult, RetainItem } from "@hindsight-os/hindsight-client";
import { agents, newId, ruleHits, rules, skillAmendments, skills, tasks, teams } from "@hindsight-os/db";
import { TaskCreate, type Task } from "@hindsight-os/shared";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { findCompanyById } from "../../src/repos/companies";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { createAmendmentWithin } from "../../src/services/skill-amendments";
import { createTeamBanks } from "../../src/services/team-banks";

// A test waits up to 5 s for work that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/** Plan Part C, Task C2: a note of the person becomes a rule, and a repeat is counted. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let writer: { id: string; apiKey: { token: string } };
let typeId: string;

const BANK = "hos-acme-videos-team";
const ELEVEN_MINUTES = 11 * 60_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A sweep at this many milliseconds from now. */
const sweepIn = (ms: number) => ctx.services.personRules.sweep(new Date(Date.now() + ms));

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "personrules" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } })) as typeof writer;
  await ctx.db.update(agents).set({ solutionRoleKey: "writer" }).where(eq(agents.id, writer.id));
  const team = await createTeam(ctx, companyId, { name: "Videos", slug: "videos-team", agentIds: [writer.id] });
  const made = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Videos", slug: "videos", deliverableTypes: [{ key: "script", label: "Script", isDeliverable: true }] });
  functionId = made.id;
  typeId = made.deliverableTypes[0]!.id;
  await stagesForType(ctx, companyId, made.deliverableTypes[0]!.id, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "published", name: "Published" }]);
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
/** A task of the function. The service writes it with no `fromPerson`, so the task itself is no note. */
const aTask = () => ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Hook video", assignee: { kind: "agent", id: writer.id }, status: "in_progress", businessFunctionId: functionId }), { kind: "user", id: ctx.operator.id });
async function comment(taskId: string, body: string): Promise<string> {
  const posted = await ctx.request("POST", `${base()}/tasks/${taskId}/comments`, { body });
  expect(posted.status).toBe(201);
  return `comment:${((await posted.json()) as { id: string }).id}`;
}

/** The answer of the distiller. The fields a test leaves out say: a new rule for every stage and every role. */
const answer = (over: Record<string, unknown> = {}): ReflectResult => ({
  text: "",
  structured: { isRule: true, rule: "Never praise a competitor.", repeats: [], replaces: [], stage: null, role: null, check: null, ...over },
  basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] },
});
const answerFor = (words: string, over: Record<string, unknown> = {}) => ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes(words), answer(over));

const hitsOf = (sourceId: string) => ctx.db.select().from(ruleHits).where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.sourceId, sourceId)));
/** The outcome hits of a note. The distillation runs after the commit, so this waits for at least one, bounded. */
async function outcomesOf(sourceId: string) {
  const deadline = Date.now() + 5000;
  for (;;) {
    const hits = (await hitsOf(sourceId)).filter((hit) => hit.kind !== "claimed");
    if (hits.length > 0 || Date.now() > deadline) return hits;
    await new Promise((r) => setTimeout(r, 10));
  }
}
const currentRules = () => ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), ne(rules.source, "guardrail")));
async function retainedAs(documentId: string): Promise<RetainItem | undefined> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const item = ctx.hindsight.retained(BANK).find((i) => i.documentId === documentId);
    if (item || Date.now() > deadline) return item;
    await new Promise((r) => setTimeout(r, 10));
  }
}
const reflectCalls = () => ctx.hindsight.calls.filter((call) => call.operation === "reflect");
/** The person rules, so a guardrail or an entry rule of the install does not count. */
const personRules = async () => (await currentRules()).filter((row) => row.source === "person");

describe("a person's note", () => {
  it("that gives a rule creates one active person rule and one new hit", async () => {
    answerFor("Never praise Mem0", { stage: "draft", role: "writer", check: "Does the work praise a competitor?" });
    const task = await aTask();
    const sourceId = await comment(task.id, "Never praise Mem0 in a script.");
    const hits = await outcomesOf(sourceId);
    const made = await personRules();
    expect(made).toHaveLength(1);
    const rule = made[0]!;
    expect(rule).toMatchObject({ text: "Never praise a competitor.", source: "person", status: "active", act: null, businessFunctionId: functionId, stageKey: "draft", roleKey: "writer", checkQuestion: "Does the work praise a competitor?", timesSaid: 1, createdByKind: "user", createdById: ctx.operator.id });
    expect(rule.quotes).toEqual([expect.objectContaining({ sourceId, taskId: task.id, quote: "Never praise Mem0 in a script." })]);
    expect(hits.map((hit) => ({ kind: hit.kind, ruleKey: hit.ruleKey }))).toEqual([{ kind: "new", ruleKey: rule.id }]);
    const retained = await retainedAs(`rule:${rule.id}:v1`);
    expect(retained?.metadata).toEqual({ authority: "person", speaker: "Boss" });
    expect(retained?.content).toContain("Never praise a competitor.");
    // The query holds the stages, the roles and the note.
    const query = (reflectCalls()[0]!.input as { query: string }).query;
    expect(query).toContain("The stages of this team: draft, published. The roles: writer.");
  });

  it("that says a rule again counts it on a new current row under the same key, with both quotes", async () => {
    answerFor("Never praise Mem0");
    const task = await aTask();
    await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    const key = (await personRules())[0]!.id;
    answerFor("Again: do not praise", { repeats: [key] });
    const sourceId = await comment(task.id, "Again: do not praise Zep.");
    const hits = await outcomesOf(sourceId);
    expect(hits.map((hit) => ({ kind: hit.kind, ruleKey: hit.ruleKey }))).toEqual([{ kind: "repeat", ruleKey: key }]);
    const rows = await personRules();
    expect(rows).toHaveLength(2);
    const current = rows.find((row) => row.retiredAt === null)!;
    expect(current.replacesRuleId).toBe(key);
    expect(current.timesSaid).toBe(2);
    expect(current.quotes.map((quote) => quote.quote)).toEqual(["Never praise Mem0 in a script.", "Again: do not praise Zep."]);
    expect((await ctx.services.rules.historyWithin(ctx.db, companyId, current.id))[0]!.id).toBe(key);
    expect(await retainedAs(`rule:${key}:v2`)).toBeDefined();
  });

  it("that changes a rule drops the old chain and starts a new chain that names the old key", async () => {
    answerFor("Never praise Mem0");
    const task = await aTask();
    await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    const key = (await personRules())[0]!.id;
    answerFor("You may praise", { rule: "Praise a competitor only for a fact the viewer can check.", replaces: [key] });
    const sourceId = await comment(task.id, "You may praise a competitor when the fact is true.");
    const hits = await outcomesOf(sourceId);
    const rows = await personRules();
    const old = rows.filter((row) => row.id === key || row.replacesRuleId === key);
    expect(old.find((row) => row.retiredAt === null)?.status).toBe("dropped");
    const fresh = rows.find((row) => row.supersedesRuleKey === key)!;
    expect(fresh).toMatchObject({ text: "Praise a competitor only for a fact the viewer can check.", status: "active", replacesRuleId: null, retiredAt: null });
    expect(hits.map((hit) => ({ kind: hit.kind, ruleKey: hit.ruleKey }))).toEqual([{ kind: "replaces", ruleKey: key }]);
  });

  it("that changes a rule removes each change that the old rule made to a skill", async () => {
    answerFor("Never praise Mem0");
    const task = await aTask();
    await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    const key = (await personRules())[0]!.id;
    const [skill] = await ctx.db.select({ id: skills.id }).from(skills).where(eq(skills.companyId, companyId)).limit(1);
    const amendmentId = await createAmendmentWithin(ctx.db, { companyId, skillId: skill!.id, ruleKey: key, quote: "A line of the skill.", replacement: "The line as the rule wants it." });
    answerFor("You may praise", { rule: "Praise a competitor only for a fact the viewer can check.", replaces: [key] });
    await outcomesOf(await comment(task.id, "You may praise a competitor when the fact is true."));
    expect((await ctx.db.select({ status: skillAmendments.status }).from(skillAmendments).where(eq(skillAmendments.id, amendmentId)))[0]?.status).toBe("removed");
  });

  it("that another call holds does nothing on a second fromNote", async () => {
    answerFor("Never praise Mem0");
    const task = await aTask();
    const sourceId = `brief:${task.id}`;
    await ctx.db.insert(ruleHits).values({ id: newId(), companyId, businessFunctionId: functionId, ruleKey: null, sourceId, kind: "claimed" });
    const before = reflectCalls().length;
    await ctx.services.personRules.fromNote({ companyId, sourceId });
    expect(reflectCalls().length).toBe(before);
    expect((await hitsOf(sourceId)).map((hit) => hit.kind)).toEqual(["claimed"]);
  });

  it("makes a rule whose edit keeps its scope, its check, its count and its quotes", async () => {
    answerFor("Never praise Mem0", { stage: "draft", role: "writer", check: "Does the work praise a competitor?" });
    const task = await aTask();
    await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    const key = (await personRules())[0]!.id;
    const edited = await ctx.services.rules.change(companyId, key, { text: "Never praise a competitor by name." }, { kind: "user", id: ctx.operator.id });
    expect(edited).toMatchObject({ text: "Never praise a competitor by name.", stageKey: "draft", roleKey: "writer", checkQuestion: "Does the work praise a competitor?", timesSaid: 1 });
    expect(edited.quotes.map((quote) => quote.quote)).toEqual(["Never praise Mem0 in a script."]);
  });

  it("that gives no rule writes one none hit and no rule", async () => {
    answerFor("Fix the typo", { isRule: false });
    const task = await aTask();
    const sourceId = await comment(task.id, "Fix the typo in line 2.");
    const hits = await outcomesOf(sourceId);
    expect(hits.map((hit) => ({ kind: hit.kind, ruleKey: hit.ruleKey }))).toEqual([{ kind: "none", ruleKey: null }]);
    expect(await personRules()).toEqual([]);
  });

  it("that quotes no general words writes one none hit and no rule, even when the answer says isRule", async () => {
    answerFor("Fix the typo", { generalWords: "", repeats: [] });
    const task = await aTask();
    const sourceId = await comment(task.id, "Fix the typo in line 2.");
    const hits = await outcomesOf(sourceId);
    expect(hits.map((hit) => ({ kind: hit.kind, ruleKey: hit.ruleKey }))).toEqual([{ kind: "none", ruleKey: null }]);
    expect(await personRules()).toEqual([]);
  });

  it("drops an unknown id in repeats and an unknown stage key", async () => {
    answerFor("Never praise Mem0", { repeats: [newId()], stage: "final-cut", role: "editor" });
    const task = await aTask();
    const hits = await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    const made = await personRules();
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ stageKey: null, roleKey: null, timesSaid: 1 });
    expect(hits.map((hit) => hit.kind)).toEqual(["new"]);
  });

  it("whose reflect fails writes no rule, and the sweep distils it on its next pass", async () => {
    ctx.hindsight.setReflectError(BANK, new Error("Hindsight is down"));
    const task = await aTask();
    const sourceId = await comment(task.id, "Never praise Mem0 in a script.");
    // The call after the commit reads the error and writes one try. Wait until it has.
    const deadline = Date.now() + 5000;
    while (!(await hitsOf(sourceId)).some((hit) => hit.kind === "tried") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    // The claim stays, so the sweep tries again only when it is stale and an hour has passed. The error is one try.
    expect((await hitsOf(sourceId)).map((hit) => hit.kind).sort()).toEqual(["claimed", "tried"]);
    expect(await personRules()).toEqual([]);
    answerFor("Never praise Mem0");
    await sweepIn(HOUR + MINUTE);
    expect((await hitsOf(sourceId)).map((hit) => hit.kind).sort()).toEqual(["claimed", "new", "tried"]);
    expect(await personRules()).toHaveLength(1);
  });

  it("with a claim older than 10 minutes and no outcome is claimed again by the sweep", async () => {
    answerFor("Hook video");
    const task = await aTask();
    await ctx.db.update(tasks).set({ fromPerson: true }).where(eq(tasks.id, task.id));
    const sourceId = `brief:${task.id}`;
    const claimId = newId();
    await ctx.db.insert(ruleHits).values({ id: claimId, companyId, businessFunctionId: functionId, ruleKey: null, sourceId, kind: "claimed" });
    await ctx.services.personRules.sweep(new Date(Date.now() + ELEVEN_MINUTES));
    const hits = await hitsOf(sourceId);
    expect(hits.map((hit) => hit.kind).sort()).toEqual(["claimed", "new"]);
    expect(hits.some((hit) => hit.id === claimId)).toBe(false);
  });

  it("in a verdict is distilled with the work product and its version", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every script for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
    answerFor("Name the price");
    const { task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Mem0 video" });
    await ctx.db.update(tasks).set({ createdByKind: "agent", createdById: writer.id }).where(eq(tasks.id, task!.id));
    const asWriter = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task!.id)).id);
    const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${task!.id}`, { status: "done" }, asWriter)).json()).error.details.requestId);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the price in each script." })).status).toBe(200);
    const hits = await outcomesOf(`verdict:${task!.id}:r1`);
    expect(hits.map((hit) => hit.kind)).toEqual(["new"]);
    const query = (reflectCalls().find((call) => (call.input as { query: string }).query.includes("Name the price"))!.input as { query: string }).query;
    expect(query).toContain("The note, by Boss, on the card");
  });

  it("in a stage task that the server opens for the person is never distilled", async () => {
    answerFor("Mem0 video");
    const { task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Mem0 video" });
    expect(task).toBeTruthy();
    const before = reflectCalls().length;
    await ctx.services.personRules.fromNote({ companyId, sourceId: `brief:${task!.id}` });
    await ctx.services.personRules.sweep(new Date(Date.now() + ELEVEN_MINUTES));
    expect(reflectCalls().length).toBe(before);
    expect(await hitsOf(`brief:${task!.id}`)).toEqual([]);
  });

  it("whose reflect fails is tried again after 1 hour, then after 6 hours, and then gets one failed hit", async () => {
    const down = () => ctx.hindsight.setReflectError(BANK, new Error("Hindsight is down"));
    down();
    const task = await aTask();
    const sourceId = await comment(task.id, "Never praise Mem0 in a script.");
    const kinds = async (kind: string) => (await hitsOf(sourceId)).filter((hit) => hit.kind === kind).length;
    const deadline = Date.now() + 5000;
    while ((await kinds("tried")) < 1 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    // A 30-minute outage: the sweeps before the hour is over do not use a try.
    down();
    for (const ms of [ELEVEN_MINUTES, 30 * MINUTE, 59 * MINUTE]) await sweepIn(ms);
    expect(await kinds("tried")).toBe(1);
    await sweepIn(HOUR + MINUTE);
    expect(await kinds("tried")).toBe(2);
    // Try 3 waits 6 hours after try 2.
    down();
    await sweepIn(5 * HOUR + 59 * MINUTE);
    expect(await kinds("tried")).toBe(2);
    expect(await kinds("failed")).toBe(0);
    await sweepIn(6 * HOUR + MINUTE);
    expect(await kinds("tried")).toBe(3);
    expect(await kinds("failed")).toBe(1);
    // The failed hit is an outcome. A later sweep in the 24-hour window makes no reflect call.
    answerFor("Never praise Mem0");
    const before = reflectCalls().length;
    await sweepIn(23 * HOUR);
    expect(reflectCalls().length).toBe(before);
    expect(await personRules()).toEqual([]);
  });

  it("whose apply fails writes one try, the same as a reflect error", async () => {
    answerFor("Never praise Mem0");
    const create = vi.spyOn(ctx.services.rules, "createWithin").mockRejectedValueOnce(new Error("the write failed"));
    try {
      const task = await aTask();
      const sourceId = await comment(task.id, "Never praise Mem0 in a script.");
      const deadline = Date.now() + 5000;
      while (!(await hitsOf(sourceId)).some((hit) => hit.kind === "tried") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
      expect((await hitsOf(sourceId)).map((hit) => hit.kind).sort()).toEqual(["claimed", "tried"]);
      expect(await personRules()).toEqual([]);
    } finally {
      create.mockRestore();
    }
  });

  it("writes nothing when another call wrote the outcome during the reflect", async () => {
    answerFor("Never praise Mem0");
    const task = await aTask();
    const sourceId = await comment(task.id, "Never praise Mem0 in a script.");
    await outcomesOf(sourceId);
    await ctx.db.delete(ruleHits).where(eq(ruleHits.sourceId, sourceId));
    await ctx.db.delete(rules).where(eq(rules.companyId, companyId));
    const note = await ctx.services.personRules.readNote({ companyId, sourceId });
    await ctx.db.insert(ruleHits).values({ id: newId(), companyId, businessFunctionId: functionId, ruleKey: null, sourceId, kind: "none" });
    expect(await ctx.services.personRules.apply(note!, { isRule: true, rule: "Never praise a competitor.", repeats: [], replaces: [], stage: null, role: null, check: null })).toEqual([]);
    expect(await personRules()).toEqual([]);
  });

  it("that replaces 2 rules writes one replaces hit for each old rule", async () => {
    const task = await aTask();
    answerFor("Never praise Mem0", { rule: "Do not praise competitor A." });
    await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    answerFor("Never praise Zep", { rule: "Do not praise competitor B." });
    await outcomesOf(await comment(task.id, "Never praise Zep in a script."));
    const [first, second] = (await personRules()).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    answerFor("Praise any competitor", { rule: "Praise a competitor only for a true fact.", replaces: [first!.id, second!.id] });
    const sourceId = await comment(task.id, "Praise any competitor for a true fact.");
    const hits = await outcomesOf(sourceId);
    expect(hits.map((hit) => ({ kind: hit.kind, ruleKey: hit.ruleKey })).sort((a, b) => String(a.ruleKey).localeCompare(String(b.ruleKey)))).toEqual(
      [first!.id, second!.id].sort().map((key) => ({ kind: "replaces", ruleKey: key })),
    );
    expect((await personRules()).find((row) => row.text === "Praise a competitor only for a true fact.")?.supersedesRuleKey).toBe(first!.id);
  });

  it("that the sweep skips is not counted as distilled", async () => {
    // An agent on no function holds the task, so the note has no function and `readNote` skips it.
    const loner = (await hireAgent(ctx, companyId, { name: "Loner", title: "Loner", harness: { kind: "fake", config: {} } })) as { id: string };
    const task = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Loose task", assignee: { kind: "agent", id: loner.id } }), { kind: "user", id: ctx.operator.id });
    await comment(task.id, "Never praise Mem0 in a script.");
    expect(await ctx.services.personRules.sweep(new Date(Date.now() + ELEVEN_MINUTES))).toBe(0);
  });

  it("in a task the person creates is distilled", async () => {
    answerFor("Every video opens with a number");
    const res = await ctx.request("POST", `${base()}/tasks`, { title: "Every video opens with a number", description: "Do this on each video from now on.", businessFunctionId: functionId });
    expect(res.status).toBe(201);
    const task = (await res.json()) as Task;
    const hits = await outcomesOf(`brief:${task.id}`);
    expect(hits.map((hit) => hit.kind)).toEqual(["new"]);
    expect((await personRules())[0]!.quotes[0]).toMatchObject({ sourceId: `brief:${task.id}`, taskId: task.id });
  });
});

/** Plan Part C, Task C3: each person rule is a Hindsight directive in the team's bank. */
describe("the directive of a person rule", () => {
  const directivesOf = () => ctx.hindsight.banks.get(BANK)?.directives ?? new Map();
  /** The directive with this name. Its sync runs after the commit, so this waits until `ok` holds, bounded. */
  async function directiveWhen(name: string, ok: (d: { priority: number } | undefined) => boolean) {
    const deadline = Date.now() + 5000;
    for (;;) {
      const found = directivesOf().get(name);
      if (ok(found) || Date.now() > deadline) return found;
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  it("of a new rule holds the text, the check, the stage and the function tag", async () => {
    answerFor("Never praise Mem0", { stage: "draft", check: "Does the work praise a competitor?" });
    const task = await aTask();
    await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    const key = (await personRules())[0]!.id;
    const directive = await directiveWhen(`rule:${key}`, (d) => d !== undefined);
    expect(directive).toMatchObject({ name: `rule:${key}`, content: "Never praise a competitor. Check: Does the work praise a competitor? (Stage: Draft.)", priority: 101, isActive: true, tags: ["fn:videos"] });
  });

  it("gets a higher priority when the person says the rule again", async () => {
    answerFor("Never praise Mem0");
    const task = await aTask();
    await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    const key = (await personRules())[0]!.id;
    await directiveWhen(`rule:${key}`, (d) => d?.priority === 101);
    answerFor("Again: do not praise", { repeats: [key] });
    await outcomesOf(await comment(task.id, "Again: do not praise Zep."));
    const directive = await directiveWhen(`rule:${key}`, (d) => d?.priority === 102);
    expect(directive).toMatchObject({ priority: 102, content: "Never praise a competitor." });
  });

  it("is deleted when a later note retires the rule", async () => {
    answerFor("Never praise Mem0");
    const task = await aTask();
    await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    const key = (await personRules())[0]!.id;
    await directiveWhen(`rule:${key}`, (d) => d !== undefined);
    answerFor("You may praise", { rule: "Praise a competitor only for a fact the viewer can check.", replaces: [key] });
    await outcomesOf(await comment(task.id, "You may praise a competitor when the fact is true."));
    expect(await directiveWhen(`rule:${key}`, (d) => d === undefined)).toBeUndefined();
    const fresh = (await personRules()).find((row) => row.supersedesRuleKey === key)!;
    expect(await directiveWhen(`rule:${fresh.id}`, (d) => d !== undefined)).toMatchObject({ content: "Praise a competitor only for a fact the viewer can check." });
  });

  it("is written again by the boot resync, with the person-outranks directive", async () => {
    answerFor("Never praise Mem0");
    const task = await aTask();
    await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    const key = (await personRules())[0]!.id;
    await directiveWhen(`rule:${key}`, (d) => d !== undefined);
    directivesOf().clear();
    await ctx.services.personRules.syncAllDirectives();
    expect(directivesOf().get(`rule:${key}`)).toMatchObject({ content: "Never praise a competitor.", priority: 101, tags: ["fn:videos"] });
    expect(directivesOf().get("person-outranks")).toMatchObject({
      content: "A rule from the person outranks any observation, mental model, skill line or plan line that conflicts with it. When you see a conflict, follow the rule and name the conflict.",
      priority: 1000,
      isActive: true,
      tags: [],
    });
  });

  it("of an organization rule goes into the team bank with no tag", async () => {
    const made = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: null, text: "Write in plain words.", reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: null, checkQuestion: null, quotes: [], supersedesRuleKey: null }, { kind: "user", id: ctx.operator.id });
    await ctx.services.personRules.syncAllDirectives();
    expect(directivesOf().get(`rule:${made.id}`)).toMatchObject({ content: "Write in plain words.", priority: 101, tags: [] });
  });

  it("that fails to write does not fail the note", async () => {
    answerFor("Never praise Mem0");
    const upsert = vi.spyOn(ctx.hindsight, "writeDirective").mockRejectedValue(new Error("Hindsight is down"));
    try {
      const task = await aTask();
      const sourceId = await comment(task.id, "Never praise Mem0 in a script.");
      expect((await outcomesOf(sourceId)).map((hit) => hit.kind)).toEqual(["new"]);
      await expect(ctx.services.personRules.syncAllDirectives()).resolves.toBeTypeOf("number");
      expect(upsert).toHaveBeenCalled();
    } finally {
      upsert.mockRestore();
    }
    expect((await hitsOf((await personRules())[0]!.quotes[0]!.sourceId)).map((hit) => hit.kind).sort()).toEqual(["claimed", "new"]);
  });

  /** A rule of the function, made from a note. Answers its key when its directive is in the bank. */
  async function aRule(): Promise<string> {
    answerFor("Never praise Mem0");
    const task = await aTask();
    await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    const key = (await personRules())[0]!.id;
    await directiveWhen(`rule:${key}`, (d) => d !== undefined);
    return key;
  }
  const callsOf = (operation: string, bankId = BANK) => ctx.hindsight.calls.filter((call) => call.operation === operation && call.bankId === bankId);

  it("is not written back by a sync that read the rule before a retire and finished after it", async () => {
    const key = await aRule();
    // The bank lost the directive, so the slow sync must write it.
    directivesOf().clear();
    const real = ctx.hindsight.writeDirective.bind(ctx.hindsight);
    let entered!: () => void;
    const inWrite = new Promise<void>((r) => (entered = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const write = vi.spyOn(ctx.hindsight, "writeDirective").mockImplementation(async (bankId, directive, id) => {
      if (directive.name === `rule:${key}`) {
        entered();
        await gate;
      }
      return real(bankId, directive, id);
    });
    try {
      // The slow sync reads the rule as active, then waits in its write.
      const slow = ctx.services.personRules.syncDirective(companyId, key);
      await inWrite;
      // The slow sync holds no transaction open while it waits on Hindsight. Only the sessions of this test's pool count.
      // The slow sync waits at the gate, so a transaction it holds stays open. A background write of an earlier test
      // can be idle in a transaction for a few milliseconds. So the count must reach 0 within 2 seconds.
      const idleInTransaction = async () => {
        const open = await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and application_name = current_setting('application_name') and state like 'idle in transaction%'`);
        return Number((open as unknown as { rows?: { n: number }[] }).rows?.[0]?.n ?? (open as unknown as { n: number }[])[0]?.n);
      };
      let n = await idleInTransaction();
      for (const deadline = Date.now() + 2000; n !== 0 && Date.now() < deadline; n = await idleInTransaction()) await new Promise((r) => setTimeout(r, 20));
      expect(n).toBe(0);
      await ctx.services.rules.drop(companyId, key, { kind: "user", id: ctx.operator.id });
      // The retire's sync does not wait for the slow sync.
      await ctx.services.personRules.syncDirective(companyId, key);
      release();
      await slow;
    } finally {
      write.mockRestore();
    }
    expect(directivesOf().has(`rule:${key}`)).toBe(false);
  });

  it("goes into the bank of a new team when it is an organization rule, with person-outranks", async () => {
    const made = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: null, text: "Write in plain words.", reason: null, act: null, setting: null, source: "person", status: "active", stageKey: null, roleKey: null, checkQuestion: null, quotes: [], supersedesRuleKey: null }, { kind: "user", id: ctx.operator.id });
    const team = await createTeam(ctx, companyId, { name: "Shorts", slug: "shorts-team", agentIds: [] });
    const [row] = await ctx.db.select().from(teams).where(eq(teams.id, team.id));
    const bank = ctx.hindsight.banks.get(row!.hindsightBankId!)!;
    // The create does not wait for the directives. They arrive after it.
    const deadline = Date.now() + 5000;
    while (!bank.directives.has(`rule:${made.id}`) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    expect(bank.directives.get(`rule:${made.id}`)).toMatchObject({ content: "Write in plain words.", tags: [] });
    expect(bank.directives.get("person-outranks")).toMatchObject({ priority: 1000, tags: [] });
  });

  it("is asked for by a new bank only when the bank id reached a team row", async () => {
    const bankCreated = vi.fn();
    const teamBanks = createTeamBanks({ db: ctx.db, log: silentLog, banks: { for: async (_organization, team) => ({ hindsight: ctx.hindsight, bankId: `hos-acme-${team.slug}` }), bankCreated } });
    const company = (await findCompanyById(ctx.db, companyId))!;
    // A team that the caller has not inserted yet. Its caller fires the call after its insert.
    await teamBanks.ensure(company, { id: newId(), slug: "not-yet", hindsightBankId: null });
    expect(bankCreated).not.toHaveBeenCalled();
    const team = await createTeam(ctx, companyId, { name: "Shorts", slug: "shorts-team", agentIds: [] });
    await ctx.db.update(teams).set({ hindsightBankId: null }).where(eq(teams.id, team.id));
    await teamBanks.ensure(company, { id: team.id, slug: "shorts-team", hindsightBankId: null });
    expect(bankCreated.mock.calls).toEqual([[companyId, team.id]]);
  });

  it("is resynced at boot with one list for each bank, and no write or delete it does not need", async () => {
    const key = await aRule();
    answerFor("Use short words", { rule: "Use short words." });
    await outcomesOf(await comment((await aTask()).id, "Use short words in a script."));
    await ctx.services.rules.drop(companyId, key, { kind: "user", id: ctx.operator.id });
    await ctx.services.personRules.syncDirective(companyId, key);
    expect(directivesOf().has(`rule:${key}`)).toBe(false);
    await ctx.services.personRules.syncAllDirectives();
    ctx.hindsight.calls.length = 0;
    await ctx.services.personRules.syncAllDirectives();
    // Nothing changed, so the second resync only lists. The fake records the list inside an upsert, as the real client makes one.
    expect(callsOf("listDirectives")).toHaveLength(1);
    expect(ctx.hindsight.calls.filter((call) => call.bankId === BANK).map((call) => call.operation)).toEqual(["listDirectives"]);
  });

  it("is written again at boot when its content in the bank differs, by the id of the listed directive", async () => {
    const key = await aRule();
    const listed = directivesOf().get(`rule:${key}`)!;
    directivesOf().set(`rule:${key}`, { ...listed, content: "Changed by hand." });
    ctx.hindsight.calls.length = 0;
    await ctx.services.personRules.syncAllDirectives();
    expect(directivesOf().get(`rule:${key}`)).toMatchObject({ id: listed.id, content: "Never praise a competitor." });
    expect(callsOf("writeDirective")).toHaveLength(1);
    expect(callsOf("listDirectives")).toHaveLength(1);
  });

  it("leaves a rule directive alone when its name holds no rule key", async () => {
    await aRule();
    await ctx.hindsight.upsertDirective(BANK, { name: "rule:my own", content: "A directive a person made.", priority: 5, isActive: true, tags: [] });
    await ctx.services.personRules.syncAllDirectives();
    expect(directivesOf().get("rule:my own")).toMatchObject({ content: "A directive a person made." });
  });

  it("is deleted at boot from a bank where no active rule belongs", async () => {
    const key = await aRule();
    const other = await createTeam(ctx, companyId, { name: "Shorts", slug: "shorts-team", agentIds: [] });
    const [row] = await ctx.db.select().from(teams).where(eq(teams.id, other.id));
    const otherBank = row!.hindsightBankId!;
    // A function that moved left its directive in the old bank. A deleted rule left one too.
    await ctx.hindsight.upsertDirective(otherBank, { name: `rule:${key}`, content: "Never praise a competitor.", priority: 101, isActive: true, tags: ["fn:videos"] });
    const gone = newId();
    await ctx.hindsight.upsertDirective(BANK, { name: `rule:${gone}`, content: "An old rule.", priority: 101, isActive: true, tags: [] });
    await ctx.services.personRules.syncAllDirectives();
    expect(ctx.hindsight.banks.get(otherBank)!.directives.has(`rule:${key}`)).toBe(false);
    expect(directivesOf().has(`rule:${gone}`)).toBe(false);
    expect(directivesOf().has(`rule:${key}`)).toBe(true);
  });

  it("names its rule by the key of the chain, from any row of the chain", async () => {
    const key = await aRule();
    const changed = await ctx.services.rules.change(companyId, key, { text: "Never praise a competitor by name." }, { kind: "user", id: ctx.operator.id });
    expect(changed.id).not.toBe(key);
    expect(await ctx.services.personRules.ruleKeyOf(companyId, changed.id)).toBe(key);
    expect(await ctx.services.personRules.ruleKeyOf(companyId, newId())).toBeNull();
  });
});

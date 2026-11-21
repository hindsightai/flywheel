import { and, eq, ne } from "drizzle-orm";
import type { ReflectResult, RetainItem } from "@hindsight-os/hindsight-client";
import { agents, newId, ruleHits, rules, tasks } from "@hindsight-os/db";
import { TaskCreate, type Task } from "@hindsight-os/shared";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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
    expect(hits.map((hit) => ({ kind: hit.kind, ruleKey: hit.ruleKey }))).toEqual([{ kind: "replaces", ruleKey: fresh.id }]);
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

  it("drops an unknown id in repeats and an unknown stage key", async () => {
    answerFor("Never praise Mem0", { repeats: [newId()], stage: "final-cut", role: "editor" });
    const task = await aTask();
    const hits = await outcomesOf(await comment(task.id, "Never praise Mem0 in a script."));
    const made = await personRules();
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ stageKey: null, roleKey: null, timesSaid: 1 });
    expect(hits.map((hit) => hit.kind)).toEqual(["new"]);
  });

  it("whose reflect fails writes nothing, and the sweep distils it on its next pass", async () => {
    ctx.hindsight.setReflectError(BANK, new Error("Hindsight is down"));
    const task = await aTask();
    const sourceId = await comment(task.id, "Never praise Mem0 in a script.");
    // The call after the commit reads the error. Wait until it has.
    const deadline = Date.now() + 5000;
    while (reflectCalls().length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50));
    expect(await hitsOf(sourceId)).toEqual([]);
    expect(await personRules()).toEqual([]);
    answerFor("Never praise Mem0");
    await ctx.services.personRules.sweep(new Date(Date.now() + ELEVEN_MINUTES));
    expect((await hitsOf(sourceId)).map((hit) => hit.kind).sort()).toEqual(["claimed", "new"]);
    expect(await personRules()).toHaveLength(1);
  });

  it("with a claim older than 10 minutes and no outcome is claimed again by the sweep", async () => {
    answerFor("Hook video");
    const task = await aTask();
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

import { and, eq, like } from "drizzle-orm";
import type { ReflectResult } from "@hindsight-os/hindsight-client";
import { agentSkills, documentRevisions, documents, newId, ruleHits, ruleTasks, runEvents, skills, taskComments, tasks } from "@hindsight-os/db";
import type { Pipeline, Task, WorkProductDetail } from "@hindsight-os/shared";
import { aWrittenTask, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun, writeNextTask } from "../support/fixtures";
import { expectFactLines } from "../support/fact-lines";
import { createTestContext, type TestContext } from "../support/harness";

vi.setConfig({ testTimeout: 30_000 });

/**
 * Plan Part F, Task F2: one check fails twice after the rule last changed. Then the team lead gets one task to change
 * the method. A person's repeat of a rule whose check a review passed counts as a failure.
 */
type Agent = { id: string; apiKey: { token: string } };
let ctx: TestContext;
let companyId: string;
let watcher: Agent;
let writer: Agent;
let analyst: Agent;
let functionId: string;
let ruleKey: string;
const BANK = "hos-acme-battlecards-team";
const QUESTION = "Does each claim name its source?";
const TITLE = `Change the method: '${QUESTION}' failed twice`;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "reviewchecks" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { role: "engineer", name, claims: { extra: ["delegation:tasks:create"] } })) as Agent;
  watcher = await hire("Watcher");
  writer = await hire("Writer");
  analyst = await hire("Analyst");
  const made = await json<Pipeline>("POST", "/pipelines", {
    key: "cards",
    name: "Cards",
    stages: [
      { key: "watched", name: "Watched", position: 0, ownerAgentId: watcher.id },
      { key: "drafted", name: "Drafted", position: 1, ownerAgentId: writer.id },
      { key: "review", name: "Review", position: 2, ownerAgentId: analyst.id },
      { key: "published", name: "Published", position: 3, isTerminal: true },
    ],
  });
  const ordered = [...made.stages].sort((a, b) => a.position - b.position);
  await json<Pipeline>("PUT", `/pipelines/${made.id}/transitions`, { transitions: ordered.slice(0, -1).map((from, index) => ({ fromStageId: from.id, toStageId: ordered[index + 1]!.id })) });
  const teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", leadAgentId: analyst.id, agentIds: [watcher.id, writer.id, analyst.id] })).id;
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId,
    name: "Battlecards",
    slug: "battlecards",
    pipelineId: made.id,
    deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }] }],
  });
  functionId = fn.id;
  await stagesForType(ctx, companyId, fn.deliverableTypes[0]!.id, [
    { key: "watched", name: "Watched", ownerAgentId: watcher.id },
    { key: "drafted", name: "Drafted", ownerAgentId: writer.id },
    { key: "review", name: "Review", ownerAgentId: analyst.id },
    { key: "published", name: "Published" },
  ]);
  const skillId = newId();
  await ctx.db.insert(skills).values({ id: skillId, companyId, teamId, slug: "claim-sourcing", name: "Claim sourcing" });
  await ctx.db.insert(agentSkills).values({ agentId: writer.id, skillId });
  ruleKey = (
    await ctx.services.rules.createWithin(
      ctx.db,
      companyId,
      { businessFunctionId: functionId, text: "Name the source of each claim.", reason: null, act: null, setting: null, source: "person", status: "active", stageKey: "review", roleKey: null, checkQuestion: QUESTION, quotes: [], supersedesRuleKey: null },
      { kind: "user", id: ctx.operator.id },
    )
  ).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;
const detailOf = (id: string) => json<WorkProductDetail>("GET", `/work-products/${id}`);
const keyOn = async (agent: Agent, taskId: string) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, taskId)).id);
const done = (taskId: string, key: Record<string, string>) => ctx.request("PATCH", `${base()}/tasks/${taskId}`, { status: "done", resolution: "Done." }, key);
const methodTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.title, TITLE)));
const commentsOn = (taskId: string) => ctx.db.select().from(taskComments).where(and(eq(taskComments.companyId, companyId), eq(taskComments.taskId, taskId)));
const failedHits = () => ctx.db.select().from(ruleHits).where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.kind, "check_failed")));

/** Waits until `read` holds, bounded. The check of the failures runs after the commit. */
async function until<T>(read: () => Promise<T>, holds: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const value = await read();
    if (holds(value) || Date.now() > deadline) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
}
const settle = () => ctx.services.reviews.idle();

/** A card that the Writer drafted. It is in Review, and its Review task names the Writer as its filer. */
async function aCardInReview(title: string, competitor: string): Promise<{ card: WorkProductDetail; review: Task }> {
  await ctx.services.trust.patch(companyId, watcher.id, { canAssignTasks: false });
  const routine = (await createTask(ctx, companyId, { title: `Watch ${competitor}`, businessFunctionId: functionId, assignee: { kind: "agent", id: watcher.id } })) as Task;
  const made = await ctx.request("POST", "/api/v1/agents/me/work-products", { typeKey: "battlecard", title, fields: { competitor } }, await keyOn(watcher, routine.id));
  expect(made.status, await made.clone().text()).toBe(201);
  const card = (await made.json()) as WorkProductDetail;
  const watching = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo")!;
  await aWrittenTask(ctx, companyId, card.id, "drafted");
  expect((await ctx.request("PATCH", `${base()}/tasks/${watching.id}`, { status: "done", resolution: "Watched." })).status).toBe(200);
  return { card, review: await draft(card.id, "The first draft.") };
}

/** The Writer writes a version and marks its task done. The card goes to Review. Answers the new Review task. */
async function draft(cardId: string, body: string): Promise<Task> {
  const drafting = (await detailOf(cardId)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
  const key = await keyOn(writer, drafting.id);
  expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body, note: "A version." }, key)).status).toBe(200);
  await writeNextTask(ctx, key, cardId, "review");
  const res = await done(drafting.id, key);
  expect(res.status, await res.clone().text()).toBe(200);
  const detail = await detailOf(cardId);
  expect(detail.stage?.key).toBe("review");
  return detail.tasks.items.find((task) => task.status === "todo" && task.assignee?.id === analyst.id)! as unknown as Task;
}

/** The Analyst fails the check with a note and sends the card back to Drafted. */
async function failTheCheck(cardId: string, review: Task, note: string): Promise<void> {
  const key = await keyOn(analyst, review.id);
  expect((await ctx.request("POST", `/api/v1/agents/me/work-products/${cardId}/review`, { checks: [{ ruleKey, passed: false, note }] }, key)).status).toBe(200);
  const res = await ctx.request("POST", `/api/v1/agents/me/work-products/${cardId}/move`, { stageKey: "drafted", task: { title: "Draft the card again", description: note } }, key);
  expect(res.status, await res.clone().text()).toBe(200);
  expect((await done(review.id, key)).status).toBe(200);
  await settle();
}

/** The Analyst passes the check and marks its review done. */
async function passTheCheck(cardId: string, review: Task): Promise<void> {
  const key = await keyOn(analyst, review.id);
  expect((await ctx.request("POST", `/api/v1/agents/me/work-products/${cardId}/review`, { checks: [{ ruleKey, passed: true }] }, key)).status).toBe(200);
  const res = await done(review.id, key);
  expect(res.status, await res.clone().text()).toBe(200);
  await settle();
}

describe("a check that fails twice", () => {
  it("1 failure opens no task", async () => {
    const { card, review } = await aCardInReview("Mem0 battlecard", "Mem0");
    await failTheCheck(card.id, review, "The price has no source.");
    expect(await failedHits()).toHaveLength(1);
    expect(await methodTasks()).toHaveLength(0);
  });

  it("2 failures open one task for the team lead, with both reviews, their notes and the maker's skills", async () => {
    const { card, review } = await aCardInReview("Mem0 battlecard", "Mem0");
    await failTheCheck(card.id, review, "The price has no source.");
    const second = await draft(card.id, "The second draft.");
    await failTheCheck(card.id, second, "The user count has no source.");
    const opened = await until(methodTasks, (rows) => rows.length > 0);
    expect(opened).toHaveLength(1);
    const task = opened[0]!;
    expect(task).toMatchObject({ assigneeKind: "agent", assigneeId: analyst.id, businessFunctionId: functionId, status: "todo" });
    expect(task.description).toContain("The price has no source.");
    expectFactLines(task.description, "learning-from-results");
    expect(task.description).toContain("- Failures since the rule last changed:");
    expect(task.description).not.toMatch(/write_skill|update_routine|let the fault through/);
    expect(task.description).toContain("The user count has no source.");
    expect(task.description).toContain("Mem0 battlecard, version 1");
    expect(task.description).toContain("Mem0 battlecard, version 2");
    // No run of these tests built a prompt, so the task gives the skills that the maker reads now: the skill it
    // holds and the built-in skills.
    expect(task.description).toMatch(/The skills Writer reads now: [^.]*claim-sourcing[^.]*starting-and-ending-a-task[^.]*\./);
    const links = await ctx.db.select().from(ruleTasks).where(eq(ruleTasks.companyId, companyId));
    expect(links.map((link) => ({ ruleKey: link.ruleKey, kind: link.kind, taskId: link.taskId }))).toEqual([{ ruleKey, kind: "method", taskId: task.id }]);
    expect(await ctx.db.select().from(ruleHits).where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.kind, "method_task")))).toHaveLength(0);
  });

  it("names the skills in the prompt of the run that made the version, when the run recorded them", async () => {
    const { card, review } = await aCardInReview("Mem0 battlecard", "Mem0");
    await failTheCheck(card.id, review, "The price has no source.");
    const second = await draft(card.id, "The second draft.");
    const [revision] = await ctx.db
      .select({ runId: documentRevisions.runId })
      .from(documentRevisions)
      .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
      .where(and(eq(documents.ownerId, card.id), eq(documentRevisions.revisionNumber, 2)));
    expect(revision?.runId).toBeTruthy();
    await ctx.db.insert(runEvents).values({ id: newId(), companyId, runId: revision!.runId!, seq: 9999, kind: "system", data: { message: "prompt built", skillSlugs: ["hook-craft", "asking-for-and-doing-a-review"] } });
    await failTheCheck(card.id, second, "The user count has no source.");
    const [task] = await until(methodTasks, (rows) => rows.length > 0);
    expect(task!.description).toContain("The skills in the prompt of the run that made it: hook-craft, asking-for-and-doing-a-review.");
    expect(task!.description).toMatch(/The skills Writer reads now: [^.]*claim-sourcing[^.]*starting-and-ending-a-task[^.]*\./);
  });

  it("a third failure while the task is open adds a comment to it and opens no second task", async () => {
    const { card, review } = await aCardInReview("Mem0 battlecard", "Mem0");
    await failTheCheck(card.id, review, "The price has no source.");
    await failTheCheck(card.id, await draft(card.id, "The second draft."), "The user count has no source.");
    const [task] = await until(methodTasks, (rows) => rows.length > 0);
    await failTheCheck(card.id, await draft(card.id, "The third draft."), "The launch date has no source.");
    const comments = await until(() => commentsOn(task!.id), (rows) => rows.length > 0);
    expect(comments).toHaveLength(1);
    expect(comments[0]!.body).toContain("The launch date has no source.");    expect(await methodTasks()).toHaveLength(1);
  });

  it("a person's repeat of the rule after a review passed its check counts as a failure", async () => {
    const { card, review } = await aCardInReview("Mem0 battlecard", "Mem0");
    await failTheCheck(card.id, review, "The price has no source.");
    await passTheCheck(card.id, await draft(card.id, "The second draft."));
    expect(await methodTasks()).toHaveLength(0);
    // The person reads the card that went out and says the rule again.
    const answer: ReflectResult = { text: "", structured: { isRule: true, rule: "Name the source of each claim.", repeats: [ruleKey], replaces: [], stage: null, role: null, check: null }, basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] } };
    ctx.hindsight.setReflectAnswer(BANK, (query) => query.includes("Again"), answer);
    const onCard = (await detailOf(card.id)).tasks.items[0]!;
    const posted = await ctx.request("POST", `${base()}/tasks/${onCard.id}/comments`, { body: "Again: the user count has no source." });
    expect(posted.status).toBe(201);
    const repeats = await until(() => ctx.db.select().from(ruleHits).where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.kind, "repeat"))), (rows) => rows.length > 0);
    expect(repeats).toHaveLength(1);
    const opened = await until(methodTasks, (rows) => rows.length > 0);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.description).toContain("Again: the user count has no source.");
  });

  it("a failure before the rule changed does not count", async () => {
    const { card, review } = await aCardInReview("Mem0 battlecard", "Mem0");
    await failTheCheck(card.id, review, "The price has no source.");
    // The person changes the text of the rule. Its new version starts now.
    await ctx.db.transaction((tx) => ctx.services.rules.replaceWithin(tx, companyId, ruleKey, { kind: "user", id: ctx.operator.id }, (old) => ({ text: "Name the source of each number.", reason: old.reason, act: old.act, setting: old.setting, effect: old.effect, tool: old.tool, source: old.source, status: old.status })));
    await failTheCheck(card.id, await draft(card.id, "The second draft."), "The user count has no source.");
    expect(await failedHits()).toHaveLength(2);
    expect(await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), like(tasks.title, "Change the method%")))).toHaveLength(0);
  });
});

import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, decisions, lessonChecks, lessonInputs, lessons, ruleHits, tasks } from "@hindsight-os/db";
import type { RetainItem } from "@hindsight-os/hindsight-client";
import type { Pipeline, Task, WorkProductDetail } from "@hindsight-os/shared";
import { shippedSkills } from "@hindsight-os/skills-catalog";
import { FIRST_TASK, aWrittenTask, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun, writeNextTask } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { createDecideService } from "../../src/services/decide";
import { createReviewService } from "../../src/services/reviews";

/**
 * Plan Part F, Task F1: a review answers each check of the person's rules with `record_review`. A reviewer's done
 * needs an answer that passed for each check of its stage. A reviewer's send-back needs an answer for each check.
 */
type Agent = { id: string; apiKey: { token: string } };
let ctx: TestContext;
let companyId: string;
let watcher: Agent;
let writer: Agent;
let analyst: Agent;
let functionId: string;
const bankId = "hos-acme-battlecards-team";
const QUESTION = "Does each claim name its source?";

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "agentreviews" });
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
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;
const detailOf = (id: string) => json<WorkProductDetail>("GET", `/work-products/${id}`);
const keyOn = async (agent: Agent, taskId: string) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, taskId)).id);
/** The task that a reviewer writes for the stage it sends the work back to. */
const REWORK = { title: "Draft the card again", description: "Read the note of the send-back." };
/** The task that the maker writes for the review of its new version. */
const REVIEW = { title: "Review the card again", description: "Read the new version." };
const move = (id: string, body: Record<string, unknown>, key: Record<string, string>) => ctx.request("POST", `/api/v1/agents/me/work-products/${id}/move`, body, key);
const recordReview = (id: string, checks: unknown[], key: Record<string, string>) => ctx.request("POST", `/api/v1/agents/me/work-products/${id}/review`, { checks }, key);
const done = (taskId: string, key: Record<string, string>) => ctx.request("PATCH", `${base()}/tasks/${taskId}`, { status: "done", resolution: "Checked each claim." }, key);

/** A person rule of the function, with a check, for one stage. Answers its key. */
async function aCheck(stageKey: string, question = QUESTION): Promise<string> {
  const made = await ctx.services.rules.createWithin(
    ctx.db,
    companyId,
    { businessFunctionId: functionId, text: "Name the source of each claim.", reason: null, act: null, setting: null, source: "person", status: "active", stageKey, roleKey: null, checkQuestion: question, quotes: [], supersedesRuleKey: null },
    { kind: "user", id: ctx.operator.id },
  );
  return made.id;
}

/** The retain runs after the commit. Wait for an item with this document id, bounded. */
async function retained(documentId: string): Promise<RetainItem | undefined> {
  const deadline = Date.now() + 3000;
  for (;;) {
    const item = ctx.hindsight.retained(bankId).find((i) => i.documentId === documentId);
    if (item || Date.now() > deadline) return item;
    await new Promise((r) => setTimeout(r, 10));
  }
}

/**
 * A card in Review. The Writer wrote version 1 and marked its own task done, so the Review task names the Writer
 * as its filer, and the Analyst is its reviewer.
 */
async function aCardInReview(): Promise<{ card: WorkProductDetail; review: Task; key: Record<string, string> }> {
  await ctx.services.trust.patch(companyId, watcher.id, { canAssignTasks: false });
  const routine = (await createTask(ctx, companyId, { title: "Watch the competitors", businessFunctionId: functionId, assignee: { kind: "agent", id: watcher.id } })) as Task;
  const made = await ctx.request("POST", "/api/v1/agents/me/work-products", { typeKey: "battlecard", title: "Mem0 battlecard", fields: { competitor: "Mem0" }, task: FIRST_TASK }, await keyOn(watcher, routine.id));
  expect(made.status, await made.clone().text()).toBe(201);
  const card = (await made.json()) as WorkProductDetail;
  const watching = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo")!;
  await aWrittenTask(ctx, companyId, card.id, "drafted");
  expect((await ctx.request("PATCH", `${base()}/tasks/${watching.id}`, { status: "done", resolution: "Watched." })).status).toBe(200);
  const drafting = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
  const writerKey = await keyOn(writer, drafting.id);
  expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Mem0 costs less.", note: "The first draft." }, writerKey)).status).toBe(200);
  await writeNextTask(ctx, writerKey, card.id, "review");
  const drafted = await done(drafting.id, writerKey);
  expect(drafted.status, await drafted.clone().text()).toBe(200);
  const detail = await detailOf(card.id);
  expect(detail.stage?.key).toBe("review");
  const review = detail.tasks.items.find((task) => task.status === "todo" && task.assignee?.id === analyst.id)! as unknown as Task;
  return { card: detail, review, key: await keyOn(analyst, review.id) };
}

describe("a review answers each check", () => {
  it("a done with a check that has no answer gives 422 and names the question", async () => {
    await aCheck("review");
    const { review, key } = await aCardInReview();
    const res = await done(review.id, key);
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("checks_unanswered");
    expect(body.error.message).toContain(QUESTION);
    expect(body.error.message).toContain("record_review");
  });

  it("a done after every check passed marks the review passed", async () => {
    const ruleKey = await aCheck("review");
    const { card, review, key } = await aCardInReview();
    const recorded = await recordReview(card.id, [{ ruleKey, passed: true }], key);
    expect(recorded.status, await recorded.clone().text()).toBe(200);
    const res = await done(review.id, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const passed = await retained(`review:${review.id}:r1`);
    expect(passed?.content).toContain("passed");
  });

  it("a done after a failed check gives 422 and names the failed question", async () => {
    const ruleKey = await aCheck("review");
    const { card, review, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: false, note: "The price has no source." }], key)).status).toBe(200);
    const res = await done(review.id, key);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain(QUESTION);
  });

  it("a send-back with a failed check retains check:<key>, writes a check_failed hit and moves the work product back", async () => {
    const ruleKey = await aCheck("review");
    const { card, review, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: false, note: "The price has no source." }], key)).status).toBe(200);
    const res = await move(card.id, { stageKey: "drafted", task: REWORK }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await detailOf(card.id)).stage?.key).toBe("drafted");
    const failed = await retained(`review:${review.id}:r1:fail`);
    expect(failed?.tags).toEqual(expect.arrayContaining(["review:fail", `check:${ruleKey}`]));
    expect(failed?.scopes).toEqual([["fn:battlecards"]]);
    const hits = await ctx.db.select().from(ruleHits).where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.kind, "check_failed")));
    expect(hits.map((hit) => ({ ruleKey: hit.ruleKey, businessFunctionId: hit.businessFunctionId }))).toEqual([{ ruleKey, businessFunctionId: functionId }]);
    // The send-back closed the task of the reviewer.
    expect((await json<Task>("GET", `/tasks/${review.id}`)).status).toBe("done");
  });

  it("after a send-back with a failed check, the maker cannot move the work on until it writes a new version", async () => {
    const ruleKey = await aCheck("review");
    const { card, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: false, note: "The price has no source." }], key)).status).toBe(200);
    expect((await move(card.id, { stageKey: "drafted", task: REWORK }, key)).status).toBe(200);
    const rework = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
    const writerKey = await keyOn(writer, rework.id);
    // The maker writes the task of the new review. A done of the stage task and a move forward both need a new version.
    await writeNextTask(ctx, writerKey, card.id, "review");
    const doneFirst = await done(rework.id, writerKey);
    expect(doneFirst.status).toBe(422);
    const body = (await doneFirst.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("fix_not_written");
    expect(body.error.message).toContain("write_deliverable");
    expect((await move(card.id, { stageKey: "review" }, writerKey)).status).toBe(422);
    expect((await detailOf(card.id)).stage?.key).toBe("drafted");
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Mem0 costs less (pricing page).", note: "The fix." }, writerKey)).status).toBe(200);
    // The send-back closed the review task. The move to Review starts the task that the maker wrote.
    const moved = await move(card.id, { stageKey: "review" }, writerKey);
    expect(moved.status, await moved.clone().text()).toBe(200);
    expect((await detailOf(card.id)).stage?.key).toBe("review");
  });

  it("the done of the new review task after a send-back needs answers for the new version", async () => {
    const ruleKey = await aCheck("review");
    const { card, review, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: false, note: "The price has no source." }], key)).status).toBe(200);
    expect((await move(card.id, { stageKey: "drafted", task: REWORK }, key)).status).toBe(200);
    const rework = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
    const writerKey = await keyOn(writer, rework.id);
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Mem0 costs less (pricing page).", note: "The fix." }, writerKey)).status).toBe(200);
    expect((await move(card.id, { stageKey: "review", task: REVIEW }, writerKey)).status).toBe(200);
    // The send-back closed the first review task. The card is back in Review on a new task. The old answer is for version 1.
    expect((await json<Task>("GET", `/tasks/${review.id}`)).status).toBe("done");
    const second = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === analyst.id)!;
    expect(second.id).not.toBe(review.id);
    const again = await keyOn(analyst, second.id);
    const res = await done(second.id, again);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain(QUESTION);
    expect((await recordReview(card.id, [{ ruleKey, passed: true }], again)).status).toBe(200);
    expect((await done(second.id, again)).status).toBe(200);
  });

  it("a review inside the stage: the send-back closes the task of the reviewer, and the owner writes the fix first", async () => {
    const ruleKey = await aCheck("drafted");
    await ctx.services.trust.patch(companyId, watcher.id, { canAssignTasks: false });
    const routine = (await createTask(ctx, companyId, { title: "Watch the competitors", businessFunctionId: functionId, assignee: { kind: "agent", id: watcher.id } })) as Task;
    const card = (await (await ctx.request("POST", "/api/v1/agents/me/work-products", { typeKey: "battlecard", title: "Mem0 battlecard", fields: { competitor: "Mem0" }, task: FIRST_TASK }, await keyOn(watcher, routine.id))).json()) as WorkProductDetail;
    const watching = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo")!;
    await aWrittenTask(ctx, companyId, card.id, "drafted");
    expect((await ctx.request("PATCH", `${base()}/tasks/${watching.id}`, { status: "done", resolution: "Watched." })).status).toBe(200);
    const drafting = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
    const writerKey = await keyOn(writer, drafting.id);
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Mem0 costs less.", note: "The first draft." }, writerKey)).status).toBe(200);
    const filed = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Review the draft", assigneeAgentId: analyst.id, workProductId: card.id }, writerKey);
    expect(filed.status, await filed.clone().text()).toBe(201);
    const review = (await filed.json()) as Task;
    expect((await ctx.request("PATCH", `${base()}/tasks/${drafting.id}`, { status: "done", resolution: "Drafted." })).status).toBe(200);
    expect((await detailOf(card.id)).stage?.key).toBe("drafted");

    const key = await keyOn(analyst, review.id);
    expect((await recordReview(card.id, [{ ruleKey, passed: false, note: "The price has no source." }], key)).status).toBe(200);
    expect((await move(card.id, { stageKey: "drafted", note: "Cite the pricing page.", task: REWORK }, key)).status).toBe(200);
    expect((await json<Task>("GET", `/tasks/${review.id}`)).status).toBe("done");
    const rework = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
    const reworkKey = await keyOn(writer, rework.id);
    await writeNextTask(ctx, reworkKey, card.id, "review");
    const early = await done(rework.id, reworkKey);
    expect(early.status).toBe(422);
    expect(((await early.json()) as { error: { code: string } }).error.code).toBe("fix_not_written");
  });

  it("after a send-back, the done of the new review task cannot move the work on when a person moved it forward with no new version", async () => {
    const ruleKey = await aCheck("review");
    const { card, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: false, note: "The price has no source." }], key)).status).toBe(200);
    expect((await move(card.id, { stageKey: "drafted", task: REWORK }, key)).status).toBe(200);
    const rework = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
    await aWrittenTask(ctx, companyId, card.id, "review");
    const back = await ctx.request("POST", `${base()}/work-products/${card.id}/move`, { stageKey: "review" });
    expect(back.status, await back.clone().text()).toBe(200);
    expect((await ctx.request("PATCH", `${base()}/tasks/${rework.id}`, { status: "cancelled" })).status).toBe(200);
    expect((await detailOf(card.id)).stage?.key).toBe("review");
    const second = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === analyst.id)!;
    const res = await done(second.id, await keyOn(analyst, second.id));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("fix_not_written");
    expect((await detailOf(card.id)).stage?.key).toBe("review");
  });

  it("a send-back with a check that has no answer gives 422, and the work product stays", async () => {
    await aCheck("review");
    const { card, key } = await aCardInReview();
    const res = await move(card.id, { stageKey: "drafted", note: "Cite the pricing page.", task: REWORK }, key);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain(QUESTION);
    expect((await detailOf(card.id)).stage?.key).toBe("review");
  });

  it("a send-back with every check passed and no note gives 422", async () => {
    const ruleKey = await aCheck("review");
    const { card, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: true }], key)).status).toBe(200);
    const res = await move(card.id, { stageKey: "drafted", task: REWORK }, key);
    expect(res.status).toBe(422);
    expect((await detailOf(card.id)).stage?.key).toBe("review");
  });

  it("an answer for a key that names no check of this review gives 422", async () => {
    const other = await aCheck("drafted", "Is the draft short?");
    const { card, key } = await aCardInReview();
    const res = await recordReview(card.id, [{ ruleKey: other, passed: true }], key);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain(other);
  });

  it("a stage with no checks works as today", async () => {
    await aCheck("drafted");
    const { review, key } = await aCardInReview();
    const res = await done(review.id, key);
    expect(res.status, await res.clone().text()).toBe(200);
  });
});

/**
 * Plan Task F2: a review answers each lesson of the skill that made the version, with lessonChecks. A miss adds one
 * to the lesson's misses. A pass ends a run of misses. Three misses in a row are one input for the skill loop.
 */
describe("a review answers each lesson", () => {
  const recordLessons = (id: string, body: Record<string, unknown>, key: Record<string, string>) => ctx.request("POST", `/api/v1/agents/me/work-products/${id}/review`, body, key);

  /** A skill of the writer, with two active lessons, on the writer's drafting task. Answers the skill and its lessons. */
  async function lessonsOnTheDraft(card: WorkProductDetail): Promise<{ skillId: string; lessonIds: string[] }> {
    const res = await ctx.request("POST", `${base()}/skills`, { files: [{ path: "SKILL.md", body: "---\nname: doing-a\ndescription: The skill doing-a.\n---\n\n# Body\n" }] });
    const skillId = ((await res.json()) as { id: string }).id;
    const set = await ctx.services.lessons.propose(companyId, { skillId }, [{ text: "Lesson one.", authority: "person" }, { text: "Lesson two.", authority: "agent" }], "inputs");
    await ctx.services.lessons.activate(companyId, set.setId);
    const drafting = card.tasks.items.find((task) => task.assignee?.id === writer.id)!;
    await ctx.db.update(tasks).set({ skillId }).where(eq(tasks.id, drafting.id));
    const rows = await ctx.services.lessons.activeFor(companyId, { skillId });
    return { skillId, lessonIds: rows.map((row) => row.id) };
  }
  const lessonRow = async (id: string) => (await ctx.db.select().from(lessons).where(eq(lessons.id, id)))[0]!;

  it("the old call with checks only still records the review, and lists the lessons with no answer", async () => {
    const ruleKey = await aCheck("review");
    const { card, key } = await aCardInReview();
    const { lessonIds } = await lessonsOnTheDraft(card);
    const res = await recordReview(card.id, [{ ruleKey, passed: true }], key);
    expect(res.status, await res.clone().text()).toBe(200);
    const body = (await res.json()) as { lessonChecks: Array<{ lessonId: string; text: string; passed: boolean | null }> };
    expect(body.lessonChecks).toEqual([
      { lessonId: lessonIds[0], text: "Lesson one.", passed: null, note: null },
      { lessonId: lessonIds[1], text: "Lesson two.", passed: null, note: null },
    ]);
    expect(await ctx.db.select().from(lessonChecks).where(eq(lessonChecks.companyId, companyId))).toEqual([]);
  });

  it("a miss and a pass go to lesson_checks; the miss counts, and the pass ends the run of misses", async () => {
    const { card, key } = await aCardInReview();
    const { lessonIds } = await lessonsOnTheDraft(card);
    await ctx.db.update(lessons).set({ missedInARow: 1, timesMissed: 1 }).where(eq(lessons.id, lessonIds[1]!));
    const res = await recordLessons(card.id, { lessonChecks: [{ lessonId: lessonIds[0], passed: false, note: "The first line breaks it." }, { lessonId: lessonIds[1], passed: true }] }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const rows = await ctx.db.select().from(lessonChecks).where(eq(lessonChecks.companyId, companyId));
    const byLesson = new Map(rows.map((row) => [row.lessonId, [row.passed, row.note, row.agentId, row.workProductId]]));
    expect(byLesson.get(lessonIds[0]!)).toEqual([false, "The first line breaks it.", analyst.id, card.id]);
    expect(byLesson.get(lessonIds[1]!)).toEqual([true, null, analyst.id, card.id]);
    expect(await lessonRow(lessonIds[0]!)).toMatchObject({ timesMissed: 1, missedInARow: 1 });
    expect(await lessonRow(lessonIds[1]!)).toMatchObject({ timesMissed: 1, missedInARow: 0 });
  });

  it("a new answer on the same version replaces the old one in the counts", async () => {
    const { card, key } = await aCardInReview();
    const { lessonIds } = await lessonsOnTheDraft(card);
    expect((await recordLessons(card.id, { lessonChecks: [{ lessonId: lessonIds[0], passed: false }] }, key)).status).toBe(200);
    expect((await recordLessons(card.id, { lessonChecks: [{ lessonId: lessonIds[0], passed: false }] }, key)).status).toBe(200);
    expect(await lessonRow(lessonIds[0]!)).toMatchObject({ timesMissed: 1, missedInARow: 1 });
    expect((await recordLessons(card.id, { lessonChecks: [{ lessonId: lessonIds[0], passed: true }] }, key)).status).toBe(200);
    expect(await lessonRow(lessonIds[0]!)).toMatchObject({ timesMissed: 0, missedInARow: 0 });
  });

  it("the third miss in a row writes one finding for the skill, and starts no run", async () => {
    const { card, key } = await aCardInReview();
    const { skillId, lessonIds } = await lessonsOnTheDraft(card);
    await ctx.db.update(lessons).set({ missedInARow: 2, timesMissed: 2 }).where(eq(lessons.id, lessonIds[0]!));
    const wakesBefore = (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, companyId))).length;
    expect((await recordLessons(card.id, { lessonChecks: [{ lessonId: lessonIds[0], passed: false, note: "Missed again." }] }, key)).status).toBe(200);
    const inputs = await ctx.db.select().from(lessonInputs).where(eq(lessonInputs.companyId, companyId));
    expect(inputs.map((row) => ({ skillId: row.skillId, kind: row.kind, authority: row.authority }))).toEqual([{ skillId, kind: "finding", authority: "agent" }]);
    expect(inputs[0]!.text).toContain("Lesson one.");
    expect(inputs[0]!.text).toContain("Missed again.");
    expect(await lessonRow(lessonIds[0]!)).toMatchObject({ timesMissed: 3, missedInARow: 3 });
    // lessonRefresh is off, so the input starts no refresh and no wake.
    expect((await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, companyId))).length).toBe(wakesBefore);
  });

  it("a lesson id that is no lesson of this review gives 422 and lists the lessons", async () => {
    const { card, key } = await aCardInReview();
    await lessonsOnTheDraft(card);
    const res = await recordLessons(card.id, { lessonChecks: [{ lessonId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50", passed: true }] }, key);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain("Lesson one.");
  });

  it("a call with no checks and no lessonChecks gives 400", async () => {
    const { card, key } = await aCardInReview();
    expect((await recordLessons(card.id, {}, key)).status).toBe(400);
  });

  it("D5 runs only on a lesson with no answer, and only when a calibration opened it", async () => {
    const { card, review } = await aCardInReview();
    const { lessonIds } = await lessonsOnTheDraft(card);
    const run = await startRun(ctx, companyId, analyst.id, review.id);
    const p = { kind: "agent", companyId, agentId: analyst.id, keyId: "k", claims: [], runId: run.id, taskId: review.id } as unknown as Parameters<ReturnType<typeof createReviewService>["record"]>[0];
    const config = { decideUrl: "http://decide.test", decideApiKey: undefined, decideMode: "fake" as const, decideThresholdsFile: undefined };
    // Closed: no decision row.
    const closed = createReviewService({ db: ctx.db, log: silentLog, tasks: ctx.services.tasks, decide: createDecideService({ db: ctx.db, log: silentLog, config, thresholds: { decisions: {} } }), skillCatalog: shippedSkills });
    await closed.record(p, card.id, { lessonChecks: [{ lessonId: lessonIds[0]!, passed: true }] });
    await closed.idle();
    expect(await ctx.db.select().from(decisions).where(eq(decisions.companyId, companyId))).toEqual([]);
    // Open: D5 answers the lesson with no answer, and only that one.
    const decide = createDecideService({ db: ctx.db, log: silentLog, config, thresholds: { decisions: { d5: { threshold: 0.8, noulMeans: "yes" } } } });
    decide.fake.set("d5", { type: "noul", noul: 0.05 });
    const open = createReviewService({ db: ctx.db, log: silentLog, tasks: ctx.services.tasks, decide, skillCatalog: shippedSkills });
    await open.record(p, card.id, { lessonChecks: [{ lessonId: lessonIds[0]!, passed: true }] });
    await open.idle();
    const asked = await ctx.db.select().from(decisions).where(eq(decisions.companyId, companyId));
    expect(asked.map((row) => [row.decision, row.subjectRef])).toEqual([["d5", `lesson:${lessonIds[1]}`]]);
    const answered = await ctx.db.select().from(lessonChecks).where(and(eq(lessonChecks.companyId, companyId), eq(lessonChecks.lessonId, lessonIds[1]!)));
    expect(answered.map((row) => [row.passed, row.agentId])).toEqual([[false, null]]);
    expect(await lessonRow(lessonIds[1]!)).toMatchObject({ timesMissed: 1, missedInARow: 1 });
  });
});

import { and, eq } from "drizzle-orm";
import { ruleHits } from "@hindsight-os/db";
import type { RetainItem } from "@hindsight-os/hindsight-client";
import type { Pipeline, Task, WorkProductDetail } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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
  const made = await ctx.request("POST", "/api/v1/agents/me/work-products", { typeKey: "battlecard", title: "Mem0 battlecard", fields: { competitor: "Mem0" } }, await keyOn(watcher, routine.id));
  expect(made.status, await made.clone().text()).toBe(201);
  const card = (await made.json()) as WorkProductDetail;
  const watching = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo")!;
  expect((await ctx.request("PATCH", `${base()}/tasks/${watching.id}`, { status: "done", resolution: "Watched." })).status).toBe(200);
  const drafting = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
  const writerKey = await keyOn(writer, drafting.id);
  expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Mem0 costs less.", note: "The first draft." }, writerKey)).status).toBe(200);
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
    const res = await move(card.id, { stageKey: "drafted" }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await detailOf(card.id)).stage?.key).toBe("drafted");
    const failed = await retained(`review:${review.id}:r1:fail`);
    expect(failed?.tags).toEqual(expect.arrayContaining(["review:fail", `check:${ruleKey}`]));
    expect(failed?.scopes).toEqual([["fn:battlecards"]]);
    const hits = await ctx.db.select().from(ruleHits).where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.kind, "check_failed")));
    expect(hits.map((hit) => ({ ruleKey: hit.ruleKey, businessFunctionId: hit.businessFunctionId }))).toEqual([{ ruleKey, businessFunctionId: functionId }]);
    // After the send-back, the reviewer marks its own task done.
    expect((await done(review.id, key)).status).toBe(200);
  });

  it("after a send-back with a failed check, the maker cannot move the work on until it writes a new version", async () => {
    const ruleKey = await aCheck("review");
    const { card, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: false, note: "The price has no source." }], key)).status).toBe(200);
    expect((await move(card.id, { stageKey: "drafted" }, key)).status).toBe(200);
    const rework = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
    const writerKey = await keyOn(writer, rework.id);
    // A done of the stage task and a move forward both need a new version.
    const doneFirst = await done(rework.id, writerKey);
    expect(doneFirst.status).toBe(422);
    const body = (await doneFirst.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("fix_not_written");
    expect(body.error.message).toContain("write_deliverable");
    expect((await move(card.id, { stageKey: "review" }, writerKey)).status).toBe(422);
    expect((await detailOf(card.id)).stage?.key).toBe("drafted");
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Mem0 costs less (pricing page).", note: "The fix." }, writerKey)).status).toBe(200);
    // The review task is still open, so the maker moves the card to Review.
    const moved = await move(card.id, { stageKey: "review" }, writerKey);
    expect(moved.status, await moved.clone().text()).toBe(200);
    expect((await detailOf(card.id)).stage?.key).toBe("review");
  });

  it("a done on the review task after the work comes back to its stage needs answers for the new version", async () => {
    const ruleKey = await aCheck("review");
    const { card, review, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: false, note: "The price has no source." }], key)).status).toBe(200);
    expect((await move(card.id, { stageKey: "drafted" }, key)).status).toBe(200);
    const rework = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
    const writerKey = await keyOn(writer, rework.id);
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Mem0 costs less (pricing page).", note: "The fix." }, writerKey)).status).toBe(200);
    expect((await move(card.id, { stageKey: "review" }, writerKey)).status).toBe(200);
    // The review task is still open, and the card is back in its stage. The old answer is for version 1.
    const again = await keyOn(analyst, review.id);
    const res = await done(review.id, again);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain(QUESTION);
    expect((await recordReview(card.id, [{ ruleKey, passed: true }], again)).status).toBe(200);
    expect((await done(review.id, again)).status).toBe(200);
  });

  it("a review inside the stage: after its own send-back the reviewer marks its task done, and the owner writes the fix first", async () => {
    const ruleKey = await aCheck("drafted");
    await ctx.services.trust.patch(companyId, watcher.id, { canAssignTasks: false });
    const routine = (await createTask(ctx, companyId, { title: "Watch the competitors", businessFunctionId: functionId, assignee: { kind: "agent", id: watcher.id } })) as Task;
    const card = (await (await ctx.request("POST", "/api/v1/agents/me/work-products", { typeKey: "battlecard", title: "Mem0 battlecard", fields: { competitor: "Mem0" } }, await keyOn(watcher, routine.id))).json()) as WorkProductDetail;
    const watching = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo")!;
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
    expect((await move(card.id, { stageKey: "drafted", note: "Cite the pricing page." }, key)).status).toBe(200);
    const reviewDone = await done(review.id, key);
    expect(reviewDone.status, await reviewDone.clone().text()).toBe(200);
    const rework = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
    const reworkKey = await keyOn(writer, rework.id);
    const early = await done(rework.id, reworkKey);
    expect(early.status).toBe(422);
    expect(((await early.json()) as { error: { code: string } }).error.code).toBe("fix_not_written");
  });

  it("after its own send-back, the reviewer's done cannot move the work on when a person moved it back with no new version", async () => {
    const ruleKey = await aCheck("review");
    const { card, review, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: false, note: "The price has no source." }], key)).status).toBe(200);
    expect((await move(card.id, { stageKey: "drafted" }, key)).status).toBe(200);
    const rework = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
    expect((await ctx.request("PATCH", `${base()}/tasks/${rework.id}`, { status: "cancelled" })).status).toBe(200);
    const back = await ctx.request("POST", `${base()}/work-products/${card.id}/move`, { stageKey: "review" });
    expect(back.status, await back.clone().text()).toBe(200);
    expect((await detailOf(card.id)).stage?.key).toBe("review");
    const res = await done(review.id, await keyOn(analyst, review.id));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("fix_not_written");
    expect((await detailOf(card.id)).stage?.key).toBe("review");
  });

  it("a send-back with a check that has no answer gives 422, and the work product stays", async () => {
    await aCheck("review");
    const { card, key } = await aCardInReview();
    const res = await move(card.id, { stageKey: "drafted", note: "Cite the pricing page." }, key);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain(QUESTION);
    expect((await detailOf(card.id)).stage?.key).toBe("review");
  });

  it("a send-back with every check passed and no note gives 422", async () => {
    const ruleKey = await aCheck("review");
    const { card, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: true }], key)).status).toBe(200);
    const res = await move(card.id, { stageKey: "drafted" }, key);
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

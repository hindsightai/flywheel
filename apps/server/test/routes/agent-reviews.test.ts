import { seedApproval } from "../support/decisions";
import { and, eq } from "drizzle-orm";
import { artifacts, businessFunctions, evidenceTypes, evidenceTypeVersions, finalStagePolicies, requestReviewObligations, ruleHits, tasks } from "@hindsightai/db";
import { manualPublicationEvidence, type Pipeline, type Task, type WorkProductDetail } from "@hindsightai/shared";
import { FIRST_TASK, aWrittenTask, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun, writeNextTask } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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
    { businessFunctionId: functionId, text: "Name the source of each claim.", reason: null, act: null, setting: null, source: "person", status: "active", stageKey, roleKey: null, checkQuestion: question },
    { kind: "user", id: ctx.operator.id },
  );
  return made.id;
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
  expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { baseRevisionId: null, operationId: crypto.randomUUID(), body: "Mem0 costs less.", note: "The first draft." }, writerKey)).status).toBe(200);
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

  it("a done after every check passed closes the review", async () => {
    const ruleKey = await aCheck("review");
    const { card, review, key } = await aCardInReview();
    const recorded = await recordReview(card.id, [{ ruleKey, passed: true }], key);
    expect(recorded.status, await recorded.clone().text()).toBe(200);
    const res = await done(review.id, key);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await json<Task>("GET", `/tasks/${review.id}`)).status).toBe("done");
  });

  it("a done after a failed check gives 422 and names the failed question", async () => {
    const ruleKey = await aCheck("review");
    const { card, review, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: false, note: "The price has no source." }], key)).status).toBe(200);
    const res = await done(review.id, key);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain(QUESTION);
  });

  it("a send-back with a failed check writes a check_failed hit and moves the work product back", async () => {
    const ruleKey = await aCheck("review");
    const { card, review, key } = await aCardInReview();
    expect((await recordReview(card.id, [{ ruleKey, passed: false, note: "The price has no source." }], key)).status).toBe(200);
    const res = await move(card.id, { stageKey: "drafted", task: REWORK }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await detailOf(card.id)).stage?.key).toBe("drafted");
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
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { baseRevisionId: card.deliverable!.revisions[0]!.id, operationId: crypto.randomUUID(), body: "Mem0 costs less (pricing page).", note: "The fix." }, writerKey)).status).toBe(200);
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
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { baseRevisionId: card.deliverable!.revisions[0]!.id, operationId: crypto.randomUUID(), body: "Mem0 costs less (pricing page).", note: "The fix." }, writerKey)).status).toBe(200);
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
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { baseRevisionId: null, operationId: crypto.randomUUID(), body: "Mem0 costs less.", note: "The first draft." }, writerKey)).status).toBe(200);
    const filed = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Review the draft", assigneeAgentId: analyst.id, workProductId: card.id }, writerKey);
    expect(filed.status, await filed.clone().text()).toBe(201);
    const review = (await filed.json()) as Task;
    expect(review).toMatchObject({ parentTaskId: drafting.id, returnMode: "record" });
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

  it("a call with no checks gives 400", async () => {
    const { card, key } = await aCardInReview();
    expect((await recordReview(card.id, [], key)).status).toBe(400);
  });

  it("a stage with no checks works as today", async () => {
    await aCheck("drafted");
    const { review, key } = await aCardInReview();
    const res = await done(review.id, key);
    expect(res.status, await res.clone().text()).toBe(200);
  });
});

it("resolves one editable product checkpoint for the stage owner and the chart task, and accepts a chart independently", async () => {
  const { card, review, key } = await aCardInReview();
  const support = await createTask(ctx, companyId, { title: "Prepare report charts", parentTaskId: review.id, returnMode: "record", assignee: { kind: "agent", id: writer.id } });
  const chartKey = await keyOn(writer, support.id);
  const ask = (id: string, headers: Record<string, string>, scope: unknown) =>
    ctx.request("POST", `/api/v1/agents/me/tasks/${id}/request-review`, {
      summary: "Please check the material.", scope,
      draft: { subject: "Review the report", body: "Please check the figures.", deliveryKey: crypto.randomUUID(), ...(Reflect.get(scope as object, "kind") === "product_checkpoint" ? { revisionId: card.deliverable!.revisions[0]!.id } : {}) },
    }, headers);
  const scope = { kind: "product_checkpoint", workProductId: card.id, stageId: card.stage!.id };
  const responses = await Promise.all([ask(review.id, key, scope), ask(support.id, chartKey, scope)]);
  const [first, second] = await Promise.all(responses.map(async res => {
    expect(res.status, await res.clone().text()).toBe(200);
    return res.json();
  }));
  expect(second.requestThreadId).toBe(first.requestThreadId);
  const thread = await json<{ subject: string }>("GET", `/mailbox/conversations/${first.requestThreadId}`);
  expect(thread.subject).toBe("Review the report");
  const holds = await ctx.db.select().from(requestReviewObligations).where(eq(requestReviewObligations.workProductId, card.id));
  expect(holds).toHaveLength(1);
  const target = await json<{target: { documentId: string }}>("GET", `/interactions/${holds[0]!.interactionId}/document-review`);
  expect(target.target.documentId).toBe(card.deliverable!.documentId);
  const artifactId = crypto.randomUUID();
  await ctx.db.insert(artifacts).values({ id: artifactId, companyId, kind: "text", title: "Chart caption", body: "Costs per month", taskId: support.id, producedByAgentId: writer.id });
  const asset = await ask(support.id, chartKey, { kind: "task_artifact", artifactId });
  expect(asset.status, await asset.clone().text()).toBe(200);
  expect((await asset.json()).requestThreadId).not.toBe(first.requestThreadId);
  await expect(ctx.services.interactions.requestFromAgent(companyId, writer.id, support.id, null, {
    title: "Approve the report", subject: { kind: "document", title: card.title, documentId: card.deliverable!.documentId, body: card.deliverable!.body, previousBody: null },
  }, { draft: { subject: "Review the report", body: "Please review.", deliveryKey: crypto.randomUUID() } })).rejects.toThrow(/product_checkpoint/);
  const accepted = await ctx.request("POST", `${base()}/mailbox/conversations/${first.requestThreadId}/act`, {
    action: "approve", attemptId: (await json<{ currentAttemptId: string }>("GET", `/mailbox/conversations/${first.requestThreadId}`)).currentAttemptId,
    deliveryKey: crypto.randomUUID(),
  });
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  const stale = await ask(review.id, key, scope);
  expect(stale.status).toBe(403);
  expect(await stale.json()).toMatchObject({ error: { code: "run_not_active" } });
  const late = await ask(support.id, chartKey, scope);
  expect(late.status, await late.clone().text()).toBe(200);
  expect(await late.json()).toMatchObject({ requestThreadId: first.requestThreadId, disposition: "already_closed" });

});

it("creates one new gate when an accepted plan changes the handoff destination and rejects the old tab", async () => {
  const { card, review, key } = await aCardInReview();
  const revisionId = card.deliverable!.revisions[0]!.id;
  const evidence = crypto.randomUUID();
  await ctx.db.insert(evidenceTypes).values({ id: evidence, companyId, businessFunctionId: functionId, key: "handoff" });
  const acceptPlan = async (version: number, destination: string) => {
    const versionId = crypto.randomUUID();
    await ctx.db.insert(evidenceTypeVersions).values({ id: versionId, companyId, evidenceTypeId: evidence,
      version, reason: "Owner chose the destination", definition: { ...manualPublicationEvidence,
        delivery: { operation: "manual_handoff", account: "Acme", destination } } });
    await ctx.db.insert(finalStagePolicies).values({ id: crypto.randomUUID(), companyId, typeId: card.type.id, stageId: card.stage!.id,
      evidenceVersionId: versionId, version });
    await ctx.db.update(businessFunctions).set({ planAcceptedRevisionId: crypto.randomUUID() }).where(eq(businessFunctions.id, functionId));
  };
  await acceptPlan(1, "Research desk");
  const ask = () => ctx.request("POST", `/api/v1/agents/me/tasks/${review.id}/request-review`, { summary: "Send the current report.",
    scope: { kind: "product_checkpoint", workProductId: card.id, stageId: card.stage!.id },
    draft: { subject: "Send report", body: "Check the report before handoff.", deliveryKey: crypto.randomUUID(), revisionId } }, key);
  const first = await ask();
  expect(first.status, await first.clone().text()).toBe(200);
  const old = (await first.json()).requestThreadId;
  const shown = await json<{ subject: string; interaction: { payload: { effect: { scope: { account: string; destination: string } } } } }>("GET", `/mailbox/conversations/${old}`);
  expect(shown.subject).toBe("Send report");
  expect(shown.interaction.payload.effect.scope).toMatchObject({ account: "Acme", destination: "Research desk" });
  const [original] = await ctx.db.select().from(requestReviewObligations).where(eq(requestReviewObligations.threadId, old));
  const path = `/interactions/${original!.interactionId}/document-review`;
  const { target } = await json<{ target: { attemptId: string; body: string } }>("GET", path);
  await acceptPlan(2, "Operations desk");
  const responses = await Promise.all([ask(), ask()]);
  const ids = await Promise.all(responses.map(async res => { expect(res.status, await res.clone().text()).toBe(200); return (await res.json()).requestThreadId; }));
  expect(new Set(ids).size).toBe(1);
  expect(ids[0]).not.toBe(old);
  expect(await json("GET", path)).toEqual({ target: null });
  const stale = await ctx.request("POST", base() + path, { revisionId, attemptId: target.attemptId, body: target.body,
    submissionId: crypto.randomUUID(), outcome: "approve", comments: [] });
  expect(stale.status).toBe(409);
});

it("keeps the checkpoint through a replacement task and denies unrelated teams and recipients", async () => {
  const { card, review, key } = await aCardInReview();
  const checkpoint = { kind: "product_checkpoint", workProductId: card.id, stageId: card.stage!.id };
  const ask = (id: string, headers: Record<string, string>) => ctx.request("POST", `/api/v1/agents/me/tasks/${id}/request-review`, {
    summary: "Review the report", scope: checkpoint, draft: { revisionId: card.deliverable!.revisions[0]!.id, subject: "Review", body: "Check the new report.", deliveryKey: crypto.randomUUID() },
  }, headers);
  const original = await ask(review.id, key);
  expect(original.status, await original.clone().text()).toBe(200);
  const threadId = (await original.json()).requestThreadId;
  const outsider = await hireAgent(ctx, companyId, { role: "engineer", name: "Outside agent" });
  await createTeam(ctx, companyId, { name: "Other team", slug: "other-team", agentIds: [outsider.id] });
  const outsideTask = await createTask(ctx, companyId, { title: "Other report", parentTaskId: review.id, assignee: { kind: "agent", id: outsider.id } });
  expect((await ask(outsideTask.id, await keyOn(outsider, outsideTask.id))).status).toBe(403);
  const support = await createTask(ctx, companyId, { title: "Private support", parentTaskId: review.id, assignee: { kind: "agent", id: writer.id } });
  await ctx.db.update(tasks).set({ conversationUserId: ctx.operator.id, conversationAgentId: writer.id }).where(eq(tasks.id, support.id));
  expect((await ask(support.id, await keyOn(writer, support.id))).status).toBe(403);
  const replacement = await createTask(ctx, companyId, { title: "Finish this review", businessFunctionId: functionId, workProductId: card.id, assignee: { kind: "agent", id: analyst.id } });
  await ctx.db.update(tasks).set({ workProductStageId: card.stage!.id }).where(eq(tasks.id, replacement.id));
  const cancel = await ctx.request("PATCH", base() + "/tasks/" + review.id, { status: "cancelled", resolution: "Reassigned the same checkpoint." });
  expect(cancel.status, await cancel.clone().text()).toBe(200);
  const next = await ask(replacement.id, await keyOn(analyst, replacement.id));
  expect(next.status, await next.clone().text()).toBe(200);
  expect((await next.json()).requestThreadId).toBe(threadId);
});

it.each([
  ["Which source?", "The source is the pricing page."],
  ["Make this more appropriate.", "Which audience should the comparison address?"],
])("returns the report checkpoint once after owner feedback: %s", async (ownerFeedback, answer) => {
  const { card, review, key } = await aCardInReview();
  const revisionId = card.deliverable!.revisions[0]!.id;
  const ask = (draft: Record<string, unknown>) => ctx.request("POST", `/api/v1/agents/me/tasks/${review.id}/request-review`, {
    summary: "Review this report.", scope: { kind: "product_checkpoint", workProductId: card.id, stageId: card.stage!.id },
    draft: { subject: "Review the report", body: answer, revisionId, ...draft },
  }, key);
  const first = await ask({ deliveryKey: crypto.randomUUID() });
  expect(first.status, await first.clone().text()).toBe(200);
  const { requestThreadId: threadId } = await first.json();
  const path = `/mailbox/conversations/${threadId}`;
  const { currentAttemptId: expectedAttemptId } = await json<{ currentAttemptId: string }>("GET", path);
  const reply = (attempt: string | null, body: string) => json<{messageId: string}>("POST", path + "/reply", {
    intent: attempt ? "feedback" : "question", ...(attempt && { shownRevisionId: revisionId }), body, expectedAttemptId: attempt, deliveryKey: crypto.randomUUID(),
  });
  const original = await reply(expectedAttemptId, ownerFeedback);
  const clarifying = ownerFeedback === "Make this more appropriate.";
  const latest = clarifying ? original : await reply(null, "Which page exactly?");
  const update = await ctx.request("POST", `/api/v1/agents/me/request-threads/${threadId}/messages`, {
    subject: "Review the report", body: "Done", deliveryKey: crypto.randomUUID(),
  }, key);
  expect(update.status).toBe(201);
  expect(await json("GET", path)).toMatchObject({ currentAttemptId: null, needsAction: false });
  const handback = { expectedAttemptId, threadId, deliveryKey: crypto.randomUUID(), expectedOwnerMessageId: latest.messageId };
  expect((await ask({ ...handback, expectedOwnerMessageId: clarifying ? crypto.randomUUID() : original.messageId })).status).toBe(409);
  for (const result of await Promise.all([ask(handback), ask(handback)])) expect(result.status, await result.clone().text()).toBe(200);
  const detail = await json<{messages: Array<{body: string; attempt?: {status: string}}>}>("GET", path);
  expect(detail.messages.filter(m => m.attempt?.status === "open")).toHaveLength(1);
  expect(detail.messages).toHaveLength(clarifying ? 4 : 5);
  expect(detail.messages.at(-1)).toMatchObject({ body: answer, attempt: { status: "open" } });
});

it("binds a legacy pasted report to its own canonical document before returning a checkpoint", async () => {
  const { card, review, key } = await aCardInReview();
  const oldBody = "The original report without a revision ID.";
  const threadId = await ctx.db.transaction(async tx => {
    const legacy = await seedApproval(ctx, tx, companyId, review.id, {
      title: "Review the report", subject: { kind: "document", documentId: null, title: card.title, body: oldBody, previousBody: null },
    }, { kind: "agent", id: analyst.id }, null);
    return (await ctx.services.interactions.publishExistingReviewWithin(tx, companyId, analyst.id, legacy, {
      subject: "Review the report", body: "Please review the pasted report.", deliveryKey: crypto.randomUUID(),
    }, {})).requestThreadId!;
  });
  const path = `/mailbox/conversations/${threadId}`;
  const { currentAttemptId: expectedAttemptId } = await json<{ currentAttemptId: string }>("GET", path);
  const { messageId: expectedOwnerMessageId } = await json<{messageId: string}>("POST", path + "/reply", {
    deliveryKey: crypto.randomUUID(), expectedAttemptId, body: "Please tighten the report.",
  });
  const returnReport = (revisionId: string) => ctx.request("POST", `/api/v1/agents/me/tasks/${review.id}/request-review`, {
    summary: "Approve this report.", scope: { kind: "product_checkpoint", workProductId: card.id, stageId: card.stage!.id },
    draft: { threadId, expectedAttemptId, expectedOwnerMessageId, revisionId, subject: "Review the report",
      body: "The shorter report is ready.", deliveryKey: crypto.randomUUID() },
  }, key);
  expect((await returnReport(card.deliverable!.revisions[0]!.id)).status).toBe(409);
  const baseline = await ctx.services.documents.revise(companyId, card.deliverable!.documentId, { baseRevisionId: card.deliverable!.revisions[0]!.id, body: oldBody }, { kind: "agent", id: analyst.id, runId: key["x-flywheel-run-id"] });
  const revised = await ctx.services.documents.revise(companyId, card.deliverable!.documentId, { baseRevisionId: baseline.currentRevision.id, body: "The shorter report." }, { kind: "agent", id: analyst.id, runId: key["x-flywheel-run-id"] });
  const returned = await returnReport(revised.currentRevision.id);
  expect(returned.status, await returned.clone().text()).toBe(200);
  const detail = await json<{messages: Array<{review?: { revisionId: string }}>}>("GET", path);
  expect(detail.messages.at(-1)?.review?.revisionId).toBe(revised.currentRevision.id);
});

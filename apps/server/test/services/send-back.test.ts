import { and, eq } from "drizzle-orm";
import { newId, agentWakeupRequests, functionMilestones, taskInteractions, tasks as tasksTable, workProducts } from "@hindsight-os/db";
import type { Task } from "@hindsight-os/shared";
import { writeTestDeliverable, shownRevision, boundAgent, createBusinessFunction, createCompany, createTeam, finishRun, hireAgent, stagesForType, startRun, aWorkProduct, aWrittenTask } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * A held work product comes back for a change. Spec 2026-11-03, rules 5 and 7.
 *
 * A battlecard goes Draft (Writer), Review (Analyst), Published. A rule holds the Analyst's done on the Review
 * task, because that done would send the card out. A person who sends it back moves the card to the Writer's
 * Draft stage. Draft opens a task for the Writer with the note, and the held Review task is cancelled. A person
 * who approves marks the Review task done, and the card goes out.
 */
let ctx: TestContext;
let companyId: string;
let writer: { id: string; apiKey: { token: string } };
let analyst: { id: string; apiKey: { token: string } };
let functionId: string;
let cardTypeId: string;
let stages: Map<string, string>;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })) as typeof writer;
  analyst = (await hireAgent(ctx, companyId, { name: "Analyst", title: "A", harness: { kind: "fake", config: {} } })) as typeof analyst;
  const teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", agentIds: [writer.id, analyst.id] })).id;
  const made = await createBusinessFunction(ctx, companyId, {
    teamId,
    name: "Battlecards",
    slug: "battlecards",
    traits: { reviewableOutput: true },
    deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }] }],
  });
  functionId = made.id;
  cardTypeId = made.deliverableTypes[0]!.id;
  stages = await stagesForType(ctx, companyId, cardTypeId, [
    { key: "draft", name: "Draft", ownerAgentId: writer.id },
    { key: "review", name: "Review", ownerAgentId: analyst.id },
    { key: "published", name: "Published" },
  ]);
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const holdEveryCard = () => ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
const taskOf = async (taskId: string) => (await (await ctx.request("GET", `${base()}/tasks/${taskId}`)).json()) as Task;
const wakesOn = (taskId: string) => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId));
const cardOf = async (workProductId: string) => (await ctx.db.select().from(workProducts).where(eq(workProducts.id, workProductId)))[0]!;
const openTaskIn = async (workProductId: string, stageKey: string) =>
  (await ctx.db.select().from(tasksTable).where(and(eq(tasksTable.workProductId, workProductId), eq(tasksTable.workProductStageId, stages.get(stageKey)!)))).find((row) => row.status !== "done" && row.status !== "cancelled") ?? null;

/** The agent marks its task done in a run. Answers the response and the run. */
async function doneBy(agent: { id: string; apiKey: { token: string } }, taskId: string): Promise<{ res: Response; runId: string }> {
  const run = await startRun(ctx, companyId, agent.id, taskId);
  const res = await ctx.request("PATCH", `${base()}/tasks/${taskId}`, { status: "done", resolution: "Done." }, boundAgent(agent.apiKey.token, run.id));
  return { res, runId: run.id };
}

/** A card the Writer drafted. It waits in Review on the Analyst's task. */
async function aCardInReview(): Promise<{ workProductId: string; reviewTaskId: string }> {
  const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Mem0", fields: { competitor: "Mem0" } });
  await writeTestDeliverable(ctx, companyId, workProduct.id);
  await aWrittenTask(ctx, companyId, workProduct.id, "review");
  const { res, runId } = await doneBy(writer, task!.id);
  expect(res.status, await res.clone().text()).toBe(200);
  await finishRun(ctx, runId);
  const review = await openTaskIn(workProduct.id, "review");
  return { workProductId: workProduct.id, reviewTaskId: review!.id };
}

/** The Analyst marks the Review task done in a run. The rule holds it. Answers the request and the run. */
async function heldByTheAnalyst(reviewTaskId: string): Promise<{ requestId: string; runId: string }> {
  const { res, runId } = await doneBy(analyst, reviewTaskId);
  expect(res.status).toBe(409);
  return { requestId: String((await res.json()).error.details.requestId), runId };
}

describe("the hold sits on the last task", () => {
  it("holds the Analyst's done on the Review task and keeps the card in Review, and holds no earlier task", async () => {
    await holdEveryCard();
    const { workProductId, reviewTaskId } = await aCardInReview();
    await heldByTheAnalyst(reviewTaskId);
    expect((await taskOf(reviewTaskId)).status).toBe("in_review");
    expect(await cardOf(workProductId)).toMatchObject({ stageId: stages.get("review"), sentOutAt: null });
  });
});

describe("the boss sends a held card back", () => {
  it("keeps the inbox change request with the work when the held task is replaced", async () => {
    await holdEveryCard();
    const { workProductId, reviewTaskId } = await aCardInReview();
    const { requestId, runId } = await heldByTheAnalyst(reviewTaskId);
    await finishRun(ctx, runId);
    const endpoint = base() + "/mailbox/conversations";
    const list = await (await ctx.request("GET", endpoint)).json();
    const path = endpoint + "/" + list.aliases["question:" + requestId];
    const thread = await (await ctx.request("GET", path)).json();
    expect(thread.currentAttemptId).toBeTruthy();
    const input = { intent: "request_changes", expectedAttemptId: thread.currentAttemptId, deliveryKey: newId(), body: "Show the complete comparison." };
    const sent = await ctx.request("POST", path + "/reply", input);
    expect(sent.status, await sent.clone().text()).toBe(200);
    const rework = await openTaskIn(workProductId, "draft");
    expect(rework?.description).toBe(input.body);
    const updated = await (await ctx.request("GET", path)).json();
    expect(updated).toMatchObject({ sourceTaskId: rework!.id, waitingReason: "request_changes", needsAction: false });
    expect(updated.messages.filter((message: { body: string }) => message.body.includes(input.body))).toHaveLength(1);
  });

  it("carries a neutral mixed message and inline owner edits across the replacement stage task", async () => {
    await holdEveryCard();
    const { workProductId, reviewTaskId } = await aCardInReview();
    const { requestId, runId } = await heldByTheAnalyst(reviewTaskId);
    await finishRun(ctx, runId);
    const endpoint = base() + "/mailbox/conversations";
    const list = await (await ctx.request("GET", endpoint)).json();
    const threadId = list.aliases["question:" + requestId];
    const path = endpoint + "/" + threadId;
    const { target } = await (await ctx.request("GET", base() + "/interactions/" + requestId + "/document-review")).json();
    const input = { intent: "feedback", expectedAttemptId: target.attemptId, shownRevisionId: target.revisionId, deliveryKey: newId(),
      body: "Where did the figure come from? Please update the comparison.", documentReview: { body: "Use the signed quote.",
        comments: [{ source: "draft", start: 8, end: 14, quote: "signed", prefix: "Use the ", suffix: " quote.", body: "Check its date." }] } };
    const sent = await ctx.request("POST", path + "/reply", input);
    expect(sent.status, await sent.clone().text()).toBe(200);
    const receipt = await sent.json();
    expect((await cardOf(workProductId)).stageId).toBe(stages.get("review"));
    const fresh = await (await ctx.request("GET", path)).json();
    expect(fresh.messages.at(-1)).toMatchObject({ body: input.body, document: { body: input.documentReview.body } });
    const started = await ctx.request("POST", "/api/v1/agents/me/request-threads/" + threadId + "/messages", {
      beginRework: true, subject: "Comparison", body: "I used the estimate. I will use the signed quote for the revision.",
      deliveryKey: newId(), expectedOwnerMessageId: receipt.messageId, expectedAttemptId: target.attemptId,
    }, { Authorization: "Bearer " + analyst.apiKey.token });
    expect(started.status, await started.clone().text()).toBe(201);
    const rework = await openTaskIn(workProductId, "draft");
    expect(rework).toMatchObject({ assigneeId: writer.id, description: input.body });
    const updated = await (await ctx.request("GET", path)).json();
    expect(updated).toMatchObject({ sourceTaskId: rework!.id, waitingReason: "request_changes" });
    expect(updated.messages.filter((m: { sender: { kind: string } }) => m.sender.kind === "user")).toHaveLength(1);
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, rework!.id)).id);
    const reviewed = await ctx.request("GET", "/api/v1/agents/me/document-reviews/" + requestId, undefined, key);
    expect(reviewed.status, await reviewed.clone().text()).toBe(200);
    expect(await reviewed.json()).toMatchObject({ body: input.documentReview.body, note: input.body, annotations: [{ quote: "signed" }] });
  });

  it("moves the card back to Draft, opens the Writer's task with the note, cancels the held task, and wakes the Writer", async () => {
    await holdEveryCard();
    const { workProductId, reviewTaskId } = await aCardInReview();
    const { requestId, runId } = await heldByTheAnalyst(reviewTaskId);
    await finishRun(ctx, runId);

    const res = await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Put the verdict first." });
    expect(res.status, await res.clone().text()).toBe(200);

    expect(await cardOf(workProductId)).toMatchObject({ stageId: stages.get("draft"), sentOutAt: null });
    expect((await taskOf(reviewTaskId)).status).toBe("cancelled");
    const rework = await openTaskIn(workProductId, "draft");
    expect(rework).toMatchObject({ assigneeKind: "agent", assigneeId: writer.id, title: "Change: Mem0", description: "Put the verdict first.", status: "todo", createdByKind: "user", createdById: ctx.operator.id });

    const wakes = (await wakesOn(rework!.id)).filter((w) => w.agentId === writer.id);
    expect(wakes.length).toBeGreaterThan(0);
    const commented = (await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, writer.id), eq(agentWakeupRequests.reason, "commented")))).filter((w) => "sentBack" in (w.payload ?? {}));
    expect(commented).toHaveLength(1);
    expect(commented[0]!.taskId).toBe(rework!.id);
    expect(commented[0]!.payload).toMatchObject({ sentBack: { interactionId: requestId, taskId: rework!.id, identifier: rework!.identifier, note: "Put the verdict first." } });
    // The Analyst reviewed the card. It does not rework it, so no wake for it.
    expect((await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, analyst.id), eq(agentWakeupRequests.reason, "commented"))))).toHaveLength(0);

    // Admission admits the Writer's wake, and the run's prompt carries the note.
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const prompt = ctx.fakeAdapter.calls.map((call) => call.prompt).find((text) => text.includes("## The boss sent a deliverable back"));
    expect(prompt).toContain("Put the verdict first.");
  });

  /** Part E: the Analyst wrote the task of Published before its done. Draft is far from Published, so the task goes. */
  it("the boss's change request cancels the task written for the next stage", async () => {
    await holdEveryCard();
    const { workProductId, reviewTaskId } = await aCardInReview();
    const written = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(
        tx,
        companyId,
        { title: "Publish the Mem0 card", description: "1. Publish the card.", status: "backlog", priority: 0, assignee: { kind: "agent", id: writer.id }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId },
        { kind: "agent", id: analyst.id },
        { workProduct: { id: workProductId, stageId: stages.get("published")! }, silentAssign: true, waitsForStage: true },
      ),
    );
    const { requestId } = await heldByTheAnalyst(reviewTaskId);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Put the verdict first." })).status).toBe(200);
    expect(await cardOf(workProductId)).toMatchObject({ stageId: stages.get("draft") });
    expect(await taskOf(written.id)).toMatchObject({ status: "cancelled", resolution: "The work went to Draft. This task is no longer needed." });
    expect(await wakesOn(written.id)).toHaveLength(0);
  });

  it("after the rework, a second review and an approval, the card goes out", async () => {
    await holdEveryCard();
    const { workProductId, reviewTaskId } = await aCardInReview();
    const { requestId } = await heldByTheAnalyst(reviewTaskId);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Put the verdict first." })).status).toBe(200);
    const rework = (await openTaskIn(workProductId, "draft"))!;
    await aWrittenTask(ctx, companyId, workProductId, "review");
    expect((await doneBy(writer, rework.id)).res.status).toBe(200);
    const second = (await openTaskIn(workProductId, "review"))!;
    expect(second.id).not.toBe(reviewTaskId);
    const again = await heldByTheAnalyst(second.id);
    expect((await ctx.request("POST", `${base()}/interactions/${again.requestId}/accept`, await shownRevision(ctx, again.requestId))).status).toBe(200);

    expect((await cardOf(workProductId)).sentOutAt).not.toBeNull();
  });
});

describe("the Analyst sends a held card back", () => {
  it("marks its task done, withdraws the request of the held done, and a late approve is refused", async () => {
    await holdEveryCard();
    const { workProductId, reviewTaskId } = await aCardInReview();
    const { requestId, runId } = await heldByTheAnalyst(reviewTaskId);
    const res = await ctx.request(
      "POST",
      `/api/v1/agents/me/work-products/${workProductId}/move`,
      { stageKey: "draft", note: "The verdict is at the end.", task: { title: "Draft the Mem0 card again", description: "Put the verdict first." } },
      boundAgent(analyst.apiKey.token, runId),
    );
    expect(res.status, await res.clone().text()).toBe(200);

    expect(await cardOf(workProductId)).toMatchObject({ stageId: stages.get("draft"), sentOutAt: null });
    expect(await taskOf(reviewTaskId)).toMatchObject({ status: "done", resolution: "Sent the work back to Draft. The verdict is at the end." });
    const [request] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, requestId));
    expect(request!.status).toBe("withdrawn");
    const waiting = (await (await ctx.request("GET", `${base()}/waiting`)).json()) as { groups: Array<{ questions: Array<{ id: string }>; rules: Array<{ id: string }> }> };
    expect(JSON.stringify(waiting)).not.toContain(requestId);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, await shownRevision(ctx, requestId))).status).toBe(409);
    expect(await cardOf(workProductId)).toMatchObject({ stageId: stages.get("draft"), sentOutAt: null });
    expect(await openTaskIn(workProductId, "draft")).toMatchObject({ title: "Draft the Mem0 card again", assigneeId: writer.id, status: "todo" });
  });
});

describe("the boss approves a held card", () => {
  it("marks the task done and sends the card out while publication still needs evidence", async () => {
    await holdEveryCard();
    const { workProductId, reviewTaskId } = await aCardInReview();
    const { requestId } = await heldByTheAnalyst(reviewTaskId);
    const res = await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, await shownRevision(ctx, requestId));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "accepted", delivery: "not_applicable" });
    expect((await taskOf(reviewTaskId)).status).toBe("done");
    expect(await cardOf(workProductId)).toMatchObject({ stageId: stages.get("published") });
    expect((await cardOf(workProductId)).sentOutAt).not.toBeNull();
    const milestones = await ctx.db.select().from(functionMilestones).where(and(eq(functionMilestones.businessFunctionId, functionId), eq(functionMilestones.key, "first_published")));
    expect(milestones).toHaveLength(0);
    expect((await wakesOn(reviewTaskId)).filter((w) => w.reason === "question_answered")).toHaveLength(0);

    // Five sweeps, two minutes apart. None of them makes a wake.
    for (let i = 1; i <= 5; i++) await ctx.services.interactions.retryDeliveries(new Date(Date.now() + i * 120_000));
    expect((await wakesOn(reviewTaskId)).filter((w) => w.reason === "question_answered")).toHaveLength(0);
  });

  it("an answer still owed a delivery on a closed task stops the sweep at once and makes no new wake", async () => {
    await holdEveryCard();
    const { reviewTaskId } = await aCardInReview();
    const { requestId } = await heldByTheAnalyst(reviewTaskId);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, await shownRevision(ctx, requestId))).status).toBe(200);
    // The state the live walk left: delivery pending, one attempt, the task done.
    await ctx.db.update(taskInteractions).set({ delivery: "pending", deliveryAttempts: 1, updatedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(taskInteractions.id, requestId));

    await ctx.services.interactions.retryDeliveries(new Date());
    await ctx.services.interactions.retryDeliveries(new Date(Date.now() + 120_000));
    expect((await wakesOn(reviewTaskId)).filter((w) => w.reason === "question_answered")).toHaveLength(0);
    const [row] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, requestId));
    expect(row).toMatchObject({ delivery: "not_applicable", deliveryAttempts: 2 });
  });
});

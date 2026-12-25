import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, agents as agentsTable, artifacts, requestReviewObligations, commitments, deliverableTypes, facts, measures, newId, pipelineStages, pipelineTransitions, runs, skills, taskBlockers, taskComments, taskInteractions, taskRelations, tasks, workProductCommissions, workProductActivity, workProducts } from "@hindsightai/db";
import type { Pipeline, Task, TaskDetail, WorkProductDetail, WorkProductList } from "@hindsightai/shared";
import { deliverableBase, FIRST_TASK, aWrittenNextTask, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, finishRun, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { RUN_ID_HEADER } from "../../src/auth/current-actor";
import { resumeWorkCapacityWaiters } from "../../src/services/work-capacity";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Spec 2026-11-03: an agent works a work product through its own door. A task has no type and no stage: the work
 * product carries both. The agent creates a work product, sends it back, chooses its next stage, reads it and edits
 * its fields. A task can be one more step of a work product. `in_review` by hand stays refused.
 */
type Agent = { id: string; apiKey: { token: string } };
let ctx: TestContext;
let companyId: string;
let watcher: Agent;
let writer: Agent;
let analyst: Agent;
let functionId: string;
let cardTypeId: string;
let stageIds: Map<string, string>;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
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
  const transitions = ordered.slice(0, -1).map((from, index) => ({ fromStageId: from.id, toStageId: ordered[index + 1]!.id }));
  await json<Pipeline>("PUT", `/pipelines/${made.id}/transitions`, { transitions });
  const teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", leadAgentId: analyst.id, agentIds: [watcher.id, writer.id, analyst.id] })).id;
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId,
    name: "Battlecards",
    slug: "battlecards",
    pipelineId: made.id,
    deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }, { name: "where-we-win", kind: "text", required: false }] }],
  });
  functionId = fn.id;
  cardTypeId = fn.deliverableTypes[0]!.id;
  // The type's own stages, as install gives the lifecycle type its pipeline.
  stageIds = await stagesForType(ctx, companyId, cardTypeId, [
    { key: "watched", name: "Watched", ownerAgentId: watcher.id },
    { key: "drafted", name: "Drafted", ownerAgentId: writer.id },
    { key: "review", name: "Review", ownerAgentId: analyst.id },
    { key: "published", name: "Published" },
  ]);
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;
const messageOf = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;

/** The setup work task on the Writer, and a run of the Writer on it. */
async function writerOnSetup(): Promise<{ setup: Task; key: Record<string, string> }> {
  const setup = (await createTask(ctx, companyId, { title: "Write the first card for each competitor", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } })) as Task;
  const run = await startRun(ctx, companyId, writer.id, setup.id);
  return { setup, key: boundAgent(writer.apiKey.token, run.id) };
}

/** The Writer's step on the Mem0 card, as a stage opens it. */
async function aCardTask(): Promise<Task> {
  return (await createTask(ctx, companyId, { title: "Drafted: Mem0", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } })) as Task;
}

describe("a task has no type", () => {
  it("refuses an agent's create_task with a deliverable type, and names create_work_product", async () => {
    const { key } = await writerOnSetup();
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Battlecard: Letta", deliverableTypeId: cardTypeId, fields: { competitor: "Letta" } }, key);
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toContain("create_work_product");
  });
});

/** The Watcher's run on its routine task, with no delegation claim. */
async function watcherOnItsRoutine(): Promise<{ task: Task; key: Record<string, string> }> {
  await ctx.services.trust.patch(companyId, watcher.id, { canAssignTasks: false });
  const task = (await createTask(ctx, companyId, { title: "Watch the competitors", businessFunctionId: functionId, assignee: { kind: "agent", id: watcher.id } })) as Task;
  return { task, key: boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, task.id)).id) };
}

const createCard = (key: Record<string, string>, competitor = "Mem0", task: Record<string, string> | null = FIRST_TASK) => ctx.request("POST", "/api/v1/agents/me/work-products", { typeKey: "battlecard", title: `${competitor} battlecard`, fields: { competitor }, functionId: null, typeId: null, task }, key);

/** A card in Review, with the Analyst's open review task, as the stages leave it. */
async function aCardInReview(): Promise<{ card: WorkProductDetail; review: Task }> {
  const { key } = await watcherOnItsRoutine();
  const card = (await (await createCard(key)).json()) as WorkProductDetail;
  // Done on the last open task of a stage moves the card on: Watched, then Drafted.
  for (let step = 0; step < 2; step++) {
    const now = (await (await ctx.request("GET", `${base()}/work-products/${card.id}`)).json()) as WorkProductDetail;
    const open = now.tasks.items.find((task) => task.status === "todo")!;
    await aWrittenNextTask(ctx, companyId, card.id);
    expect((await ctx.request("PATCH", `${base()}/tasks/${open.id}`, { status: "done", resolution: "Done." })).status).toBe(200);
  }
  const detail = (await (await ctx.request("GET", `${base()}/work-products/${card.id}`)).json()) as WorkProductDetail;
  expect(detail.stage?.key).toBe("review");
  const open = detail.tasks.items.find((task) => task.status === "todo" && task.assignee?.id === analyst.id)!;
  return { card: detail, review: (await json<Task>("GET", `/tasks/${open.id}`)) };
}

describe("create_work_product", () => {
  it("makes a work product with no delegation claim, in its first stage, with that stage's task", async () => {
    const { task, key } = await watcherOnItsRoutine();
    const res = await createCard(key);
    expect(res.status, await res.clone().text()).toBe(201);
    const card = (await res.json()) as WorkProductDetail;
    expect(card).toMatchObject({ title: "Mem0 battlecard", fields: { competitor: "Mem0" }, source: "agent", type: { id: cardTypeId, key: "battlecard" }, stage: { key: "watched", name: "Watched" } });
    expect(card.stages.map((stage) => [stage.name, stage.ownerAgentName])).toEqual([["Watched", "Watcher"], ["Drafted", "Writer"], ["Review", "Analyst"], ["Published", null]]);
    // The owner of the first stage gets the task that the creator wrote. Here that is the Watcher itself.
    expect(card.tasks.items).toEqual([expect.objectContaining({ title: FIRST_TASK.title, status: "todo", assignee: expect.objectContaining({ kind: "agent", id: watcher.id }) })]);
    const [first] = await ctx.db.select().from(tasks).where(eq(tasks.workProductId, card.id));
    expect(first).toMatchObject({ description: FIRST_TASK.description, createdByKind: "agent", createdById: watcher.id });
    const [created] = await ctx.db.select().from(workProductActivity).where(eq(workProductActivity.workProductId, card.id));
    expect(created).toMatchObject({ kind: "created", actorKind: "agent", actorId: watcher.id, taskId: task.id });
  });

  it("refuses a work product with no task, with the sentence that gives the first stage", async () => {
    const { key } = await watcherOnItsRoutine();
    const res = await createCard(key, "Mem0", null);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("The server created no work product. The call gave no title and description of the task of Watched.");
    expect(await ctx.db.select().from(workProducts).where(eq(workProducts.companyId, companyId))).toHaveLength(0);
  });

  it("answers the open work product with the same identity value, and makes no second one", async () => {
    const { key } = await watcherOnItsRoutine();
    const first = (await (await createCard(key)).json()) as WorkProductDetail;
    const again = await createCard(key);
    expect(again.status).toBe(200);
    expect(((await again.json()) as WorkProductDetail).id).toBe(first.id);
    expect((await createCard(key, "Zep")).status).toBe(201);
  });

  it("refuses a new work product while the cap is full, and answers the open one with the same identity", async () => {
    const { task, key } = await watcherOnItsRoutine();
    const first = (await (await createCard(key)).json()) as WorkProductDetail;
    await ctx.db.insert(commitments).values({ id: newId(), companyId, businessFunctionId: functionId, kind: "response_window", withinMinutes: 60, wipCap: 1 });
    expect((await createCard(key, "Zep")).status).toBe(201);
    // The first card is in its last stage and is not out, so it waits to go out.
    await ctx.db.update(workProducts).set({ stageId: stageIds.get("published")! }).where(eq(workProducts.id, first.id));
    const res = await createCard(key, "Letta");
    expect(res.status).toBe(409);
    const blockers = () => ctx.db.select().from(taskBlockers).where(eq(taskBlockers.taskId, task.id));
    const [wait] = await blockers();
    expect(wait).toMatchObject({ cause: "wip_cap", params: { waiting: 1, cap: 1, capacityFunctionId: functionId }, resolvedAt: null });
    expect(await json<Task>("GET", `/tasks/${task.id}`)).toMatchObject({ status: "in_progress", blockedReason: { code: "wip_cap" } });
    expect(((await res.json()) as { error: { code: string; message: string } }).error).toMatchObject({ code: "wip_cap", message: expect.stringContaining("Retry on this task") });
    expect((await createCard(key, "Letta")).status).toBe(409);
    expect((await createCard(key)).status).toBe(200);
    expect(await blockers()).toEqual([wait]);
    const dependency = await ctx.request("PUT", `/api/v1/agents/me/tasks/${task.id}/dependencies`, { blockedByTaskIds: [first.tasks.items[0]!.id] }, key);
    expect(dependency.status).toBe(409);
    expect(await dependency.json()).toMatchObject({ error: { code: "wip_cap" } });
    for (const [action, body] of [["checkout", {}], ["release", {}], ["schedule-wake", { delaySec: 60 }], ["block", { reason: "Capacity" }]] as const) {
      const attempt = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/${action}`, body, key);
      expect(attempt.status).toBe(409);
      expect(await attempt.json()).toMatchObject({ error: { code: "wip_cap" } });
    }
    expect(await ctx.services.agentApi.forceRelease(companyId, task.id, null, true)).toMatchObject({ assignee: { id: watcher.id }, blockedReason: { code: "wip_cap" } });
    expect(await ctx.services.agentApi.forceRelease(companyId, task.id, { kind: "user", id: ctx.operator.id }, true)).toMatchObject({ assignee: null, blockedReason: null });
    expect(await blockers()).toMatchObject([{ resolvedBy: "operator" }]);
  });

  it("keeps the original approval and creates its work product once after capacity returns", async () => {
    const { task, key } = await watcherOnItsRoutine();
    const first = (await (await createCard(key)).json()) as WorkProductDetail;
    await ctx.db.update(workProducts).set({ stageId: stageIds.get("published")! }).where(eq(workProducts.id, first.id));
    await ctx.db.insert(commitments).values({ id: newId(), companyId, businessFunctionId: functionId, kind: "response_window", withinMinutes: 60, wipCap: 1 });
    // Commissioning approvals also identify retries for types without an identity field.
    await ctx.db.update(deliverableTypes).set({ fields: [{ name: "competitor", kind: "text", required: true, identity: false, choice: false }] }).where(eq(deliverableTypes.id, cardTypeId));
    const approvalId = newId();
    await ctx.db.insert(taskInteractions).values({ id: approvalId, companyId, taskId: task.id, kind: "approve", status: "accepted", title: "Commission the Letta card", payload: {} });
    const createApproved = (commitmentApprovalId: string | undefined, headers = key) => ctx.request("POST", "/api/v1/agents/me/work-products", {
      typeId: cardTypeId, title: "Letta card", fields: { competitor: "Letta" }, task: FIRST_TASK, commitmentApprovalId,
    }, headers);
    expect((await createApproved(newId())).status).toBe(400);
    const refusedApproval = newId();
    await ctx.db.insert(taskInteractions).values({ id: refusedApproval, companyId, taskId: task.id, kind: "approve", status: "rejected", title: "Decline the idea", payload: {} });
    expect((await createApproved(refusedApproval)).status).toBe(400);
    expect((await createApproved(approvalId)).status).toBe(409);
    expect(await ctx.db.select().from(workProductCommissions)).toHaveLength(0);
    expect(await ctx.db.select().from(taskRelations)).toHaveLength(0);
    expect(await ctx.db.select().from(taskBlockers).where(eq(taskBlockers.taskId, task.id))).toMatchObject([
      { cause: "wip_cap", params: { commitmentApprovalId: approvalId, capacityFunctionId: functionId } },
    ]);
    await ctx.db.update(workProducts).set({ sentOutAt: new Date() }).where(eq(workProducts.id, first.id));
    expect((await createApproved(newId())).status).toBe(409);
    expect((await createApproved(approvalId)).status).toBe(409);
    await finishRun(ctx, key[RUN_ID_HEADER]!, { outcome: "blocked" });
    await resumeWorkCapacityWaiters(ctx.db, ctx.services.wakes);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id));
    const wake = wakes.find(row => row.status === "pending" && row.payload?.capacityFunctionId === functionId);
    expect(wake).toMatchObject({ agentId: watcher.id, taskId: task.id, payload: { commitmentApprovalId: approvalId } });
    const resumed = await ctx.runtime.runs.create(null, { companyId, agentId: watcher.id, taskId: task.id, wakeId: wake!.id, invocationSource: "continuation", harness: "fake" });
    await ctx.runtime.runs.start(resumed.id);
    const resumedKey = boundAgent(watcher.apiKey.token, resumed.id);
    expect((await createApproved(newId(), resumedKey)).status).toBe(409);
    const created = await createApproved(undefined, resumedKey);
    expect(created.status).toBe(201);
    const card = (await created.json()) as WorkProductDetail;
    expect((await createApproved(approvalId, resumedKey)).status).toBe(200);
    expect(await ctx.db.select().from(workProductCommissions)).toMatchObject([{ workProductId: card.id, approvalId }]);
    expect(await ctx.db.select().from(workProducts).where(eq(workProducts.id, card.id))).toMatchObject([{ createdByTaskId: task.id }]);
  });

  it("preserves a real blocker and leaves another assignee's task alone on a capacity refusal", async () => {
    const { task, key } = await watcherOnItsRoutine();
    const first = (await (await createCard(key)).json()) as WorkProductDetail;
    await ctx.db.update(workProducts).set({ stageId: stageIds.get("published")! }).where(eq(workProducts.id, first.id));
    await ctx.db.insert(commitments).values({ id: newId(), companyId, businessFunctionId: functionId, kind: "response_window", withinMinutes: 60, wipCap: 1 });
    const stageTask = first.tasks.items[0]!;
    const onStage = boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, stageTask.id)).id);
    expect((await createCard(onStage, "Letta")).status).toBe(409);
    expect(await ctx.db.select().from(taskBlockers).where(eq(taskBlockers.taskId, stageTask.id))).toHaveLength(0);
    await ctx.services.blockers.block(null, { companyId, taskId: task.id, cause: "dependency", params: {} });
    expect((await createCard(key, "Letta")).status).toBe(409);
    expect(await ctx.db.select().from(taskBlockers).where(eq(taskBlockers.taskId, task.id))).toMatchObject([{ cause: "dependency", resolvedAt: null }]);
    await ctx.services.blockers.clear(null, { companyId, taskId: task.id, resolvedBy: "operator" });
    await ctx.db.update(tasks).set({ assigneeId: writer.id }).where(eq(tasks.id, task.id));
    expect((await createCard(key, "Letta")).status).toBe(403);
    expect(await ctx.db.select().from(taskBlockers).where(eq(taskBlockers.taskId, task.id))).toMatchObject([{ cause: "dependency", resolvedBy: "operator" }]);
  });

  it("refuses a work product of a function of another team, and a type the function does not have", async () => {
    const outsider = (await hireAgent(ctx, companyId, { role: "engineer", name: "Outsider" })) as Agent;
    const otherTeam = (await createTeam(ctx, companyId, { name: "Other", slug: "other-team", leadAgentId: outsider.id, agentIds: [outsider.id] })).id;
    await createBusinessFunction(ctx, companyId, { teamId: otherTeam, name: "Other", slug: "other", deliverableTypes: [{ key: "note", label: "Note" }] });
    const task = (await createTask(ctx, companyId, { title: "Goal", assignee: { kind: "agent", id: outsider.id } })) as Task;
    const key = boundAgent(outsider.apiKey.token, (await startRun(ctx, companyId, outsider.id, task.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/work-products", { typeId: cardTypeId, title: "Letta battlecard", fields: { competitor: "Letta" } }, key);
    expect(res.status).toBe(403);
    const { key: watcherKey } = await watcherOnItsRoutine();
    const unknown = await ctx.request("POST", "/api/v1/agents/me/work-products", { typeKey: "brochure", title: "A brochure" }, watcherKey);
    expect(unknown.status).toBe(400);
    expect(await messageOf(unknown)).toBe("This function has no type brochure. Its types are battlecard.");
  });
});

describe("move_work_product", () => {
  it("sends a work product back to an earlier stage, with the task it gives and the note in the history", async () => {
    const { card, review } = await aCardInReview();
    const key = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, review.id)).id);
    const res = await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/move`, { stageKey: "Drafted", note: "Cite the pricing page.", stageId: null, task: { title: "Draft the Mem0 card again", description: "1. Cite the pricing page." } }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const moved = (await res.json()) as WorkProductDetail;
    expect(moved.stage?.key).toBe("drafted");
    expect(moved.activity[0]).toMatchObject({ kind: "sent_back", fromStage: { name: "Review" }, toStage: { name: "Drafted" }, note: "Cite the pricing page.", actor: expect.objectContaining({ kind: "agent", id: analyst.id }) });
    const rework = moved.tasks.items.filter((task) => task.assignee?.id === writer.id && task.status === "todo");
    expect(rework).toHaveLength(1);
    expect(await json<TaskDetail>("GET", `/tasks/${rework[0]!.id}`)).toMatchObject({ title: "Draft the Mem0 card again", description: "1. Cite the pricing page." });
  });

  it("attaches the documents of the given task to the task that the move opens, and answers with their size", async () => {
    const { card, review } = await aCardInReview();
    const key = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, review.id)).id);
    const guide = await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "style-guide", title: "Style guide", body: "a".repeat(300) }, { kind: "user", id: ctx.operator.id });
    const res = await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/move`, { stageKey: "drafted", note: "Cite the pricing page.", task: { title: "Draft the Mem0 card again", description: "1. Cite the pricing page.", documentIds: [guide.id] } }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const moved = (await res.json()) as WorkProductDetail & { attachedToTask: unknown };
    expect(moved.attachedToTask).toEqual({ count: 1 });
    const rework = moved.tasks.items.filter((task) => task.assignee?.id === writer.id && task.status === "todo");
    expect((await json<TaskDetail>("GET", `/tasks/${rework[0]!.id}`)).attachedDocuments).toEqual([expect.objectContaining({ id: guide.id, chars: 300, addedBy: { kind: "agent", id: analyst.id } })]);
  });

  it("refuses a send-back by an agent with no task, and the work product stays", async () => {
    const { card, review } = await aCardInReview();
    const key = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, review.id)).id);
    const res = await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/move`, { stageKey: "drafted", note: "Cite the pricing page." }, key);
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("The server did not move the work. Drafted has an owner and no task, and the call gave no title and description of a task.");
    expect(((await (await ctx.request("GET", `${base()}/work-products/${card.id}`)).json()) as WorkProductDetail).stage?.key).toBe("review");
  });

  it("sends a work product back to the owner of the stage it is in, after a review inside that stage", async () => {
    const { key: watcherKey } = await watcherOnItsRoutine();
    const card = (await (await createCard(watcherKey)).json()) as WorkProductDetail;
    const first = card.tasks.items.find((task) => task.status === "todo")!;
    await aWrittenNextTask(ctx, companyId, card.id);
    expect((await ctx.request("PATCH", `${base()}/tasks/${first.id}`, { status: "done", resolution: "Done." })).status).toBe(200);
    // In Drafted, the Writer files a review of its draft for the Analyst, in the same stage, and finishes its own task.
    const drafting = ((await (await ctx.request("GET", `${base()}/work-products/${card.id}`)).json()) as WorkProductDetail).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
    const writerKey = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, drafting.id)).id);
    const filed = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Review the draft", assigneeAgentId: analyst.id, workProductId: card.id, parentTaskId: null }, writerKey);
    expect(filed.status, await filed.clone().text()).toBe(201);
    const review = (await filed.json()) as Task;
    expect((await ctx.request("PATCH", `${base()}/tasks/${drafting.id}`, { status: "done", resolution: "Drafted." })).status).toBe(200);

    // The Analyst finds defects and sends it back to Drafted, the stage it is in.
    const analystKey = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, review.id)).id);
    const res = await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/move`, { stageKey: "drafted", note: "Fix the 4 defects in my comment.", task: { title: "Fix the draft", description: "1. Fix each defect in my comment." } }, analystKey);
    expect(res.status, await res.clone().text()).toBe(200);
    const moved = (await res.json()) as WorkProductDetail;
    expect(moved.stage?.key).toBe("drafted");
    expect(moved.activity[0]).toMatchObject({ kind: "sent_back", fromStage: { name: "Drafted" }, toStage: { name: "Drafted" }, note: "Fix the 4 defects in my comment." });
    const rework = moved.tasks.items.filter((task) => task.assignee?.id === writer.id && task.status === "todo");
    expect(rework).toHaveLength(1);
    expect(await json<TaskDetail>("GET", `/tasks/${rework[0]!.id}`)).toMatchObject({ title: "Fix the draft", description: "1. Fix each defect in my comment." });

    // The send-back closed the review task, and the work product waits for the Writer's fix.
    expect(await json<TaskDetail>("GET", `/tasks/${review.id}`)).toMatchObject({ status: "done", resolution: "Sent the work back to Drafted. Fix the 4 defects in my comment." });
    expect(((await (await ctx.request("GET", `${base()}/work-products/${card.id}`)).json()) as WorkProductDetail).stage?.key).toBe("drafted");

    // The owner of the stage cannot send it back to itself, and a move with no note is refused with the way to do it.
    const reworkKey = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, rework[0]!.id)).id);
    const again = await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/move`, { stageKey: "drafted" }, reworkKey);
    expect(again.status).toBe(409);
    expect(await messageOf(again)).toContain("To send it back to the owner of Drafted, move it to Drafted from your own open task of it, with a note");
  });

  it("refuses a move by an agent that owns no stage of it and holds no task of it, and names the owner", async () => {
    const { card } = await aCardInReview();
    const task = (await createTask(ctx, companyId, { title: "Watch", businessFunctionId: functionId, assignee: { kind: "agent", id: watcher.id } })) as Task;
    const key = boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, task.id)).id);
    const res = await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/move`, { stageKey: "drafted", note: "Redo it." }, key);
    expect(res.status).toBe(403);
    expect(await messageOf(res)).toBe("Review belongs to Analyst. Only Analyst, the team lead or an agent with an open task of it moves it.");
  });

  it("refuses a forward move along no transition, and names both stages", async () => {
    const { key } = await watcherOnItsRoutine();
    const card = (await (await createCard(key)).json()) as WorkProductDetail;
    const res = await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/move`, { stageKey: "published" }, key);
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("Watched cannot go straight to Published");
  });
});

describe("the agent's reads and edits of a work product", () => {
  it("lists the team's work products and reads one", async () => {
    const { key } = await watcherOnItsRoutine();
    const card = (await (await createCard(key)).json()) as WorkProductDetail;
    const list = (await (await ctx.request("GET", "/api/v1/agents/me/work-products?open=true", undefined, key)).json()) as WorkProductList;
    expect(list.items.map((item) => item.id)).toEqual([card.id]);
    const one = await ctx.request("GET", `/api/v1/agents/me/work-products/${card.id}`, undefined, key);
    expect(((await one.json()) as WorkProductDetail).stages).toHaveLength(4);
  });

  it("reads the description and the skill of each stage", async () => {
    const { key } = await watcherOnItsRoutine();
    const card = (await (await createCard(key)).json()) as WorkProductDetail;
    const skillId = newId();
    await ctx.db.insert(skills).values({ id: skillId, companyId, slug: "watching-a-source", name: "Watching a source", description: "Open this when you watch a source." });
    await ctx.db.update(pipelineStages).set({ description: "Each change has its source.", skillId }).where(eq(pipelineStages.id, card.stage!.id));
    const one = (await (await ctx.request("GET", `/api/v1/agents/me/work-products/${card.id}`, undefined, key)).json()) as WorkProductDetail;
    expect(one.stages.map((stage) => [stage.key, stage.description, stage.skillSlug])).toEqual([
      ["watched", "Each change has its source.", "watching-a-source"],
      ["drafted", "", null],
      ["review", "", null],
      ["published", "", null],
    ]);
  });

  it("merges new field values over the ones it holds, and refuses a new identity value", async () => {
    const { key } = await watcherOnItsRoutine();
    const card = (await (await createCard(key)).json()) as WorkProductDetail;
    const res = await ctx.request("PATCH", `/api/v1/agents/me/work-products/${card.id}`, { fields: { "where-we-win": "Recall across sessions." }, title: null }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as WorkProductDetail).fields).toEqual({ competitor: "Mem0", "where-we-win": "Recall across sessions." });
    const renamed = await ctx.request("PATCH", `/api/v1/agents/me/work-products/${card.id}`, { fields: { competitor: "Zep" } }, key);
    expect(renamed.status).toBe(400);
  });
});

describe("a task as one step of a work product", () => {
  it("adds a step for a teammate with no delegation claim, and refuses other work with none", async () => {
    await ctx.services.trust.patch(companyId, writer.id, { canAssignTasks: false });
    const { card } = await aCardInReview();
    const task = await aCardTask();
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Check the sources", assigneeAgentId: analyst.id, workProductId: card.id }, key);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(((await res.json()) as Task).workProductId).toBe(card.id);
    // Work no work product names is still delegation.
    const plain = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Check the pricing page", parentTaskId: task.id }, key);
    expect(plain.status).toBe(403);
  });

  /** Run five: Codex sends null for each optional field it does not set. Null means the field is not set. */
  it("takes null for each optional field as not set", async () => {
    const card = await createTask(ctx, companyId, { title: "Review the report", businessFunctionId: functionId, assignee: { kind: "agent", id: analyst.id } });
    const onCard = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, card.id)).id);
    const res = await ctx.request(
      "POST",
      "/api/v1/agents/me/tasks",
      { title: "Check the pricing page", description: null, priority: null, blockedByTaskIds: null, workProductId: null, assigneeAgentId: null, businessFunctionId: null, moves: null, parentTaskId: card.id, forStage: null, deliverableTypeId: null },
      onCard,
    );
    expect(res.status, await res.clone().text()).toBe(201);
    expect(((await res.json()) as Task).parentTaskId).toBe(card.id);
  });

  it("refuses forStage, and names stageKey and move_work_product", async () => {
    const { key } = await writerOnSetup();
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Correct the pricing copy", forStage: "Drafted" }, key);
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("create_task has no forStage. To write the task of the next stage, give workProductId and stageKey. To send a work product back to a stage, use move_work_product.");
  });
});

describe("create_task with stageKey writes the task of the next stage", () => {
  /** A card in Watched, made by the Watcher, and the Watcher's run on its routine task. */
  async function aCardInWatched(competitor = "Mem0"): Promise<{ card: WorkProductDetail; key: Record<string, string> }> {
    const { key } = await watcherOnItsRoutine();
    return { card: (await (await createCard(key, competitor)).json()) as WorkProductDetail, key };
  }
  const writeTask = (key: Record<string, string>, body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Draft the Mem0 card", description: "1. Read the fact sheet.", ...body }, key);

  it("creates the task of the next stage, for the stage owner, in backlog, with no parent and no wake", async () => {
    const { card, key } = await aCardInWatched();
    const res = await writeTask(key, { workProductId: card.id, stageKey: "drafted" });
    expect(res.status, await res.clone().text()).toBe(201);
    const written = (await res.json()) as Task;
    expect(written).toMatchObject({ status: "backlog", parentTaskId: null, workProductId: card.id, title: "Draft the Mem0 card", description: "1. Read the fact sheet.", assignee: expect.objectContaining({ kind: "agent", id: writer.id }) });
    const [row] = await ctx.db.select().from(tasks).where(eq(tasks.id, written.id));
    expect(row).toMatchObject({ waitsForStage: true, workProductStageId: stageIds.get("drafted"), skillId: null });
    expect(await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, written.id))).toEqual([]);
    expect(await ctx.db.select().from(runs).where(eq(runs.taskId, written.id))).toEqual([]);
    // The card stays in Watched. The written task does not start a stage.
    expect(((await (await ctx.request("GET", `${base()}/work-products/${card.id}`)).json()) as WorkProductDetail).stage?.key).toBe("watched");
  });

  it("refuses each stage the server does not accept", async () => {
    // Published, after Review, has no owner.
    const { card: inReview, review } = await aCardInReview();
    const analystKey = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, review.id)).id);
    const noOwner = await writeTask(analystKey, { workProductId: inReview.id, stageKey: "published" });
    expect(noOwner.status).toBe(400);
    expect(await messageOf(noOwner)).toBe("Published has no owner, so it takes no task.");

    const { card, key } = await aCardInWatched("Zep");
    const refusal = async (body: Record<string, unknown>) => {
      const res = await writeTask(key, body);
      expect(res.status).toBe(400);
      return messageOf(res);
    };
    expect(await refusal({ stageKey: "drafted" })).toBe("Give workProductId with stageKey.");
    expect(await refusal({ workProductId: card.id, stageKey: "nope" })).toBe("That work product has no stage nope. Its stages: watched, drafted, review, published.");
    expect(await refusal({ workProductId: card.id, stageKey: "review" })).toBe("Review is not the next stage of Watched. To send the work back, use move_work_product.");
    expect(await refusal({ workProductId: card.id, stageKey: "watched" })).toBe("Watched is not the next stage of Watched. To send the work back, use move_work_product.");

    // Watched gets a second next stage, so its owner chooses on done.
    const [drafted] = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.id, stageIds.get("drafted")!));
    await ctx.db.insert(pipelineTransitions).values({ companyId, pipelineId: drafted!.pipelineId, fromStageId: stageIds.get("watched")!, toStageId: stageIds.get("review")! });
    expect(await refusal({ workProductId: card.id, stageKey: "drafted" })).toBe("Watched has more than one next stage. Its owner chooses one when it is done.");


    // A work product that is out has no next stage.
    expect((await ctx.request("POST", `${base()}/work-products/${card.id}/stop`, { reason: "Not needed." })).status).toBe(200);
    expect(await refusal({ workProductId: card.id, stageKey: "drafted" })).toBe("That work product is out. It has no next stage.");
  });

  it("an agent with no delegation claim writes the task of the next stage", async () => {
    await ctx.services.trust.patch(companyId, watcher.id, { canAssignTasks: false });
    const { card, key } = await aCardInWatched();
    const res = await writeTask(key, { workProductId: card.id, stageKey: "drafted" });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await res.json()).toMatchObject({ status: "backlog", assignee: { kind: "agent", id: writer.id } });
  });

  it("refuses the done and the review request of an agent until the task of the next stage is written", async () => {
    const { card } = await aCardInWatched();
    const first = card.tasks.items.find((task) => task.status === "todo")!;
    const key = boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, first.id)).id);
    const sentence = `Drafted has an owner, Writer, and no task, so the work does not move to it. workProductId ${card.id}, stageKey "drafted".`;
    const done = await ctx.request("PATCH", `${base()}/tasks/${first.id}`, { status: "done", resolution: "Watched." }, key);
    expect(done.status).toBe(409);
    expect(((await done.json()) as { error: unknown }).error).toMatchObject({ code: "next_task_not_written", message: sentence, details: { workProductId: card.id, stageKey: "drafted", stageName: "Drafted" } });
    const review = await ctx.request("POST", `/api/v1/agents/me/tasks/${first.id}/request-review`, { summary: "The sources are listed." }, key);
    expect(review.status).toBe(409);
    expect(((await review.json()) as { error: unknown }).error).toMatchObject({ code: "next_task_not_written", message: sentence });
    // Nothing was written: the task did not go to review, and it has no comment and no request.
    const after = await json<TaskDetail>("GET", `/tasks/${first.id}`);
    expect(after.status).not.toBe("in_review");
    expect(await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, first.id))).toEqual([]);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, first.id))).toEqual([]);

    expect((await writeTask(key, { workProductId: card.id, stageKey: "drafted" })).status).toBe(201);
    const again = await ctx.request("PATCH", `${base()}/tasks/${first.id}`, { status: "done", resolution: "Watched." }, key);
    expect(again.status, await again.clone().text()).toBe(200);
    const moved = await json<WorkProductDetail>("GET", `/work-products/${card.id}`);
    expect(moved.stage?.key).toBe("drafted");
    expect(moved.tasks.items.filter((task) => task.status === "todo").map((task) => task.title)).toEqual(["Draft the Mem0 card"]);
  });

  it("refuses a second task for the same stage", async () => {
    const { card, key } = await aCardInWatched();
    const first = (await (await writeTask(key, { workProductId: card.id, stageKey: "drafted" })).json()) as Task;
    const again = await writeTask(key, { workProductId: card.id, stageKey: "Drafted" });
    expect(again.status).toBe(409);
    expect(await messageOf(again)).toBe(`The task of Drafted is written: ${first.identifier}. Change it with update_task.`);
  });

  it("names the assignee it is given", async () => {
    const { card, key } = await aCardInWatched();
    const res = await writeTask(key, { workProductId: card.id, stageKey: "drafted", assigneeAgentId: analyst.id });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(((await res.json()) as Task).assignee).toMatchObject({ kind: "agent", id: analyst.id });
  });

  /*
   * The create locks the work product row. A move that holds the lock first commits before the create reads the
   * stage. The create then sees the new stage and refuses. Without the lock, it would write a task for Drafted while
   * the card is already in Drafted, and nothing would start it.
   */
  it("locks the work product, so a done at the same time cannot leave the task in the current stage", async () => {
    const { card, key } = await aCardInWatched();
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let holding!: () => void;
    const held = new Promise<void>((resolve) => (holding = resolve));
    // The done of the Watched task: it locks the card and moves it to Drafted in its own transaction.
    const done = ctx.db.transaction(async (tx) => {
      await ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: card.id, toStageKey: "drafted", by: { kind: "agent", id: watcher.id }, note: null, taskId: null, task: { title: "Draft the Mem0 card", description: "1. Read the fact sheet." } });
      holding();
      await released;
    });
    await held;
    const create = writeTask(key, { workProductId: card.id, stageKey: "drafted" });
    const early = await Promise.race([create.then(() => "answered"), new Promise<string>((resolve) => setTimeout(() => resolve("waited"), 500))]);
    release();
    await done;
    expect(early).toBe("waited");
    const res = await create;
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("Drafted is not the next stage of Drafted. To send the work back, use move_work_product.");
    const backlog = await ctx.db.select().from(tasks).where(and(eq(tasks.workProductId, card.id), eq(tasks.status, "backlog")));
    expect(backlog).toEqual([]);
  });
});

/** Part E: a written task waits until the work product enters its stage. Nothing starts it before that. */
describe("a written task waits until its stage", () => {
  const WAITS = "This task waits until the work product reaches Drafted.";
  /** A card in Watched, and the task of Drafted that the Watcher wrote for the Writer. */
  async function aWrittenTask(): Promise<{ card: WorkProductDetail; written: Task; key: Record<string, string> }> {
    const { key } = await watcherOnItsRoutine();
    const card = (await (await createCard(key)).json()) as WorkProductDetail;
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Draft the Mem0 card", description: "1. Read the fact sheet.", workProductId: card.id, stageKey: "drafted" }, key);
    expect(res.status, await res.clone().text()).toBe(201);
    return { card, written: (await res.json()) as Task, key };
  }
  const wakesOf = (taskId: string) => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId));
  const runsOf = (taskId: string) => ctx.db.select().from(runs).where(eq(runs.taskId, taskId));
  const statusOf = async (taskId: string) => (await ctx.db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId)))[0]?.status;

  it("admission drops a wake of a waiting task: a comment, a mention and a reassign create no run", async () => {
    const { written } = await aWrittenTask();
    const [analystRow] = await ctx.db.select({ slug: agentsTable.slug }).from(agentsTable).where(eq(agentsTable.id, analyst.id));
    expect((await ctx.request("POST", `${base()}/tasks/${written.id}/comments`, { body: "Use the pricing page." })).status).toBe(201);
    expect((await ctx.request("POST", `${base()}/tasks/${written.id}/comments`, { body: `@${analystRow!.slug} read this too.` })).status).toBe(201);
    expect((await ctx.request("PATCH", `${base()}/tasks/${written.id}`, { assignee: { kind: "agent", id: analyst.id } })).status).toBe(200);
    const wakes = await wakesOf(written.id);
    expect(wakes.map((wake) => wake.reason).sort()).toEqual(["commented", "commented", "mentioned", "reassigned"]);
    await ctx.runtime.tick();
    expect(await runsOf(written.id)).toEqual([]);
    // Two wakes of one agent on one task merge into one. The wake service drops a mention before admission. Admission drops the rest for the wait.
    const after = await wakesOf(written.id);
    expect(after.filter((wake) => wake.status !== "coalesced").map((wake) => [wake.reason, wake.status, wake.refusedCode]).sort()).toEqual([
      ["commented", "refused", "task_waits_for_stage"],
      ["mentioned", "refused", "mention_only"],
      ["reassigned", "refused", "task_waits_for_stage"],
    ]);
    expect(await statusOf(written.id)).toBe("backlog");
  });

  it("admission drops the wake when the last blocker of a waiting task closes", async () => {
    const { key } = await watcherOnItsRoutine();
    const card = (await (await createCard(key)).json()) as WorkProductDetail;
    const blocker = (await createTask(ctx, companyId, { title: "Find the pricing page", businessFunctionId: functionId, assignee: { kind: "agent", id: analyst.id } })) as Task;
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Draft the Mem0 card", workProductId: card.id, stageKey: "drafted", blockedByTaskIds: [blocker.id] }, key);
    expect(res.status, await res.clone().text()).toBe(201);
    const written = (await res.json()) as Task;
    expect((await ctx.request("PATCH", `${base()}/tasks/${blocker.id}`, { status: "done", resolution: "Found." })).status).toBe(200);
    await ctx.runtime.tick();
    expect(await runsOf(written.id)).toEqual([]);
    expect((await wakesOf(written.id)).every((wake) => wake.status === "refused" && wake.refusedCode === "task_waits_for_stage")).toBe(true);
    expect(await statusOf(written.id)).toBe("backlog");
  });

  it("checkout refuses a waiting task", async () => {
    const { written } = await aWrittenTask();
    // The Writer runs on another task. A run on the written task itself would start it.
    const { key: writerKey } = await writerOnSetup();
    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${written.id}/checkout`, {}, writerKey);
    expect(res.status).toBe(409);
    expect(await messageOf(res)).toBe(WAITS);
    expect(await statusOf(written.id)).toBe("backlog");
  });

  it("update_task refuses todo or in_progress on a waiting task", async () => {
    const { written, key } = await aWrittenTask();
    for (const status of ["todo", "in_progress"]) {
      const res = await ctx.request("PATCH", `${base()}/tasks/${written.id}`, { status }, key);
      expect(res.status).toBe(409);
      expect(await messageOf(res)).toBe(WAITS);
    }
    // The agent still changes the steps it wrote.
    const edit = await ctx.request("PATCH", `${base()}/tasks/${written.id}`, { description: "1. Read the fact sheet.\n2. Cite the pricing page." }, key);
    expect(edit.status, await edit.clone().text()).toBe(200);
    expect(await statusOf(written.id)).toBe("backlog");
  });

  it("the boss's change refuses todo or in_progress, and keeps the title, the description, the assignee and a cancel", async () => {
    const { written } = await aWrittenTask();
    for (const status of ["todo", "in_progress"]) {
      const res = await ctx.request("PATCH", `${base()}/tasks/${written.id}`, { status });
      expect(res.status).toBe(409);
      expect(await messageOf(res)).toBe(WAITS);
    }
    const edit = await ctx.request("PATCH", `${base()}/tasks/${written.id}`, { title: "Draft the Mem0 card again", description: "1. Start over.", assignee: { kind: "agent", id: analyst.id } });
    expect(edit.status, await edit.clone().text()).toBe(200);
    expect((await edit.json()) as Task).toMatchObject({ status: "backlog", title: "Draft the Mem0 card again", description: "1. Start over.", assignee: expect.objectContaining({ id: analyst.id }) });
    const cancel = await ctx.request("PATCH", `${base()}/tasks/${written.id}`, { status: "cancelled" });
    expect(cancel.status, await cancel.clone().text()).toBe(200);
    expect(await statusOf(written.id)).toBe("cancelled");
  });

  it("a backlog task with no mark does not wait", async () => {
    const task = (await createTask(ctx, companyId, { title: "Draft the Zep card", status: "backlog", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } })) as Task;
    const { key: writerKey } = await writerOnSetup();
    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/checkout`, {}, writerKey);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await statusOf(task.id)).toBe("in_progress");
  });

  it("an agent whose only open task waits cannot move the work product", async () => {
    const { card } = await aWrittenTask();
    // The Writer owns Drafted, but the card is in Watched. Its only task of the card is the written one.
    // The Writer runs on another task. A run on the written task itself would start it.
    const { key: writerKey } = await writerOnSetup();
    const res = await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/move`, { stageKey: "drafted", note: "Ready." }, writerKey);
    expect(res.status).toBe(403);
    expect(((await (await ctx.request("GET", `${base()}/work-products/${card.id}`)).json()) as WorkProductDetail).stage?.key).toBe("watched");
  });
});

describe("what hangs on the work product of the task", () => {
  it("hand_over and record_reading take the work product of the task when the agent names none", async () => {
    const { card, review } = await aCardInReview();
    const key = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, review.id)).id);
    const handed = await ctx.request("POST", "/api/v1/agents/me/artifacts", { baseRevisionId: null, operationId: newId(), title: "Mem0 battlecard", body: "Where we win: recall." }, key);
    expect(handed.status, await handed.clone().text()).toBe(201);
    const [artifact] = await ctx.db.select().from(artifacts).where(eq(artifacts.id, ((await handed.json()) as { id: string }).id));
    expect(artifact?.workProductId).toBe(card.id);

    await ctx.db.insert(measures).values({ id: newId(), companyId, businessFunctionId: functionId, key: "card-views", name: "Card views", source: "agent" });
    const read = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "card-views", value: 12, taskId: review.id, readAt: new Date().toISOString() }, key);
    expect(read.status, await read.clone().text()).toBe(201);
    const [fact] = await ctx.db.select().from(facts).where(eq(facts.id, ((await read.json()) as { id: string }).id));
    expect(fact?.workProductId).toBe(card.id);
  });
});

describe("in_review set by hand", () => {
  it("is refused for an agent, with the sentence that names the right way", async () => {
    const task = (await createTask(ctx, companyId, { title: "Check the pages", businessFunctionId: functionId, assignee: { kind: "agent", id: watcher.id } })) as Task;
    const key = boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, task.id)).id);
    const res = await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { status: "in_review" }, key);
    expect(res.status).toBe(409);
    expect(await messageOf(res)).toBe("Setting in_review by hand wakes no reviewer. To ask the boss to review this task, use request_review.");
  });

  it("says the same for a task outside a function", async () => {
    const task = (await createTask(ctx, companyId, { title: "Loose work", assignee: { kind: "agent", id: watcher.id } })) as Task;
    const key = boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, task.id)).id);
    const res = await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { status: "in_review" }, key);
    expect(res.status).toBe(409);
    expect(await messageOf(res)).toBe("Setting in_review by hand wakes no reviewer. To ask the boss to review this task, use request_review.");
  });
});

/**
 * Spec 2026-11-03, change A: a work product owns one document, its deliverable. Each stage writes its result into
 * it as a new revision. The work product page reads the versions from it.
 */
describe("the deliverable document", () => {
  type DeliverableRead = { workProductId: string; workProductTitle: string; deliverable: WorkProductDetail["deliverable"] };
  const write = (key: Record<string, string>, body: Record<string, unknown>) => ctx.request("PUT", "/api/v1/agents/me/deliverable", body, key);
  const keyOn = async (agent: Agent, taskId: string) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, taskId)).id);

  it("binds a companion to the active stage task while keeping its primary as the default", async () => {
    const { card, review } = await aCardInReview();
    await ctx.db.update(tasks).set({ status: "in_progress" }).where(eq(tasks.id, review.id));
    const key = await keyOn(analyst, review.id);
    await ctx.db.update(deliverableTypes).set({ fields: [], completedBy: "internal_assignment" }).where(eq(deliverableTypes.id, cardTypeId));
    const create = { additionalResult: true, title: "Supporting detail", body: "Figures", note: "Draft", operationId: newId(), baseRevisionId: null };
    const companion = await write(key, create);
    expect(companion.status, await companion.clone().text()).toBe(200);
    const { workProductId, bodyRevisionId } = await companion.json();
    expect(workProductId).not.toBe(card.id);
    const primary = await ctx.request("GET", "/api/v1/agents/me/deliverable", undefined, key);
    expect(await primary.json()).toMatchObject({ workProductId: card.id });
    const other = await createTask(ctx, companyId, { title: "Other work", businessFunctionId: functionId, assignee: { kind: "agent", id: analyst.id } });
    const read = (headers: Record<string, string>) => ctx.request("GET", "/api/v1/agents/me/deliverable?workProductId=" + workProductId, undefined, headers);
    const otherKey = await keyOn(analyst, other.id);
    expect((await read(otherKey)).status).toBe(200);
    const outsider = await hireAgent(ctx, companyId, { role: "engineer", name: "Outsider" });
    const unrelated = await createTask(ctx, companyId, { title: "Outside", assignee: { kind: "agent", id: outsider.id } });
    expect((await read(await keyOn(outsider, unrelated.id))).status).toBe(404);
    const update = { workProductId, body: "More figures", note: "Edit", operationId: newId(), baseRevisionId: bodyRevisionId };
    expect((await write(otherKey, update)).status).toBe(409);
    expect((await write(key, update)).status).toBe(200);
    await ctx.db.update(tasks).set({ status: "done" }).where(eq(tasks.id, review.id));
    const stale = await write(key, create);
    expect(stale.status).toBe(403);
    expect((await stale.json()).error.code).toBe("run_not_active");
  });

  it("rejects a stale Monday draft after the owner submits Friday", async () => {
    const { card, review } = await aCardInReview();
    let key = await keyOn(analyst, review.id);
    const monday = "Send the report Monday.";
    const first = { body: monday, note: "Draft", baseRevisionId: null, operationId: newId() };
    const create = await write(key, first);
    expect(create.status, await create.clone().text()).toBe(200);
    const { revisions: [revision] } = (await create.json()).deliverable;
    const request = await ctx.request("POST", `/api/v1/agents/me/tasks/${review.id}/request-review`, {
      summary: "Review the card", scope: { kind: "product_checkpoint", workProductId: card.id, stageId: card.stage!.id },
      draft: { subject: "Review the card", body: "Please review.", deliveryKey: newId(), revisionId: revision.id },
    }, key);
    expect(request.status, await request.clone().text()).toBe(200);
    const [obligation] = await ctx.db.select().from(requestReviewObligations).where(eq(requestReviewObligations.workProductId, card.id));
    const path = `${base()}/interactions/${obligation!.interactionId}/document-review`;
    const { target } = await (await ctx.request("GET", path)).json();
    const submissionId = newId();
    const friday = "Send the report Friday.";
    const submitted = await ctx.request("POST", path, { submissionId, attemptId: target.attemptId, revisionId: target.revisionId, outcome: "request_revision", body: friday, comments: [] });
    expect(submitted.status, await submitted.clone().text()).toBe(200);
    expect((await write(key, first)).status).toBe(403);
    const rework = await createTask(ctx, companyId, { title: "Check the updated figures", workProductId: card.id,
      businessFunctionId: functionId, assignee: { kind: "agent", id: analyst.id } });
    key = await keyOn(analyst, rework.id);
    const stale = await write(key, { baseRevisionId: revision.id, operationId: newId(), body: monday + " Chart attached.", note: "Chart" });
    expect(stale.status, await stale.clone().text()).toBe(409);
    const current = (await ctx.services.workProducts.get(companyId, card.id)).deliverable!;
    expect(current.body).toBe(friday);
    expect(await stale.json()).toMatchObject({ error: { details: { currentRevisionId: current.revisions[0]!.id, reviewSubmissionId: submissionId } } });
    const replay = await write(key, first);
    expect(await replay.json()).toMatchObject({ deliverable: { body: monday } });
    expect((await write(key, { ...first, body: friday })).status).toBe(409);
    const corrected = await write(key, { baseRevisionId: current.revisions[0]!.id, operationId: newId(), body: friday + " Chart attached.", note: "Chart" });
    expect(await corrected.json()).toMatchObject({ deliverable: { body: friday + " Chart attached." } });
  });

  it("allows one of two first writers and requires an explicit base on later edits", async () => {
    const { review } = await aCardInReview();
    const key = await keyOn(analyst, review.id);
    const creates = await Promise.all(["One", "Two"].map(body => write(key, { baseRevisionId: null, operationId: newId(), body, note: "Draft" })));
    expect(creates.map(res => res.status).sort()).toEqual([200, 409]);
    expect((await write(key, { body: "Legacy client", note: "Replace" })).status).toBe(428);
    const read = await (await ctx.request("GET", "/api/v1/agents/me/deliverable", undefined, key)).json();
    expect(read.currentRevisionId).toBe(read.deliverable.revisions[0].id);
    expect(read.deliverable.revisions).toHaveLength(1);
    const ownerUrl = `${base()}/documents/${read.deliverable.documentId}`;
    expect((await ctx.request("PUT", ownerUrl, { body: "Legacy owner edit" })).status).toBe(428);
    expect((await ctx.request("PUT", ownerUrl, { baseRevisionId: newId(), body: "Stale owner edit" })).status).toBe(409);
    expect((await ctx.request("PUT", ownerUrl, { baseRevisionId: read.currentRevisionId, body: "Owner edit" })).status).toBe(200);
  });

  it("is null before the first write, is created on the first write, and each write is a new revision in order", async () => {
    const { card, review } = await aCardInReview();
    const key = await keyOn(analyst, review.id);
    const before = (await (await ctx.request("GET", "/api/v1/agents/me/deliverable", undefined, key)).json()) as DeliverableRead;
    expect(before).toEqual({ workProductId: card.id, workProductTitle: "Mem0 battlecard", currentRevisionId: null, bodyRevisionId: null, deliverable: null });

    const first = await write(key, { ...await deliverableBase(ctx, key), body: "Version one.", note: "Wrote the first version." });
    expect(first.status, await first.clone().text()).toBe(200);
    const second = (await (await write(key, { ...await deliverableBase(ctx, key), body: "Version two.", note: "Tightened the opening." })).json()) as DeliverableRead;
    expect(second.deliverable).toMatchObject({ title: "Mem0 battlecard", body: "Version two.", format: "markdown" });
    expect(second.deliverable!.revisions.map((revision) => [revision.number, revision.note, revision.taskId, revision.author?.name])).toEqual([
      [2, "Tightened the opening.", review.id, "Analyst"],
      [1, "Wrote the first version.", review.id, "Analyst"],
    ]);

    // The same text again writes no revision.
    const same = (await (await write(key, { ...await deliverableBase(ctx, key), body: "Version two.", note: "Again." })).json()) as DeliverableRead;
    expect(same.deliverable!.revisions).toHaveLength(2);

    // An older version reads by its number, at the agent door and at the company door.
    const old = (await (await ctx.request("GET", "/api/v1/agents/me/deliverable?revision=1", undefined, key)).json()) as DeliverableRead;
    expect(old.deliverable?.body).toBe("Version one.");
    const revision = await json<{ body: string; taskId: string | null }>("GET", `/documents/${second.deliverable!.documentId}/revisions/1`);
    expect(revision).toMatchObject({ body: "Version one.", taskId: review.id });
  });

  it("is in the work product detail with its current body and its revisions, newest first", async () => {
    const { card, review } = await aCardInReview();
    const key = await keyOn(analyst, review.id);
    await write(key, { ...await deliverableBase(ctx, key), body: "First.", note: "First version." });
    await write(key, { ...await deliverableBase(ctx, key), body: "Second.", note: "Second version." });
    const detail = await json<WorkProductDetail>("GET", `/work-products/${card.id}`);
    expect(detail.deliverable).toEqual({
      documentId: expect.any(String),
      title: "Mem0 battlecard",
      body: "Second.",
      format: "markdown",
      revisions: [
        { id: expect.any(String), number: 2, createdAt: expect.any(String), author: { kind: "agent", id: analyst.id, name: "Analyst" }, taskId: review.id, note: "Second version.", mediaArtifactId: null, sameFileAs: null },
        { id: expect.any(String), number: 1, createdAt: expect.any(String), author: { kind: "agent", id: analyst.id, name: "Analyst" }, taskId: review.id, note: "First version.", mediaArtifactId: null, sameFileAs: null },
      ],
    });
    const before = await json<WorkProductDetail>("GET", `/work-products/${(await (await createCard((await watcherOnItsRoutine()).key, "Zep")).json() as WorkProductDetail).id}`);
    expect(before.deliverable).toBeNull();
  });

  it("lets the stage owner, an agent with an open task of it and the lead write, and refuses anybody else", async () => {
    const { card, review } = await aCardInReview();
    // The Writer's drafting task is done, so the Writer holds no open task of the card and does not own Review.
    const writerTask = (await createTask(ctx, companyId, { title: "Other work", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } })) as Task;
    const writerKey = await keyOn(writer, writerTask.id);
    const refused = await write(writerKey, { workProductId: card.id, body: "Mine.", note: "Changed it." });
    expect(refused.status).toBe(403);
    expect(await messageOf(refused)).toBe("Review belongs to Analyst. Only Analyst, the team lead or an agent with an open task of it writes its deliverable.");

    // The stage owner writes.
    expect((await write(await keyOn(analyst, review.id), { baseRevisionId: null, operationId: newId(), body: "Owner.", note: "Owner wrote it." })).status).toBe(200);

    // An open task of the card lets the Writer write.
    const step = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Fix the pricing line", assigneeAgentId: writer.id, workProductId: card.id }, await keyOn(analyst, review.id));
    expect(step.status, await step.clone().text()).toBe(201);
    expect((await write(writerKey, { workProductId: card.id, ...await deliverableBase(ctx, writerKey, card.id), body: "Step.", note: "Fixed the pricing line." })).status).toBe(200);

    // The lead writes a card in a stage it does not own, on a task that is not the card's.
    const zep = (await (await createCard((await watcherOnItsRoutine()).key, "Zep")).json()) as WorkProductDetail;
    expect(zep.stage?.key).toBe("watched");
    const leadTask = (await createTask(ctx, companyId, { title: "Lead work", businessFunctionId: functionId, assignee: { kind: "agent", id: analyst.id } })) as Task;
    expect((await write(await keyOn(analyst, leadTask.id), { workProductId: zep.id, baseRevisionId: null, operationId: newId(), body: "Lead.", note: "The lead wrote it." })).status).toBe(200);
  });

  it("asks for a work product when the task has none, and refuses the deliverable through upsert_document", async () => {
    const { key } = await writerOnSetup();
    const res = await write(key, { body: "Text.", note: "A note." });
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toContain("workProductId");
    const { card, review } = await aCardInReview();
    const upsert = await ctx.request("POST", "/api/v1/agents/me/documents", { ownerKind: "work_product", ownerId: card.id, key: "deliverable", title: "Card", body: "Text." }, await keyOn(analyst, review.id));
    expect(upsert.status).toBe(400);
    expect(await messageOf(upsert)).toContain("write_deliverable");
  });

  it("refuses a write with no note", async () => {
    const { review } = await aCardInReview();
    expect((await write(await keyOn(analyst, review.id), { body: "Text." })).status).toBe(400);
  });

  it("hand_over of a text on a task of a work product writes a new revision, and the artifact points at the document", async () => {
    const { card, review } = await aCardInReview();
    const key = await keyOn(analyst, review.id);
    await write(key, { ...await deliverableBase(ctx, key), body: "Draft.", note: "Draft." });
    const handed = await ctx.request("POST", "/api/v1/agents/me/artifacts", { ...await deliverableBase(ctx, key), title: "Mem0 battlecard", body: "Final text." }, key);
    expect(handed.status, await handed.clone().text()).toBe(201);
    const [artifact] = await ctx.db.select().from(artifacts).where(eq(artifacts.id, ((await handed.json()) as { id: string }).id));
    const detail = await json<WorkProductDetail>("GET", `/work-products/${card.id}`);
    expect(detail.deliverable?.body).toBe("Final text.");
    expect(detail.deliverable?.revisions.map((revision) => [revision.number, revision.note])).toEqual([[2, "Handed over: Mem0 battlecard"], [1, "Draft."]]);
    expect(artifact).toMatchObject({ kind: "document", documentId: detail.deliverable?.documentId, workProductId: card.id });
  });
});

describe("stop_work_product", () => {
  it("lets the owner of its stage stop it: it closes with the reason, and its open task is cancelled", async () => {
    const { card, review } = await aCardInReview();
    const key = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, review.id)).id);
    const res = await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/stop`, { reason: "Our card for Mem0 already wins the deals." }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const stopped = (await res.json()) as WorkProductDetail;
    expect(stopped).toMatchObject({ stopReason: "Our card for Mem0 already wins the deals.", sentOutAt: null });
    expect(stopped.closedAt).not.toBeNull();
    expect(stopped.activity[0]).toMatchObject({ kind: "closed", fromStage: { name: "Review" }, note: "Our card for Mem0 already wins the deals.", actor: { kind: "agent", id: analyst.id } });
    expect(stopped.tasks.items.find((task) => task.id === review.id)?.status).toBe("cancelled");
  });

  it("revokes the stopping run before commit and lets it report completion", async () => {
    const { card, review } = await aCardInReview();
    const run = await startRun(ctx, companyId, analyst.id, review.id);
    const res = await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/stop`, { reason: "Our card for Mem0 already wins the deals." }, boundAgent(analyst.apiKey.token, run.id));
    expect(res.status, await res.clone().text()).toBe(200);
    const [own] = await ctx.db.select().from(runs).where(eq(runs.id, run.id));
    expect(own!.cancelRequestedAt).not.toBeNull();
    expect((await finishRun(ctx, run.id)).status).toBe("completed");
  });

  it("refuses an agent that is neither the owner of its stage nor the lead, and names the owner", async () => {
    const { card } = await aCardInReview();
    const task = (await createTask(ctx, companyId, { title: "Draft", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } })) as Task;
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task.id)).id);
    const res = await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/stop`, { reason: "Not needed." }, key);
    expect(res.status).toBe(403);
    expect(await messageOf(res)).toBe("Review belongs to Analyst. Only Analyst or the team lead stops this work product.");
  });

  it("refuses a stop with no reason", async () => {
    const { card, review } = await aCardInReview();
    const key = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, review.id)).id);
    expect((await ctx.request("POST", `/api/v1/agents/me/work-products/${card.id}/stop`, { reason: " " }, key)).status).toBe(400);
  });
});

describe("the boss stops a work product", () => {
  it("closes it with the reason, and a second stop is refused", async () => {
    const { card, review } = await aCardInReview();
    const res = await ctx.request("POST", `${base()}/work-products/${card.id}/stop`, { reason: "We dropped Mem0 from the list." });
    expect(res.status, await res.clone().text()).toBe(200);
    const stopped = (await res.json()) as WorkProductDetail;
    expect(stopped.stopReason).toBe("We dropped Mem0 from the list.");
    expect(stopped.tasks.items.find((task) => task.id === review.id)?.status).toBe("cancelled");
    expect(stopped.activity[0]).toMatchObject({ kind: "closed", actor: { kind: "user" } });
    const again = await ctx.request("POST", `${base()}/work-products/${card.id}/stop`, { reason: "Again." });
    expect(again.status).toBe(409);
  });

  /** On 2026-11-27 a person stopped an article. The run of its task went on, and wrote version 3 of it 4 minutes later. */
  it("asks the live run of each task that the stop closes to end, and refuses a new version of the stopped work", async () => {
    const { card, review } = await aCardInReview();
    const run = await startRun(ctx, companyId, analyst.id, review.id);
    const key = boundAgent(analyst.apiKey.token, run.id);
    expect((await ctx.request("POST", `${base()}/work-products/${card.id}/stop`, { reason: "We dropped Mem0 from the list." })).status).toBe(200);
    const [asked] = await ctx.db.select().from(runs).where(eq(runs.id, run.id));
    expect(asked!.cancelRequestedAt).not.toBeNull();
    const write = await ctx.request("PUT", "/api/v1/agents/me/deliverable", { workProductId: card.id, body: "A new version.", note: "After the stop." }, key);
    expect(write.status).toBe(403);
    expect(await write.json()).toMatchObject({ error: { code: "run_not_active" } });
    expect(((await (await ctx.request("GET", `${base()}/work-products/${card.id}`)).json()) as WorkProductDetail).deliverable).toBeNull();
  });
});

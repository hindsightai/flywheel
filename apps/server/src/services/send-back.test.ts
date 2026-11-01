import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, taskActivity, taskInteractions, tasks as tasksTable } from "@hindsight-os/db";
import type { Pipeline, Task } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTask, createTeam, finishRun, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * A deliverable comes back for a change. The agent that reworks the card gets the wake and the card.
 *
 * The Writer files the card with no assignee. The Analyst reviews it and marks it done. A rule holds the card
 * for a person. Before the fix, a send-back woke the Analyst, admission refused that wake, and nobody reworked
 * the card. An approval closed the card and woke the Analyst, and the delivery sweep made a new wake every two
 * minutes, which admission refused each time.
 */
let ctx: TestContext;
let companyId: string;
let writer: { id: string; apiKey: { token: string } };
let analyst: { id: string; apiKey: { token: string } };
let functionId: string;
let cardTypeId: string;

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
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const holdEveryCard = () => ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
const taskOf = async (taskId: string) => (await (await ctx.request("GET", `${base()}/tasks/${taskId}`)).json()) as Task;
const wakesOn = (taskId: string) => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId));
const activityOf = (taskId: string, kind: (typeof taskActivity.$inferSelect)["kind"]) => ctx.db.select().from(taskActivity).where(and(eq(taskActivity.taskId, taskId), eq(taskActivity.kind, kind)));

/** A card the Writer filed, with no assignee, as create_task makes one. */
async function aCard(): Promise<Task> {
  const card = (await createTask(ctx, companyId, { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } })) as Task;
  await ctx.db.update(tasksTable).set({ createdByKind: "agent", createdById: writer.id, assigneeKind: null, assigneeId: null }).where(eq(tasksTable.id, card.id));
  return card;
}

/** The Analyst marks the card done in a run. The rule holds it. Answers the request and the Analyst's run. */
async function heldByTheAnalyst(cardId: string): Promise<{ requestId: string; runId: string }> {
  const run = await startRun(ctx, companyId, analyst.id, cardId);
  const res = await ctx.request("PATCH", `${base()}/tasks/${cardId}`, { status: "done" }, boundAgent(analyst.apiKey.token, run.id));
  expect(res.status).toBe(409);
  return { requestId: String((await res.json()).error.details.requestId), runId: run.id };
}

describe("a person sends a held card back", () => {
  it("wakes the Writer that filed the unassigned card with the note, assigns the card to it, and moves it to todo", async () => {
    await holdEveryCard();
    const card = await aCard();
    const { requestId, runId } = await heldByTheAnalyst(card.id);
    expect((await taskOf(card.id)).status).toBe("in_review");
    await finishRun(ctx, runId);

    const res = await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Put the verdict first." });
    expect(res.status, await res.clone().text()).toBe(200);

    const after = await taskOf(card.id);
    expect(after.status).toBe("todo");
    expect(after.assignee).toEqual({ kind: "agent", id: writer.id });
    const assigned = await activityOf(card.id, "assigned");
    expect(assigned).toHaveLength(1);
    expect(assigned[0]!.data).toMatchObject({ before: null, after: { kind: "agent", id: writer.id } });

    const wakes = (await wakesOn(card.id)).filter((w) => w.reason === "commented");
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ agentId: writer.id, status: "pending" });
    expect(wakes[0]!.payload).toMatchObject({ sentBack: { interactionId: requestId, taskId: card.id, identifier: card.identifier, note: "Put the verdict first." } });
    // The Analyst reviewed the card. It does not rework it, so no wake for it.
    expect((await wakesOn(card.id)).filter((w) => w.agentId === analyst.id && w.reason === "commented")).toHaveLength(0);

    // Admission admits the Writer's wake, and the run's prompt carries the note.
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const [woken] = (await wakesOn(card.id)).filter((w) => w.reason === "commented");
    expect(woken!.status).not.toBe("refused");
    expect(woken!.runId).not.toBeNull();
    const prompt = ctx.fakeAdapter.calls.at(-1)!.prompt;
    expect(prompt).toContain("## A person sent a deliverable back");
    expect(prompt).toContain("Put the verdict first.");
  });

  it("wakes the agent that holds the card, when one does, and not the filer", async () => {
    await holdEveryCard();
    const card = await aCard();
    const editor = (await hireAgent(ctx, companyId, { name: "Editor", title: "E", harness: { kind: "fake", config: {} } })) as { id: string };
    await ctx.db.update(tasksTable).set({ assigneeKind: "agent", assigneeId: editor.id }).where(eq(tasksTable.id, card.id));
    const { requestId } = await heldByTheAnalyst(card.id);

    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
    const wakes = (await wakesOn(card.id)).filter((w) => w.reason === "commented");
    expect(wakes.map((w) => w.agentId)).toEqual([editor.id]);
    expect(await taskOf(card.id)).toMatchObject({ status: "todo", assignee: { kind: "agent", id: editor.id } });
    expect(await activityOf(card.id, "assigned")).toHaveLength(0);
  });

  it("after the rework and an approval, the look-back goes to the Writer", async () => {
    await holdEveryCard();
    const card = await aCard();
    const { requestId } = await heldByTheAnalyst(card.id);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Put the verdict first." })).status).toBe(200);
    const run = await startRun(ctx, companyId, writer.id, card.id);
    expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, boundAgent(writer.apiKey.token, run.id))).status).toBe(409);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {})).status).toBe(200);
    const lookBacks = (await wakesOn(card.id)).filter((w) => w.reason === "look_back");
    expect(lookBacks.map((w) => w.agentId)).toEqual([writer.id]);
  });
});

describe("a person approves a held card", () => {
  it("closes the card and wakes nobody with the answer, and the delivery sweep makes no wake", async () => {
    await holdEveryCard();
    const card = await aCard();
    const { requestId } = await heldByTheAnalyst(card.id);
    const res = await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "accepted", delivery: "not_applicable" });
    expect((await taskOf(card.id)).status).toBe("done");
    expect((await wakesOn(card.id)).filter((w) => w.reason === "question_answered")).toHaveLength(0);

    // Five sweeps, two minutes apart. None of them makes a wake.
    for (let i = 1; i <= 5; i++) await ctx.services.interactions.retryDeliveries(new Date(Date.now() + i * 120_000));
    expect((await wakesOn(card.id)).filter((w) => w.reason === "question_answered")).toHaveLength(0);
  });

  it("an answer still owed a delivery on a closed card stops the sweep at once and makes no new wake", async () => {
    await holdEveryCard();
    const card = await aCard();
    const { requestId } = await heldByTheAnalyst(card.id);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {})).status).toBe(200);
    // The state the live walk left: delivery pending, one attempt, the card done.
    await ctx.db.update(taskInteractions).set({ delivery: "pending", deliveryAttempts: 1, updatedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(taskInteractions.id, requestId));

    await ctx.services.interactions.retryDeliveries(new Date());
    await ctx.services.interactions.retryDeliveries(new Date(Date.now() + 120_000));
    expect((await wakesOn(card.id)).filter((w) => w.reason === "question_answered")).toHaveLength(0);
    const [row] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, requestId));
    expect(row).toMatchObject({ delivery: "not_applicable", deliveryAttempts: 2 });
  });
});

describe("a reviewer moves a card back to an earlier stage", () => {
  beforeEach(async () => {
    const made = (await (await ctx.request("POST", `${base()}/pipelines`, {
      key: "cards",
      name: "Cards",
      stages: [
        { key: "draft", name: "Draft", position: 0 },
        { key: "review", name: "Review", position: 1 },
      ],
    })).json()) as Pipeline;
    const draft = made.stages.find((s) => s.key === "draft")!;
    const review = made.stages.find((s) => s.key === "review")!;
    await ctx.request("PUT", `${base()}/pipelines/${made.id}/transitions`, { transitions: [{ fromStageId: draft.id, toStageId: review.id }, { fromStageId: review.id, toStageId: draft.id }] });
    expect((await ctx.request("PATCH", `${base()}/business-functions/${functionId}`, { pipelineId: made.id })).status).toBe(200);
  });
  const move = async (taskId: string, body: Record<string, unknown>, agent: { id: string; apiKey: { token: string } }) => {
    const run = await startRun(ctx, companyId, agent.id, taskId);
    const res = await ctx.request("POST", `${base()}/tasks/${taskId}/move`, body, boundAgent(agent.apiKey.token, run.id));
    expect(res.status, await res.clone().text()).toBe(200);
    await finishRun(ctx, run.id);
  };

  it("assigns the unassigned card to the Writer that filed it and wakes it with the reviewer's note", async () => {
    const card = await aCard();
    // Part 8: a new card starts in the first stage.
    expect((await taskOf(card.id)).stageId).not.toBeNull();
    await move(card.id, { stageKey: "review", note: "Drafted." }, writer);
    await move(card.id, { stageKey: "draft", note: "The pricing is two years old." }, analyst);

    expect((await taskOf(card.id)).assignee).toEqual({ kind: "agent", id: writer.id });
    const wakes = (await wakesOn(card.id)).filter((w) => w.agentId === writer.id && w.reason === "assigned");
    expect(wakes).toHaveLength(1);
    expect(wakes[0]!.payload).toMatchObject({ failedReview: { identifier: card.identifier, stage: "Draft", note: "The pricing is two years old." } });
    expect((await wakesOn(card.id)).filter((w) => w.agentId === analyst.id)).toHaveLength(0);

    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const [woken] = (await wakesOn(card.id)).filter((w) => w.agentId === writer.id && w.reason === "assigned");
    expect(woken!.status).not.toBe("refused");
    const prompt = ctx.fakeAdapter.calls.at(-1)!.prompt;
    expect(prompt).toContain("## A reviewer sent the deliverable back");
    expect(prompt).toContain("The pricing is two years old.");
  });
});

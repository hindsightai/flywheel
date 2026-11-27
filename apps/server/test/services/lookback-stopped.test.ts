import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, tasks as tasksTable } from "@hindsight-os/db";
import { boundAgent, createBusinessFunction, createCompany, createTeam, finishRun, hireAgent, stagesForType, startRun, aWorkProduct, writeNextTask } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Memory that learns, Task L2: a stopped or a refused deliverable holds the clearest lesson.
 *
 * Before this task, only a deliverable that went out woke a look-back. Now a person who stops the work, or refuses
 * to send it out, wakes the look-back of the agent that wrote its current version. The wake carries the reason.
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
const lookBacks = () => ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.reason, "look_back")));
const openTaskIn = async (workProductId: string, stageKey: string) =>
  (await ctx.db.select().from(tasksTable).where(and(eq(tasksTable.workProductId, workProductId), eq(tasksTable.workProductStageId, stages.get(stageKey)!)))).find((row) => row.status !== "done" && row.status !== "cancelled") ?? null;

/** The Writer writes a version of the card and marks its Draft task done in one run. The card waits in Review. */
async function aCardTheWriterWrote(): Promise<{ workProductId: string; draftTaskId: string; reviewTaskId: string }> {
  const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Mem0", fields: { competitor: "Mem0" } });
  const run = await startRun(ctx, companyId, writer.id, task!.id);
  const key = boundAgent(writer.apiKey.token, run.id);
  const wrote = await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Mem0 forgets. We do not.", note: "A version." }, key);
  expect(wrote.status, await wrote.clone().text()).toBe(200);
  await writeNextTask(ctx, key, workProduct.id, "review");
  const done = await ctx.request("PATCH", `${base()}/tasks/${task!.id}`, { status: "done", resolution: "Drafted." }, key);
  expect(done.status, await done.clone().text()).toBe(200);
  await finishRun(ctx, run.id);
  const review = await openTaskIn(workProduct.id, "review");
  return { workProductId: workProduct.id, draftTaskId: task!.id, reviewTaskId: review!.id };
}

/** The runtime admits the wakes. Answers the prompt of the look-back run, if one ran. */
async function lookBackPrompt(): Promise<string | undefined> {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  return ctx.fakeAdapter.calls.map((call) => call.prompt).find((text) => text.includes("## Look back on this deliverable"));
}

describe("a person stops the work", () => {
  it("wakes the look-back of the agent that wrote the current version, once, with the reason", async () => {
    const { workProductId, draftTaskId } = await aCardTheWriterWrote();
    const res = await ctx.request("POST", `${base()}/work-products/${workProductId}/stop`, { reason: "The card praises Mem0. Never make a competitor look better." });
    expect(res.status, await res.clone().text()).toBe(200);

    const woken = await lookBacks();
    expect(woken.map((w) => [w.agentId, w.taskId])).toEqual([[writer.id, draftTaskId]]);
    expect(woken[0]!.payload).toMatchObject({ lookBack: { ended: "stopped", endedBy: { kind: "person" }, endNote: "The card praises Mem0. Never make a competitor look better." } });

    // A second stop is refused, and it wakes nobody again.
    expect((await ctx.request("POST", `${base()}/work-products/${workProductId}/stop`, { reason: "Again." })).status).toBe(409);
    expect(await lookBacks()).toHaveLength(1);

    const prompt = await lookBackPrompt();
    expect(prompt).toContain("A person stopped");
    expect(prompt).toContain("The person gave this reason:");
    expect(prompt).not.toContain("These are not the person's words.");
    expect(prompt).toContain("The card praises Mem0. Never make a competitor look better.");
  });

  it("runs the look-back on a version whose task the stop cancelled", async () => {
    const { workProductId, reviewTaskId } = await aCardTheWriterWrote();
    // The Analyst writes the current version on its own Review task. The stop then cancels that task.
    const run = await startRun(ctx, companyId, analyst.id, reviewTaskId);
    const wrote = await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Mem0 is faster.", note: "A fix." }, boundAgent(analyst.apiKey.token, run.id));
    expect(wrote.status, await wrote.clone().text()).toBe(200);
    await finishRun(ctx, run.id);
    expect((await ctx.request("POST", `${base()}/work-products/${workProductId}/stop`, { reason: "Do not say a competitor is faster." })).status).toBe(200);

    expect((await lookBacks()).map((w) => [w.agentId, w.taskId])).toEqual([[analyst.id, reviewTaskId]]);
    const prompt = await lookBackPrompt();
    expect(prompt).toContain("Do not say a competitor is faster.");
  });

  it("names the agent that stopped the work, and never calls its words the person's", async () => {
    const { workProductId, draftTaskId } = await aCardTheWriterWrote();
    // The Analyst stops the Writer's card, as the stop_work_product tool does for a lead.
    await ctx.db.transaction((tx) => ctx.services.workProducts.stopWithin(tx, { companyId, workProductId, reason: "Mem0 has no card in our deals.", by: { kind: "agent", id: analyst.id }, taskId: null }));
    const woken = await lookBacks();
    expect(woken.map((w) => [w.agentId, w.taskId])).toEqual([[writer.id, draftTaskId]]);
    expect(woken[0]!.payload).toMatchObject({ lookBack: { ended: "stopped", endedBy: { kind: "agent", name: "Analyst", title: "A" } } });

    const prompt = await lookBackPrompt();
    expect(prompt).toContain('The agent "Analyst" (A) stopped the work');
    expect(prompt).toContain("That agent gave this reason:");
    expect(prompt).toContain("These are not the person's words.");
    expect(prompt).not.toContain("A person stopped");
    expect(prompt).not.toContain("The person gave this reason:");
  });

  it("wakes no look-back when the maker stops its own work", async () => {
    const { workProductId, draftTaskId } = await aCardTheWriterWrote();
    // The Writer leads nothing here, so the server stops the card for it through the service, as the agent tool does.
    await ctx.db.transaction((tx) => ctx.services.workProducts.stopWithin(tx, { companyId, workProductId, reason: "A page of ours already ranks first.", by: { kind: "agent", id: writer.id }, taskId: draftTaskId }));
    expect(await lookBacks()).toHaveLength(0);
  });
});

describe("a person refuses to send the work out", () => {
  it("wakes the look-back of the agent that wrote the current version, once, with the refusal note", async () => {
    await holdEveryCard();
    const { draftTaskId, reviewTaskId } = await aCardTheWriterWrote();
    const run = await startRun(ctx, companyId, analyst.id, reviewTaskId);
    const held = await ctx.request("PATCH", `${base()}/tasks/${reviewTaskId}`, { status: "done", resolution: "Reviewed." }, boundAgent(analyst.apiKey.token, run.id));
    expect(held.status).toBe(409);
    const requestId = String((await held.json()).error.details.requestId);
    await finishRun(ctx, run.id);

    const res = await ctx.request("POST", `${base()}/interactions/${requestId}/reject`, { reason: "Never show a competitor ahead of us." });
    expect(res.status, await res.clone().text()).toBe(200);

    const woken = await lookBacks();
    expect(woken.map((w) => [w.agentId, w.taskId])).toEqual([[writer.id, draftTaskId]]);
    expect(woken[0]!.payload).toMatchObject({ lookBack: { ended: "refused", endNote: "Never show a competitor ahead of us." } });

    const prompt = await lookBackPrompt();
    expect(prompt).toContain("A person refused to send");
    expect(prompt).toContain("Never show a competitor ahead of us.");
  });
});

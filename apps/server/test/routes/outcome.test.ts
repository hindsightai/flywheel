import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, businessFunctions, experiments, facts, goals, hypotheses, newId, northStarMeasures, northStars, routines, rules, runs, taskComments, taskInteractions, tasks, teamTests } from "@hindsightai/db";
import { FunctionProgress, MeasureDefine, NorthStarRead, RoutineCreate, STANDARD_GUARDRAILS } from "@hindsightai/shared";
import { boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTask, createTeam, finishRun, hireAgent, startRun } from "../support/fixtures";
import { sectionNamed } from "../runtime/prompt/base";
import { createTestContext, type TestContext } from "../support/harness";

/** PRD 4.1, AC 1 and 2: the north star of a function, set by the person and changed by an agent of the team. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let measureId: string;
let lead: { id: string; apiKey: { token: string } };
let writer: { id: string; apiKey: { token: string } };

const DAY_MS = 86_400_000;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "outcomeroutes" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
  [lead, writer] = [await hire("Editor"), await hire("Writer")];
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id, writer.id] });
  functionId = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Site", slug: "site", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] })).id;
  await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id }).where(eq(businessFunctions.id, functionId));
  measureId = (await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }))).id;
  await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "sign-ups", name: "Sign-ups", source: "agent", from: "An agent of the team" }));
});
afterAll(() => ctx.close());

const northStarUrl = () => `/api/v1/companies/${companyId}/business-functions/${functionId}/north-star`;
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const guardrail = () => {
  const standard = STANDARD_GUARDRAILS.find((g) => g.act === "change_north_star")!;
  return ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: standard.text, act: "change_north_star" }, person());
};
const on = async (agent: { id: string; apiKey: { token: string } }) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, null)).id);
const rowsOf = () => ctx.db.select().from(northStars).where(eq(northStars.businessFunctionId, functionId));
const active = async () => (await rowsOf()).find((row) => row.status === "active") ?? null;
const requests = async () => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === "change_north_star");

describe("PUT .../business-functions/{id}/north-star", () => {
  it("creates the active north star, and a second PUT ends the first one", async () => {
    const first = await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", measureKeys: ["readers"] });
    expect(first.status, await first.clone().text()).toBe(200);
    expect(await first.json()).toMatchObject({ statement: "More readers each week", body: null, measureKeys: ["readers"], status: "active", confirmedByUserId: ctx.operator.id });
    const second = await ctx.request("PUT", northStarUrl(), { statement: "More sign-ups", measureKeys: ["sign-ups"] });
    expect(second.status, await second.clone().text()).toBe(200);
    expect(await second.json()).toMatchObject({ statement: "More sign-ups", measureKeys: ["sign-ups"], status: "active" });
    const rows = await rowsOf();
    expect(rows.map((row) => [row.measureKey, row.status]).sort()).toEqual([["readers", "ended"], ["sign-ups", "active"]]);
  });

  it("refuses a measure the function has not declared, and names the measure", async () => {
    const res = await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", measureKeys: ["readers", "views"] });
    expect(res.status).toBe(400);
    const { error } = await res.json();
    expect(error.details).toMatchObject({ field: "measureKey", measureKey: "views" });
    expect(error.message).toBe("The function does not declare the measure views. Declare it first with declare_measure, or give a measure the function has.");
    expect(await rowsOf()).toEqual([]);
  });

  it("keeps the body and the measures in order, and the row keeps the first measure", async () => {
    const body = "For people who compare tools before they buy.\n\nNo page that reads like an advert.";
    const res = await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", body: `  ${body}\n`, measureKeys: ["sign-ups", "readers"] });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ body, measureKeys: ["sign-ups", "readers"] });
    const row = (await active())!;
    expect(row).toMatchObject({ body, measureKey: "sign-ups" });
    expect(await ctx.db.select().from(northStarMeasures).where(eq(northStarMeasures.northStarId, row.id)).orderBy(northStarMeasures.position)).toEqual([
      { northStarId: row.id, position: 0, measureKey: "sign-ups" },
      { northStarId: row.id, position: 1, measureKey: "readers" },
    ]);
    // The same fields change nothing. The measures in another order are another north star.
    await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", body, measureKeys: ["sign-ups", "readers"] });
    expect(await rowsOf()).toHaveLength(1);
    await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", body, measureKeys: ["readers", "sign-ups"] });
    expect((await rowsOf()).map((star) => [star.measureKey, star.status]).sort()).toEqual([["readers", "active"], ["sign-ups", "ended"]]);
    // A body with no text is kept as no body.
    expect(await (await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", body: "  ", measureKeys: ["readers"] })).json()).toMatchObject({ body: null });
  });

  it("a north star written with no measure rows reads as the one measure of its row", async () => {
    await ctx.db.insert(northStars).values({ id: newId(), companyId, businessFunctionId: functionId, statement: "More readers each week", measureKey: "readers", status: "active" });
    const res = await ctx.request("GET", `/api/v1/agents/me/north-star?businessFunctionId=${functionId}`, undefined, await on(lead));
    expect(NorthStarRead.parse(await res.json()).northStar).toMatchObject({ measureKeys: ["readers"] });
  });
});

describe("GET /agents/me/north-star", () => {
  it("returns the north star with the current value and the trend, and no done value", async () => {
    await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", measureKeys: ["readers"], doneValue: 500 });
    // The server takes no done value, and a row from before still holds one. Neither is in the answer.
    await ctx.db.update(northStars).set({ doneValue: 500 });
    const now = Date.now();
    const reading = (value: number, daysAgo: number) => ({ id: newId(), companyId, measureId, businessFunctionId: functionId, value: String(value), source: "agent" as const, readAt: new Date(now - daysAgo * DAY_MS) });
    await ctx.db.insert(facts).values([reading(100, 20), reading(200, 10), reading(290, 1)]);
    const res = await ctx.request("GET", `/api/v1/agents/me/north-star?businessFunctionId=${functionId}`, undefined, await on(writer));
    expect(res.status, await res.clone().text()).toBe(200);
    const raw = (await res.json()) as { northStar: Record<string, unknown>; values: Record<string, unknown> };
    expect(raw.northStar).not.toHaveProperty("doneValue");
    expect(raw.values).not.toHaveProperty("projectedDoneOn");
    const body = NorthStarRead.parse(raw);
    expect(body.northStar).toMatchObject({ measureKeys: ["readers"] });
    const [readers] = body.values!.measures;
    expect(readers).toMatchObject({ measureKey: "readers", current: 290 });
    // The window starts 28 days back, so its first point is the reading of 20 days ago.
    expect(readers!.trend).toBeCloseTo(190 / 20, 6);
  });

  it("gives each measure in order, with its own value and trend", async () => {
    await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", measureKeys: ["sign-ups", "readers"] });
    const now = Date.now();
    await ctx.db.insert(facts).values([100, 130].map((value, index) => ({ id: newId(), companyId, measureId, businessFunctionId: functionId, value: String(value), source: "agent" as const, readAt: new Date(now - (11 - index * 10) * DAY_MS) })));
    const res = await ctx.request("GET", `/api/v1/agents/me/north-star?businessFunctionId=${functionId}`, undefined, await on(writer));
    const { values } = NorthStarRead.parse(await res.json());
    expect(values!.measures).toMatchObject([
      { measureKey: "sign-ups", current: null, trend: null },
      { measureKey: "readers", current: 130 },
    ]);
    expect(values!.measures[1]!.trend).toBeCloseTo(30 / 11, 6);
  });

  it("answers null for a function with no north star", async () => {
    const res = await ctx.request("GET", `/api/v1/agents/me/north-star?businessFunctionId=${functionId}`, undefined, await on(lead));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ northStar: null, values: null });
  });

  it("refuses an agent of another team", async () => {
    const outsider = (await hireAgent(ctx, companyId, { name: "Scout", title: "Scout", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [outsider.id] });
    const res = await ctx.request("GET", `/api/v1/agents/me/north-star?businessFunctionId=${functionId}`, undefined, await on(outsider));
    expect(res.status).toBe(403);
  });
});

describe("POST /agents/me/north-star/changes", () => {
  const change = async (agent: { id: string; apiKey: { token: string } }, body: Record<string, unknown> = {}) =>
    ctx.request("POST", "/api/v1/agents/me/north-star/changes", { businessFunctionId: functionId, statement: "More sign-ups", measureKeys: ["sign-ups"], reason: "Sign-ups pay. Readers do not.", ...body }, await on(agent));

  beforeEach(async () => {
    expect((await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", measureKeys: ["readers"] })).status).toBe(200);
  });

  it("under the guardrail the change waits for a person, and a yes changes the north star", async () => {
    const rule = await guardrail();
    const res = await change(lead);
    expect(res.status, await res.clone().text()).toBe(202);
    expect(await res.json()).toMatchObject({ held: true, message: expect.stringContaining(`The rule says: ${rule.text}`) });
    expect(await active()).toMatchObject({ measureKey: "readers" });
    const [request] = await requests();
    expect(request).toMatchObject({ status: "pending", payload: { ruleId: rule.id, effect: { kind: "change_north_star", businessFunctionId: functionId, change: { statement: "More sign-ups", body: null, measureKeys: ["sign-ups"] }, agentId: lead.id } } });
    // The words of the request say what waits and quote the rule. The proposal itself is in the subject.
    expect((request!.payload as { detail: string }).detail).toBe(`The team proposes a change to the north star of Site.\n\nThe rule says: ${rule.text}`);
    // The card shows the north star the agent proposes with the one the function has now.
    expect((request!.payload as { subject: unknown }).subject).toEqual({
      kind: "north_star",
      businessFunctionId: functionId,
      proposed: { statement: "More sign-ups", body: null, measures: [{ key: "sign-ups", name: "Sign-ups" }] },
      current: { statement: "More readers each week", body: null, measures: [{ key: "readers", name: "Readers" }] },
    });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request!.id}/accept`, {})).status).toBe(200);
    // The person who approved is who confirmed the north star.
    expect(await active()).toMatchObject({ statement: "More sign-ups", measureKey: "sign-ups", confirmedByUserId: ctx.operator.id });
  });

  it("keeps optional questions out of the initial decision but permits a real blocker", async () => {
    await ctx.db.update(northStars).set({ status: "ended" }).where(eq(northStars.businessFunctionId, functionId));
    await guardrail();
    expect((await change(lead)).status).toBe(202);
    const task = await createTask(ctx, companyId, { title: "Study readership", businessFunctionId: functionId, assignee: { kind: "agent", id: lead.id } });
    const ask = (stopsTheTask: boolean) => ctx.services.interactions.ask(companyId, lead.id, task.id, null, {
      kind: "questions", title: "Which audience?", payload: { blocksTask: stopsTheTask, questions: [{ id: "audience", prompt: "Which audience?", required: true, selectionMode: "single", allowOther: true, options: [{ id: "one", label: "New readers" }, { id: "two", label: "Subscribers" }] }] },
    });
    await expect(ask(false)).rejects.toThrow(/initial goal/i);
    await expect(ask(true)).resolves.toMatchObject({ status: "pending" });
  });

  it.each(["Site", "New team", "New team 2"])("names the initial decision for %s using the team when the function name is temporary", async (name) => {
    await ctx.db.update(businessFunctions).set({ name, planAcceptedAt: null }).where(eq(businessFunctions.id, functionId));
    await ctx.db.update(northStars).set({ status: "ended" }).where(eq(northStars.businessFunctionId, functionId));
    const rule = await guardrail();
    const res = await change(lead);
    expect(res.status, await res.clone().text()).toBe(202);
    expect((await res.json()).message).toBe(`The first north star waits for the boss. The rule says: ${rule.text} You are woken when the boss decides. Do not block your task for it. This approval is the next decision. Continue independent research if useful. Leave optional questions and connection suggestions for the step that actually needs them.`);
    const [request] = await requests();
    expect(request!.title).toBe("Review the North Star for Site");
    const payload = request!.payload as { detail: string; subject: { current: unknown } };
    expect(payload.detail).toBe(`The team proposes the first north star of Site.\n\nThe rule says: ${rule.text}`);
    // The task of the request holds the words of the request, as the task of every held request does. The page of the task shows a description that equals those words only on the card.
    const [task] = await ctx.db.select({ description: tasks.description }).from(tasks).where(eq(tasks.id, request!.taskId));
    expect(task!.description).toBe(payload.detail);
    expect(payload.subject.current).toBeNull();
    // A proposal that replaces the one that waits keeps the words of the request, so the task of the request shows no earlier proposal.
    expect((await change(lead, { statement: "More sign-ups from readers", reason: "The boss answered that readers matter." })).status).toBe(202);
    expect(((await requests())[0]!.payload as { detail: string }).detail).toBe(payload.detail);
    // A second proposal after a note of the boss is still the first north star.
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request!.id}/request-change`, { note: "Readers come first." })).status).toBe(200);
    expect((await change(lead, { statement: "More readers who sign up", reason: "The boss put readers first." })).status).toBe(202);
    expect((await requests()).map((row) => row.title)).toEqual(["Review the North Star for Site"]);
  });

  it("keeps the full North Star notice and reply owner without asking for a second explanation", async () => {
    await guardrail();
    const work = await createTask(ctx, companyId, { title: "Research reader engagement", businessFunctionId: functionId, assignee: { kind: "agent", id: lead.id } });
    const run = await startRun(ctx, companyId, lead.id, work.id);
    const { request } = await (await ctx.request("POST", "/api/v1/agents/me/north-star/changes", {
      businessFunctionId: functionId, statement: "More sign-ups", measureKeys: ["sign-ups"], body: "Focus on returning readers.", reason: "Retain readers.",
    }, boundAgent(lead.apiKey.token, run.id))).json();
    const base = `/api/v1/companies/${companyId}/mailbox/conversations`;
    const list = async () => (await ctx.request("GET", base)).json();
    const id = (await list()).aliases[`question:${request.id}`];
    expect((await list()).aliases[`question:${request.id}`]).toBe(id);
    const thread = await (await ctx.request("GET", base + "/" + id)).json();
    expect(thread).toMatchObject({ originTaskIdentifier: work.identifier, sourceTaskId: request.taskId, ownerAgentId: lead.id, needsAction: true,
      messages: [{ body: expect.stringContaining("Focus on returning readers.") }] });
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, companyId));
    expect(wakes.filter(wake => wake.payload?.legacyRequests)).toHaveLength(0);
    expect((await ctx.request("POST", base + "/" + id + "/act", {
      action: "approve", attemptId: thread.currentAttemptId, deliveryKey: newId(),
    })).status).toBe(200);
    expect(await (await ctx.request("GET", base + "/" + id)).json()).toMatchObject({
      originTaskIdentifier: work.identifier, currentAttemptId: null, interaction: null, actions: [],
    });
  });

  it("keeps one revised proposal for the Inbox correction across tasks and after approval", async () => {
    await guardrail();
    const initial = await change(lead);
    const original = (await initial.json()).request;
    const listUrl = `/api/v1/companies/${companyId}/mailbox/conversations`;
    const list = async () => (await ctx.request("GET", listUrl)).json();
    const threadId = (await list()).aliases[`question:${original.id}`];
    const url = listUrl + "/" + threadId;
    const detail = async () => (await ctx.request("GET", url)).json();
    const attemptId = (await detail()).currentAttemptId;
    const input = { deliveryKey: newId(), expectedAttemptId: attemptId, body: "Include returning subscribers." };
    const [one, two] = await Promise.all([ctx.request("POST", url + "/reply", input), ctx.request("POST", url + "/reply", input)]);
    const result = await one.json();
    expect(await two.json()).toEqual(result);
    expect(result.messageId).toBeTruthy();
    await ctx.services.feedbackRouter.idle();
    // An existing feedback task and the conversation owner can both carry this same reply.
    const task = await createTask(ctx, companyId, { title: "Review ongoing instructions", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } });
    await ctx.db.update(tasks).set({ noteSourceId: "inbox:" + result.messageId }).where(eq(tasks.id, task.id));
    const feedback = await startRun(ctx, companyId, writer.id, task.id);
    const [replyWake] = (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.reason, "question_answered")))
      .filter(row => Array.isArray(row.payload?.requestThreadReplies));
    const owner = await ctx.runtime.runs.create(null, { companyId, agentId: lead.id, taskId: null, wakeId: replyWake!.id, invocationSource: "question_answered", harness: "fake" });
    await ctx.runtime.runs.start(owner.id);
    const propose = (statement: string, token: string, runId: string) => ctx.request("POST", "/api/v1/agents/me/north-star/changes",
      { businessFunctionId: functionId, statement, measureKeys: ["readers", "sign-ups"], reason: input.body }, boundAgent(token, runId));
    const competing = await propose("A different rewrite for returning subscribers", writer.apiKey.token, feedback.id);
    expect(competing.status).toBe(200);
    expect((await requests()).filter(row => row.status === "pending")).toHaveLength(0);
    const [revised, retry] = await Promise.all([
      propose("Reach returning subscribers", lead.apiKey.token, owner.id),
      propose("Reach returning subscribers", lead.apiKey.token, owner.id),
    ]);
    expect((await retry.json()).request.id).toBe((await revised.clone().json()).request.id);
    expect(revised.status, await revised.clone().text()).toBe(202);
    const current = await detail();
    expect(current.needsAction).toBe(true);
    expect(current.waitingReason).toBeFalsy();
    expect((await list()).items.find((item: { id: string }) => item.id === threadId).waitingReason).toBeFalsy();
    expect(current.currentAttemptId).not.toBe(attemptId);
    expect(current.messages.map((m: { body: string }) => m.body).join("\n")).toContain("More sign-ups");
    expect(current.messages.at(-1).body).toContain("Reach returning subscribers");
    expect((await ctx.request("POST", url + "/act", { action: "approve", attemptId: current.currentAttemptId, deliveryKey: newId() })).status).toBe(200);
    expect((await detail()).waitingReason).toBeFalsy();
    const history = (await detail()).messages;
    expect(history.find((m: { attempt?: { id: string } }) => m.attempt?.id === current.currentAttemptId).acceptedSubject?.proposed.statement).toBe("Reach returning subscribers");
    expect(history.find((m: { attempt?: { id: string } }) => m.attempt?.id === attemptId).acceptedSubject).toBeUndefined();
    const late = await propose("Reach subscribers who return", writer.apiKey.token, feedback.id);
    expect(late.status).toBe(200);
    expect(await late.json()).toMatchObject({ held: false });
    expect((await requests()).filter(row => row.status === "pending")).toHaveLength(0);
    const visible = await list();
    const decisionThreads = (await requests()).map(row => visible.aliases[`question:${row.id}`]);
    expect([...new Set(decisionThreads)]).toEqual([threadId]);
    expect(visible.items.filter((item: { id: string }) => item.id === threadId)).toHaveLength(1);
    expect(await (await ctx.request("POST", url + "/reply", input)).json()).toEqual(result);
    expect((await detail()).needsAction).toBe(false);
    expect((await change(lead, { statement: "Reach local libraries" })).status).toBe(202);
  });

  it("the boss sends the proposal back with a note, and the next proposal waits on the boss in the same request", async () => {
    await guardrail();
    expect((await change(lead, { body: "For people who buy.", measureKeys: ["sign-ups", "readers"] })).status).toBe(202);
    const [request] = await requests();
    const mailbox = `/api/v1/companies/${companyId}/mailbox/conversations`;
    const listed = await (await ctx.request("GET", mailbox)).json();
    const conversation = mailbox + "/" + listed.aliases[`question:${request!.id}`];
    const originalAttempt = (await (await ctx.request("GET", conversation)).json()).currentAttemptId;
    const sent = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request!.id}/request-change`, { note: "Readers come first." });
    expect(sent.status, await sent.clone().text()).toBe(200);
    expect(await active()).toMatchObject({ statement: "More readers each week" });
    expect((await requests())[0]).toMatchObject({ id: request!.id, status: "change_requested" });
    // The lead is woken with the note, and the wake gives the tool that proposes again.
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, lead.id));
    expect(wakes.map((wake) => (wake.payload as { sentBack?: { note: string; again: string } }).sentBack)).toContainEqual(expect.objectContaining({ note: "Readers come first.", again: "propose_north_star_change" }));
    const again = await change(lead, { statement: "More readers who sign up", body: "For people who buy.", measureKeys: ["readers", "sign-ups"], reason: "The boss put readers first." });
    expect(again.status, await again.clone().text()).toBe(202);
    const detail = await (await ctx.request("GET", conversation)).json();
    expect(detail.currentAttemptId).toEqual(expect.any(String));
    expect(detail.currentAttemptId).not.toBe(originalAttempt);
    expect(detail.messages.at(-1).body).toContain("More readers who sign up");
    const held = await requests();
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({
      id: request!.id,
      status: "pending",
      payload: {
        effect: { change: { statement: "More readers who sign up", measureKeys: ["readers", "sign-ups"] }, asks: [{ agentId: lead.id, reason: "The boss put readers first." }] },
        subject: { proposed: { statement: "More readers who sign up", body: "For people who buy.", measures: [{ key: "readers", name: "Readers" }, { key: "sign-ups", name: "Sign-ups" }] } },
      },
    });
    expect((held[0]!.payload as { effect: { asks: unknown[] } }).effect.asks).toHaveLength(1);
    const accept = `/api/v1/companies/${companyId}/interactions/${request!.id}/accept`;
    expect((await ctx.request("POST", accept, { shownAttemptId: originalAttempt })).status).toBe(409);
    expect((await ctx.request("POST", accept, { shownAttemptId: detail.currentAttemptId })).status).toBe(200);
    expect(await active()).toMatchObject({ statement: "More readers who sign up", body: "For people who buy.", measureKey: "readers", confirmedByUserId: ctx.operator.id });
  });

  /**
   * 2026-11-30: the lead proposed a north star from its task "Write the plan". The yes woke the lead on the request's
   * own task, which the yes had closed, so the server dropped the wake and the lead did not run.
   */
  describe("the task whose run asked", () => {
    async function proposed() {
      await guardrail();
      const task = (await createTask(ctx, companyId, { title: "Find the readers", assignee: { kind: "agent", id: lead.id }, status: "in_progress" })) as { id: string };
      await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, lead.id));
      const run = await startRun(ctx, companyId, lead.id, task.id);
      const res = await ctx.request("POST", "/api/v1/agents/me/north-star/changes", { businessFunctionId: functionId, statement: "More sign-ups", measureKeys: ["sign-ups"], reason: "Sign-ups pay." }, boundAgent(lead.apiKey.token, run.id));
      expect(res.status, await res.clone().text()).toBe(202);
      await finishRun(ctx, run.id);
      const [request] = await requests();
      return { task, run, request: request! };
    }
    const wakesOfLead = () => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, lead.id)).orderBy(agentWakeupRequests.createdAt);

    it("a yes wakes the lead on that task, a run starts there, and the run reads the yes", async () => {
      const { task, run, request } = await proposed();
      expect(request).toMatchObject({ sourceRunId: run.id });
      expect(request.taskId).not.toBe(task.id);
      const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, {});
      expect(await accepted.json()).toMatchObject({ status: "accepted", delivery: "pending" });
      expect((await wakesOfLead()).map((wake) => [wake.reason, wake.status, wake.taskId])).toEqual([["question_answered", "pending", task.id]]);
      expect(await ctx.runtime.tick()).toMatchObject({ admitted: 1, dropped: 0 });
      await ctx.runtime.drain();
      const prompt = ctx.fakeAdapter.calls.find((call) => call.env.FLYWHEEL_TASK_ID === task.id)!.prompt;
      expect(sectionNamed(prompt, "## What the boss answered")).toContain('You asked for approval: "Change the north star: Site"\nThe boss approved it.');
    });

    it("a no wakes the lead on that task too, and the run reads the reason", async () => {
      const { task, request } = await proposed();
      const refused = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/reject`, { reason: "Readers stay the measure." });
      expect(await refused.json()).toMatchObject({ status: "rejected", delivery: "pending" });
      // The task is the lead's, so it takes the lead's function (issue #7). The answer ends setup, and the function's
      // "Setup is done" comment on the task folds into the same wake.
      const pending = (await wakesOfLead()).filter((wake) => wake.status !== "coalesced");
      expect(pending.map((wake) => [wake.reason, wake.status, wake.taskId])).toEqual([["question_answered", "pending", task.id]]);
      await ctx.runtime.tick();
      await ctx.runtime.drain();
      const answered = sectionNamed(ctx.fakeAdapter.calls.find((call) => call.env.FLYWHEEL_TASK_ID === task.id)!.prompt, "## What the boss answered");
      expect(answered).toContain("The boss refused it. The act did not happen.");
      expect(answered).toContain("Readers stay the measure.");
    });

    it("a yes after that task closed wakes nobody, and the answer says so", async () => {
      const { task, request } = await proposed();
      expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { status: "done" })).status).toBe(200);
      await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, lead.id));
      const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, {});
      expect(await accepted.json()).toMatchObject({ status: "accepted", delivery: "not_applicable" });
      expect(await wakesOfLead()).toEqual([]);
    });

    it("the run that proposed and stopped is not woken to carry on while the boss has not decided", async () => {
      await guardrail();
      const task = (await createTask(ctx, companyId, { title: "Find the readers", assignee: { kind: "agent", id: lead.id }, status: "todo" })) as { id: string };
      ctx.fakeAdapter.behave({ sleepMs: 60_000 });
      await ctx.runtime.tick();
      const [live] = await ctx.db.select().from(runs).where(eq(runs.taskId, task.id));
      const res = await ctx.request("POST", "/api/v1/agents/me/north-star/changes", { businessFunctionId: functionId, statement: "More sign-ups", measureKeys: ["sign-ups"], reason: "Sign-ups pay." }, boundAgent(lead.apiKey.token, live!.id));
      expect(res.status, await res.clone().text()).toBe(202);
      await ctx.fakeAdapter.releaseAll();
      await ctx.runtime.drain();
      ctx.fakeAdapter.behave({});
      expect((await wakesOfLead()).map((wake) => wake.reason)).toEqual(["assigned"]);
      const [request] = await requests();
      expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request!.id}/accept`, {})).status).toBe(200);
      expect((await wakesOfLead()).map((wake) => [wake.reason, wake.status, wake.taskId])).toEqual([["assigned", "claimed", task.id], ["question_answered", "pending", task.id]]);
    });

    it("a yes to a goal wakes the lead on the task whose run set the goal", async () => {
      await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: STANDARD_GUARDRAILS.find((g) => g.act === "set_goal")!.text, act: "set_goal" }, person());
      expect((await ctx.request("PUT", northStarUrl(), { statement: "More readers each week", measureKeys: ["readers"] })).status).toBe(200);
      const task = (await createTask(ctx, companyId, { title: "Find the readers", assignee: { kind: "agent", id: lead.id }, status: "in_progress" })) as { id: string };
      await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, lead.id));
      const run = await startRun(ctx, companyId, lead.id, task.id);
      const day = (offset: number) => new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);
      const hypothesis = await ctx.services.hypotheses.propose(companyId, lead.id, { businessFunctionId: functionId, title: "Guides", statement: "Guides bring readers.", measureKey: "readers", expected: { direction: "up", size: "ten percent", showsBy: day(28) }, scope: "piece", evidence: [] });
      const held = await ctx.services.heldActs.setGoal({ companyId, agentId: lead.id, runId: run.id }, { businessFunctionId: functionId, hypothesisId: hypothesis.id, measureKey: "readers", startValue: 100, target: 400, startOn: day(0), endOn: day(30), shape: "linear", approach: "One guide each week.", reason: "Guides are read." } as never);
      expect(held.held).toBe(true);
      await finishRun(ctx, run.id);
      const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held.request!.id}/accept`, {});
      expect(await accepted.json()).toMatchObject({ status: "accepted", delivery: "pending" });
      expect((await wakesOfLead()).filter((wake) => wake.reason === "question_answered").map((wake) => [wake.status, wake.taskId])).toEqual([["pending", task.id]]);
    });
  });

  it("a second ask while one waits keeps both asks in the one request", async () => {
    await guardrail();
    expect((await change(lead)).status).toBe(202);
    expect((await change(writer, { statement: "More sign-ups that pay", reason: "A sign-up that does not pay is no result." })).status).toBe(202);
    const held = await requests();
    expect(held).toHaveLength(1);
    expect(held[0]!.payload).toMatchObject({ effect: { change: { statement: "More sign-ups that pay" }, asks: [{ agentId: lead.id, change: { statement: "More sign-ups" } }, { agentId: writer.id, change: { statement: "More sign-ups that pay" } }] } });
  });

  it("with the guardrail dropped the change happens at once, and no request opens", async () => {
    const rule = await guardrail();
    await ctx.services.rules.drop(companyId, rule.id, person());
    const res = await change(lead);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ held: false, request: null });
    // No rule asked the boss, so the row keeps nobody as the one who confirmed it.
    expect(await active()).toMatchObject({ statement: "More sign-ups", measureKey: "sign-ups", confirmedByUserId: null });
    expect(await requests()).toHaveLength(0);
  });

  it("an agent of the team that is not the lead gets the same answers as the lead", async () => {
    await guardrail();
    expect((await change(writer)).status).toBe(202);
    expect(await requests()).toHaveLength(1);
    const rule = (await ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.act, "change_north_star"))))[0]!;
    await ctx.services.rules.drop(companyId, rule.id, person());
    // The drop releases the held change, so this ask changes it again.
    const res = await change(writer, { statement: "More sign-ups that pay" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await active()).toMatchObject({ statement: "More sign-ups that pay", measureKey: "sign-ups" });
  });

  it("refuses an agent of another team and a measure the function has not declared", async () => {
    const outsider = (await hireAgent(ctx, companyId, { name: "Scout", title: "Scout", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [outsider.id] });
    expect((await change(outsider)).status).toBe(403);
    const unknown = await change(lead, { measureKeys: ["sign-ups", "views"] });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error.details).toMatchObject({ field: "measureKey" });
    expect(await active()).toMatchObject({ measureKey: "readers" });
  });
});

/** Plan 2026-11-24, Task C2: `read_plan_needs` reads why the team needs a plan. */
describe("GET /agents/me/plan-needs", () => {
  const url = () => `/api/v1/agents/me/plan-needs?businessFunctionId=${functionId}`;
  const aGoal = async () => {
    const hypothesisId = newId();
    await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId, teamId: (await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, functionId)))[0]!.teamId!, businessFunctionId: functionId, slug: "long-pages", title: "Long pages", statement: "Long pages keep readers.", measureKey: "readers", expected: {}, scope: "piece", status: "testing" });
    const id = newId();
    const day = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
    await ctx.db.insert(goals).values({ id, companyId, businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 100, target: 200, startOn: day(-7), endOn: day(60), approach: "Two long pages each week.", status: "active" });
    return id;
  };
  /** A routine of the function, given to `agentId`. With `kept`, the server keeps it as "Plan the schedule". */
  const aRoutine = async (agentId: string, kept: boolean) => {
    const { routine } = await ctx.services.routines.create(companyId, RoutineCreate.parse({ name: "Plan the schedule", taskTitle: "Plan the schedule", agentId, businessFunctionId: functionId }), null);
    if (kept) await ctx.db.update(routines).set({ keptKey: "plan-the-schedule" }).where(eq(routines.id, routine.id));
  };

  it("the lead reads the reasons and the active goals with their approach", async () => {
    const goalId = await aGoal();
    const res = await ctx.request("GET", url(), undefined, await on(lead));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({
      reasons: [{ kind: "no-work", goalId, windowEnd: expect.any(String) }],
      goals: [expect.objectContaining({ id: goalId, measureKey: "readers", target: 200, approach: "Two long pages each week." })],
    });
  });

  it("the agent that Plan the schedule is given to reads them too", async () => {
    await aRoutine(writer.id, true);
    const res = await ctx.request("GET", url(), undefined, await on(writer));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ reasons: [], goals: [] });
  });

  it("refuses any other agent with 403, also the agent of a routine the server does not keep", async () => {
    await aRoutine(writer.id, false);
    const res = await ctx.request("GET", url(), undefined, await on(writer));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Only the lead, or the agent of Plan the schedule, reads why the team needs a plan.");
    expect((await ctx.request("GET", `/api/v1/agents/me/plan-needs?businessFunctionId=${newId()}`, undefined, await on(lead))).status).toBe(404);
  });
});

describe("strategy and evidence in function progress", () => {
  const progress = async () => {
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${functionId}/progress`);
    expect(res.status, await res.clone().text()).toBe(200);
    return FunctionProgress.parse(await res.json());
  };

  it("shows the lead's completed review with no hypotheses, ignoring open reviews and other authors", async () => {
    expect((await progress()).latestStrategyReview).toBeNull();
    const review = async (identifier: string, status: "done" | "in_progress", date: string) => {
      const id = newId();
      await ctx.db.insert(tasks).values({
        id, companyId, businessFunctionId: functionId, identifier, title: "Review the strategy", openedWith: "strategy_review",
        status, completedAt: status === "done" ? new Date(date) : null,
      });
      return id;
    };
    const comment = (taskId: string, authorId: string, body: string, date: string) => ctx.db.insert(taskComments).values({
      id: newId(), companyId, taskId, authorKind: "agent", authorId, body, createdAt: new Date(date),
    });
    const reviewed = await review("SITE-10", "done", "2026-10-03");
    const open = await review("SITE-11", "in_progress", "2026-10-04");
    const other = await review("SITE-12", "done", "2026-10-05");
    await comment(open, lead.id, "I am still checking the newest readings.", "2026-10-04");
    await comment(other, writer.id, "The writer's report belongs on the full task.", "2026-10-05");
    expect((await progress()).latestStrategyReview).toEqual({ identifier: "SITE-12" });
    const body = "Repeat readers rose after the new guides went out.";
    await comment(reviewed, lead.id, body, "2026-10-02");
    await comment(reviewed, lead.id, "Done.", "2026-10-03");
    expect((await progress()).latestStrategyReview).toEqual({
      identifier: "SITE-10", assessment: { author: { id: lead.id, name: "Editor" }, excerpt: body, at: "2026-10-02T00:00:00.000Z" },
    });

    const opening = "The gains held for a second week.";
    const report = opening + "\n\n| Guide | Readers |\n| --- | --- |\n" + "| A | 10 |\n".repeat(80) + "\nKeep the guides on the schedule.";
    const run = await startRun(ctx, companyId, lead.id, reviewed);
    await ctx.db.update(runs).set({ harness: "codex_local", status: "completed", outcome: "completed", summary: report, finishedAt: new Date("2026-10-03") }).where(eq(runs.id, run.id));
    expect((await progress()).latestStrategyReview?.assessment).toMatchObject({ excerpt: opening, body: report, at: "2026-10-03T00:00:00.000Z" });
  });

  it("includes only running linked tests and active or proposed goals", async () => {
    const makeHypothesis = (scope: "piece" | "team") => ctx.services.hypotheses.propose(companyId, lead.id, {
      businessFunctionId: functionId, title: scope === "piece" ? "Guide length" : "Editorial schedule",
      statement: "Guides bring readers.", measureKey: "readers", expected: { direction: "up", size: "ten percent", showsBy: "2027-01-01" }, scope, evidence: [],
    });
    const piece = await makeHypothesis("piece");
    const team = await makeHypothesis("team");
    const experiment = { companyId, businessFunctionId: functionId, hypothesisId: piece.id, measureId, choiceField: "length", values: ["short", "long"] as [string, string], startedAt: "2026-10-01", reviewOn: "2026-10-15", expected: "More readers" };
    await ctx.db.insert(experiments).values([
      { ...experiment, id: newId(), question: "Does length help?" },
      { ...experiment, id: newId(), question: "Finished test", status: "dropped" },
      { ...experiment, id: newId(), question: "Unlinked test", hypothesisId: null },
    ]);
    const period = { companyId, businessFunctionId: functionId, hypothesisId: team.id, measureKey: "readers", startOn: "2026-10-01", periodDays: 7, reviewOn: "2026-10-22" };
    await ctx.db.insert(teamTests).values([
      { ...period, id: newId(), change: "Publish on Fridays" },
      { ...period, id: newId(), change: "Past the review day", status: "due" },
    ]);
    const goal = { companyId, businessFunctionId: functionId, hypothesisId: piece.id, measureKey: "readers", startValue: 50, target: 100, startOn: "2026-10-01", endOn: "2026-11-01", approach: "Publish guides" };
    await ctx.db.insert(goals).values([
      { ...goal, id: newId(), status: "active" }, { ...goal, id: newId(), status: "proposed" }, { ...goal, id: newId(), status: "met" },
    ]);
    const result = await progress();
    expect(result.runningHypothesisTests).toEqual([
      { hypothesisId: piece.id, title: "Does length help?", reviewOn: experiment.reviewOn },
      { hypothesisId: team.id, title: "Publish on Fridays", reviewOn: period.reviewOn },
    ]);
    expect(result.goals.map(row => row.status).sort()).toEqual(["active", "proposed"]);
    expect(result.goals.every(row => row.hypothesisId === piece.id)).toBe(true);
  });
});

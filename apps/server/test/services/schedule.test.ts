import { and, eq, inArray } from "drizzle-orm";
import { agentWakeupRequests, businessFunctions, commitments, deliverableTypes, newId, rules, taskActivity, taskInteractions, tasks, workProducts } from "@hindsightai/db";
import { MeasureDefine, TaskPatch, type GoalList, type GoalSetResult, type ScheduleResult } from "@hindsightai/shared";
import { writeTestDeliverable, shownRevision, FIRST_TASK, aWrittenTask, boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import type { Logger } from "../../src/log";
import { resumeWorkCapacityWaiters } from "../../src/services/work-capacity";
import { waitingToGoOut } from "../../src/repos/work-product-reads";
import { createScheduleService, endsBeforeResults, startWords } from "../../src/services/schedule";

/** PRD 4.4, 4.5, 5.1 and AC 5, 6 and 9: the lead puts dated work on the schedule with `schedule_work`. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let hypothesisId: string;
let lead: { id: string; apiKey: { token: string } };
let writer: { id: string; apiKey: { token: string } };
let outsider: { id: string; apiKey: { token: string } };

const DAY_MS = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
const at = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "schedule" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
  [lead, writer, outsider] = [await hire("Editor"), await hire("Writer"), await hire("Seller")];
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id, writer.id] });
  await createTeam(ctx, companyId, { name: "Sales", slug: "sales-team", agentIds: [outsider.id] });
  functionId = (await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Site", slug: "site" })).id;
  // A running function: a setup that ends does not release work from backlog under the test.
  await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id, status: "running" }).where(eq(businessFunctions.id, functionId));
  await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
  await ctx.db.insert(deliverableTypes).values({ id: newId(), companyId, businessFunctionId: functionId, key: "article", label: "Article", resultAfterHours: 672 });
  const proposed = await ctx.request(
    "POST",
    "/api/v1/agents/me/hypotheses",
    { businessFunctionId: functionId, title: "Longer pages keep readers", statement: "Readers stay on pages that answer the whole question, so longer pages bring more readers.", measureKey: "readers", expected: { direction: "up", size: "ten percent", showsBy: inDays(28) }, scope: "piece" },
    await on(lead),
  );
  hypothesisId = ((await proposed.json()) as { id: string }).id;
});
afterAll(() => ctx.close());

const on = async (agent: { id: string; apiKey: { token: string } }) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, null)).id);
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const item = (over: Record<string, unknown> = {}) => ({ title: "Write a long page", description: "One long page on the topic.", assignee: { kind: "agent", id: writer.id }, deliverableType: "article", startsAt: at(2), goalId: null, ...over });
const schedule = async (items: Record<string, unknown>[], agent = lead) => ctx.request("POST", "/api/v1/agents/me/schedule", { businessFunctionId: functionId, items }, await on(agent));
const changeScheduled = async (taskId: string, body: Record<string, unknown>, agent = lead) => ctx.request("PATCH", `/api/v1/agents/me/schedule/${taskId}`, body, await on(agent));
const taskRow = async (id: string) => (await ctx.db.select().from(tasks).where(eq(tasks.id, id)))[0]!;
const pendingOf = async (kind: string) => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === kind && row.status === "pending");
const accept = async (id: string) => ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${id}/accept`, await shownRevision(ctx, id));
const dropGoalGuardrail = async () => {
  const [row] = await ctx.db.select().from(rules).where(and(eq(rules.businessFunctionId, functionId), eq(rules.act, "set_goal"), eq(rules.status, "active")));
  await ctx.services.rules.drop(companyId, row!.id, person());
};
const aGoal = async (over: Record<string, unknown> = {}) => {
  const res = await ctx.request("POST", "/api/v1/agents/me/goals", { businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 100, target: 200, startOn: inDays(0), endOn: inDays(60), approach: "Two long pages each week.", reason: "Long pages test the hypothesis.", ...over }, await on(lead));
  return ((await res.json()) as GoalSetResult).goal;
};

describe("POST /agents/me/schedule", () => {
  it("creates one scheduled task for each item, with startsAt and goalId, and wakes nobody", async () => {
    await dropGoalGuardrail();
    const goal = await aGoal();
    const starts = [at(2), at(9), at(16)];
    // An agent of the team that is not the lead gets the lead's answer.
    const res = await schedule(starts.map((startsAt, n) => item({ title: `Long page ${n + 1}`, startsAt, goalId: goal.id })), writer);
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as ScheduleResult;
    expect(body).toMatchObject({ held: false, request: null });
    expect(body.items).toHaveLength(3);
    for (const [n, task] of body.items.entries()) {
      expect(task).toMatchObject({ status: "scheduled", goalId: goal.id, businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } });
      expect(Date.parse(task.startsAt!)).toBe(Date.parse(starts[n]!));
    }
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(inArray(agentWakeupRequests.taskId, body.items.map((task) => task.id)));
    expect(wakes).toEqual([]);
  });

  it("keeps scheduled work out of the inbox", async () => {
    const body = (await (await schedule([item()])).json()) as ScheduleResult;
    const inbox = await ctx.request("GET", "/api/v1/agents/me/inbox", undefined, { authorization: `Bearer ${writer.apiKey.token}` });
    expect(((await inbox.json()) as { items: Array<{ task: { id: string } }> }).items.map((entry) => entry.task.id)).not.toContain(body.items[0]!.id);
  });

  it("refuses an item whose startsAt has passed with 400", async () => {
    const res = await schedule([item(), item({ startsAt: at(-1) })]);
    expect(res.status).toBe(400);
    expect((await res.json()).error.details).toMatchObject({ field: "items.1.startsAt" });
    expect(await ctx.db.select().from(tasks).where(eq(tasks.status, "scheduled"))).toEqual([]);
  });

  it("refuses a deliverable type or a goal that the function does not have with 400", async () => {
    expect((await schedule([item({ deliverableType: "video" })])).status).toBe(400);
    expect((await schedule([item({ goalId: newId() })])).status).toBe(400);
  });

  it("an agent of another team gets 403", async () => {
    expect((await schedule([item()], outsider)).status).toBe(403);
  });

  it("with the boss's rule on schedule_work, answers 202 with one request for the whole list, and the yes puts it on the schedule", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent changes the schedule.", act: "schedule_work" }, person());
    const starts = [at(3), at(10)];
    const res = await schedule(starts.map((startsAt, n) => item({ title: `Long page ${n + 1}`, startsAt })), writer);
    expect(res.status, await res.clone().text()).toBe(202);
    expect((await res.json()) as ScheduleResult).toMatchObject({ held: true, items: [] });
    expect(await ctx.db.select().from(tasks).where(eq(tasks.status, "scheduled"))).toEqual([]);
    const held = await pendingOf("schedule_work");
    expect(held).toHaveLength(1);
    const detail = (held[0]!.payload as { detail: string }).detail;
    for (const [n, startsAt] of starts.entries()) {
      expect(detail).toContain(`Long page ${n + 1}`);
      // The function has no timezone, so the time reads in UTC and the words say UTC.
      expect(detail).toContain(`starts ${startWords(new Date(startsAt), "UTC")}`);
    }
    expect(detail).toMatch(/starts [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{2}:\d{2} UTC/u);
    expect(detail).not.toContain("A yes");
    expect((await accept(held[0]!.id)).status).toBe(200);
    const made = await ctx.db.select().from(tasks).where(eq(tasks.status, "scheduled"));
    expect(made.map((row) => row.title).sort()).toEqual(["Long page 1", "Long page 2"]);
  });

  it("on the yes, moves to backlog the items of a goal that was declined or dropped while the request waited", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent changes the schedule.", act: "schedule_work" }, person());
    const proposed = await aGoal();
    expect((await schedule([item({ title: "Page of the declined goal", goalId: proposed.id }), item({ title: "Page of no goal" })])).status).toBe(202);
    const [goalAsk] = await pendingOf("set_goal");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${goalAsk!.id}/reject`, { reason: "Not now." })).status).toBe(200);
    const [held] = await pendingOf("schedule_work");
    expect((await accept(held!.id)).status).toBe(200);
    const made = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId));
    expect(made.find((row) => row.title === "Page of the declined goal")).toMatchObject({ status: "backlog", goalId: proposed.id });
    expect(made.find((row) => row.title === "Page of no goal")).toMatchObject({ status: "scheduled" });

    await dropGoalGuardrail();
    const active = await aGoal();
    expect((await schedule([item({ title: "Page of the dropped goal", goalId: active.id })])).status).toBe(202);
    expect((await ctx.request("POST", `/api/v1/agents/me/goals/${active.id}/decide`, { status: "dropped", reason: "The site moved." }, await on(lead))).status).toBe(200);
    const [second] = await pendingOf("schedule_work");
    expect((await accept(second!.id)).status).toBe(200);
    const [dropped] = await ctx.db.select().from(tasks).where(eq(tasks.title, "Page of the dropped goal"));
    expect(dropped).toMatchObject({ status: "backlog", goalId: active.id });
  });

  it("lists the goal's scheduled work on the request of a proposed goal", async () => {
    const goal = await aGoal();
    expect(goal.status).toBe("proposed");
    const inbox = `/api/v1/companies/${companyId}/mailbox/conversations`;
    const [pending] = await pendingOf("set_goal");
    const id = (await (await ctx.request("GET", inbox)).json()).aliases["question:" + pending!.id];
    const read = async () => (await ctx.request("GET", inbox + "/" + id)).json();
    const before = await read();
    expect(before.messages[0].body).toContain("No scheduled tasks are linked to this target.");
    await schedule([item({ title: "Long page on reading time", startsAt: at(4), goalId: goal.id })]);
    const [held] = await pendingOf("set_goal");
    const detail = (held!.payload as { detail: string }).detail;
    expect(detail).toContain(`- Long page on reading time, starts ${startWords(new Date(at(4)), "UTC")}`);
    expect(detail).not.toContain("No scheduled tasks are linked to this target.");
    const after = await read();
    expect(after.currentAttemptId).toBe(before.currentAttemptId);
    expect(after.messages[0].body).toContain("Long page on reading time");
    expect(after.messages[0].body).not.toContain("No scheduled tasks are linked to this target.");
  });

  it("warns ends-before-results on the goal's next read when its last result comes after endOn", async () => {
    await dropGoalGuardrail();
    const goal = await aGoal({ endOn: inDays(20) });
    // An article's result shows 672 hours (28 days) after it goes out, so work that starts in 2 days reads after day 20.
    await schedule([item({ startsAt: at(2), goalId: goal.id })]);
    const list = (await (await ctx.request("GET", `/api/v1/agents/me/goals?businessFunctionId=${functionId}`, undefined, await on(lead))).json()) as GoalList;
    expect(list.items.find((row) => row.id === goal.id)?.warnings).toEqual(["ends-before-results"]);
    expect((await ctx.db.select().from(tasks).where(eq(tasks.goalId, goal.id))).map((row) => row.workProductId !== null)).toEqual([true]);
  });
});

/** The article type gets a required identity field and 3 stages: Draft of the Writer, Review of the Editor, Published. */
const anArticleType = async () => {
  const [type] = await ctx.db
    .update(deliverableTypes)
    .set({ fields: [{ name: "search-term", kind: "text", required: true, identity: true, choice: false }] })
    .where(and(eq(deliverableTypes.businessFunctionId, functionId), eq(deliverableTypes.key, "article")))
    .returning();
  const stages = await stagesForType(ctx, companyId, type!.id, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "review", name: "Review", ownerAgentId: lead.id }, { key: "published", name: "Published" }]);
  return { typeId: type!.id, stages };
};
const anOpenArticle = async (typeId: string, fields: Record<string, unknown>) =>
  (await ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId, title: "An open article", fields, source: "person", by: person(), task: FIRST_TASK, scheduled: null }))).workProduct;
const refusalOf = async (res: Response) => ((await res.json()) as { error: { message: string; details: { field: string } } }).error;

describe("the fields of an item", () => {
  it("refuses an item whose required field is not there", async () => {
    await anArticleType();
    const res = await schedule([item({ fields: {} })]);
    expect(res.status).toBe(400);
    expect(await refusalOf(res)).toMatchObject({ message: "search-term is needed", details: { field: "items.0.fields" } });
  });

  it("refuses an item with the identity of an open work product, and gives its id", async () => {
    const { typeId } = await anArticleType();
    const open = await anOpenArticle(typeId, { "search-term": "vector database pricing" });
    const res = await schedule([item({ fields: { "search-term": "vector database pricing" } })]);
    expect(res.status).toBe(400);
    expect(await refusalOf(res)).toMatchObject({ message: `Article "vector database pricing" is open already: work product ${open.id}. An item creates no second work product with that search-term.`, details: { field: "items.0.fields" } });
  });

  it("refuses 2 items of 1 list with the same identity", async () => {
    await anArticleType();
    const same = item({ fields: { "search-term": "agent memory" } });
    const res = await schedule([same, { ...same, title: "Agent memory, again", startsAt: at(9) }]);
    expect(res.status).toBe(400);
    expect(await refusalOf(res)).toMatchObject({ message: 'Items 1 and 2 have the same search-term: "agent memory".', details: { field: "items.1.fields" } });
  });

  it("refuses fields on an item with no type", async () => {
    const res = await schedule([item({ deliverableType: null, fields: { "search-term": "x" } })]);
    expect(res.status).toBe(400);
    expect(await refusalOf(res)).toMatchObject({ message: "An item with no deliverable type takes no fields.", details: { field: "items.0.fields" } });
  });

  it("the held request gives each start in the timezone of the function", async () => {
    await aCommitment({ timezone: "America/Denver" });
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent changes the schedule.", act: "schedule_work" }, person());
    const startsAt = at(3);
    expect((await schedule([item({ title: "Long page 1", startsAt })], writer)).status).toBe(202);
    const [held] = await pendingOf("schedule_work");
    const detail = (held!.payload as { detail: string }).detail;
    expect(detail).toContain(`Long page 1, for Writer, starts ${startWords(new Date(startsAt), "America/Denver")}`);
    expect(detail).toMatch(/starts [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{2}:\d{2} MT/u);
  });

  it("with the boss's rule on schedule_work, the held request keeps the fields of each item", async () => {
    await anArticleType();
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent changes the schedule.", act: "schedule_work" }, person());
    expect((await schedule([item({ fields: { "search-term": "agent memory" } })])).status).toBe(202);
    const [held] = await pendingOf("schedule_work");
    const effect = (held!.payload as { effect: { asks: Array<{ items: Array<{ fields: Record<string, unknown> }> }> } }).effect;
    expect(effect.asks[0]!.items[0]!.fields).toEqual({ "search-term": "agent memory" });
  });
});

const wakesOf = (taskId: string) => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId));
const workProductsOf = (typeId: string) => ctx.db.select().from(workProducts).where(eq(workProducts.typeId, typeId));
const article = (term: string, over: Record<string, unknown> = {}) => item({ title: `Page on ${term}`, description: "1. Read the 3 price pages.", fields: { "search-term": term }, ...over });
/** One scheduled article of the Writer. */
const scheduledArticle = async (over: Record<string, unknown> = {}, term = "vector database pricing") => {
  const res = await schedule([article(term, over)]);
  expect(res.status, await res.clone().text()).toBe(201);
  return ((await res.json()) as ScheduleResult).items[0]!;
};
/** An article that the Editor finished in Review. The rule on a send-out holds it, so it waits for the person. Answers the request. */
const anArticleHeldForThePerson = async (typeId: string, term = "agent memory") => {
  if ((await ctx.services.rules.list(companyId, functionId)).every((rule) => rule.act !== "send_out_deliverable")) await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before a page goes out.", act: "send_out_deliverable" }, person());
  const open = await anOpenArticle(typeId, { "search-term": term });
  await writeTestDeliverable(ctx, companyId, open.id);
  const [draft] = await ctx.db.select().from(tasks).where(eq(tasks.workProductId, open.id));
  const review = await aWrittenTask(ctx, companyId, open.id, "review");
  await ctx.services.tasks.patch(companyId, draft!.id, TaskPatch.parse({ status: "done" }), { kind: "agent", id: writer.id });
  await expect(ctx.services.tasks.patch(companyId, review.id, TaskPatch.parse({ status: "done" }), { kind: "agent", id: lead.id })).rejects.toMatchObject({ code: "held" });
  const request = (await pendingOf("send_out")).find(r => r.taskId === review.id);
  expect(request, "the send-out is held").toBeDefined();
  return { workProductId: open.id, requestId: request!.id };
};

describe("an item with a type creates its work product", () => {
  const holdTheSchedule = () => ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before an agent changes the schedule.", act: "schedule_work" }, person());

  it("creates the work product in its first stage, with the item as its scheduled first task", async () => {
    const { typeId, stages } = await anArticleType();
    const task = await scheduledArticle({ title: "Vector database pricing" });
    const [workProduct] = await ctx.db.select().from(workProducts).where(eq(workProducts.id, task.workProductId!));
    expect(workProduct).toMatchObject({ title: "Vector database pricing", typeId, stageId: stages.get("draft"), fields: { "search-term": "vector database pricing" }, source: "agent", createdByKind: "agent", createdById: lead.id, sentOutAt: null, closedAt: null });
    expect(await taskRow(task.id)).toMatchObject({ status: "scheduled", title: "Vector database pricing", description: "1. Read the 3 price pages.", assigneeId: writer.id, createdByKind: "agent", createdById: lead.id, workProductStageId: stages.get("draft") });
    expect(await wakesOf(task.id)).toHaveLength(0);
  });

  it("retries an aborted scheduling transaction with exactly one committed work product and task", async () => {
    const { typeId } = await anArticleType();
    const create = ctx.services.workProducts.createWithin;
    const first = vi.spyOn(ctx.services.workProducts, "createWithin").mockImplementationOnce(async (tx, input) => {
      await create(tx, input);
      throw Object.assign(new Error("deadlock detected"), { code: "40P01" });
    });
    try {
      const task = await scheduledArticle();
      expect((await workProductsOf(typeId)).map(row => row.id)).toEqual([task.workProductId]);
      expect(await ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.workProductId, task.workProductId!))).toEqual([{ id: task.id }]);
    } finally {
      first.mockRestore();
    }
  });

  it("at the start time the task goes to todo and its assignee wakes, and no second work product exists", async () => {
    const { typeId } = await anArticleType();
    const task = await scheduledArticle();
    expect(await ctx.services.schedule.startDue(new Date(Date.parse(task.startsAt!) + 1000))).toBe(1);
    expect(await taskRow(task.id)).toMatchObject({ status: "todo" });
    expect((await wakesOf(task.id)).map((wake) => [wake.agentId, wake.reason])).toEqual([[writer.id, "scheduled_start"]]);
    expect(await workProductsOf(typeId)).toHaveLength(1);
  });

  it("gives the first task to the assignee of the item, also when the first stage has another owner or no owner", async () => {
    const { stages } = await anArticleType();
    const ofLead = await scheduledArticle({ assignee: { kind: "agent", id: lead.id } });
    expect(await taskRow(ofLead.id)).toMatchObject({ assigneeId: lead.id, workProductStageId: stages.get("draft") });
    await ctx.db.insert(deliverableTypes).values({ id: newId(), companyId, businessFunctionId: functionId, key: "note", label: "Note" });
    const noStage = ((await (await schedule([item({ deliverableType: "note" })])).json()) as ScheduleResult).items[0]!;
    expect(await taskRow(noStage.id)).toMatchObject({ status: "scheduled", assigneeId: writer.id, workProductStageId: null });
    expect(noStage.workProductId).not.toBeNull();
  });

  it("an item with no type creates a task and no work product", async () => {
    const res = await schedule([item({ deliverableType: null })]);
    expect(((await res.json()) as ScheduleResult).items[0]!.workProductId).toBeNull();
    expect(await ctx.db.select().from(workProducts)).toHaveLength(0);
  });

  it("refuses an item with a type and no description", async () => {
    await anArticleType();
    const res = await schedule([article("agent memory", { description: "" })]);
    expect(res.status).toBe(400);
    expect(await refusalOf(res)).toMatchObject({ message: "An item with a deliverable type needs a description. The description is the first task of the work product.", details: { field: "items.0.description" } });
  });

  it("a cancel of a scheduled item stops its work product, and wakes nobody", async () => {
    await anArticleType();
    const task = await scheduledArticle();
    expect((await changeScheduled(task.id, { cancel: true })).status).toBe(200);
    const [workProduct] = await ctx.db.select().from(workProducts).where(eq(workProducts.id, task.workProductId!));
    expect(workProduct!.closedAt).not.toBeNull();
    expect(workProduct!.stopReason).toBe("The item was taken off the schedule.");
    expect((await taskRow(task.id)).status).toBe("cancelled");
    expect(await wakesOf(task.id)).toHaveLength(0);
  });

  it("with the boss's rule on schedule_work, no work product exists while the request waits, and the yes creates 1 for each item with a type", async () => {
    const { typeId } = await anArticleType();
    await holdTheSchedule();
    expect((await schedule([article("agent memory"), article("vector database pricing", { startsAt: at(9) }), item({ deliverableType: null, title: "Read the numbers" })])).status).toBe(202);
    expect(await workProductsOf(typeId)).toHaveLength(0);
    const [held] = await pendingOf("schedule_work");
    expect((await accept(held!.id)).status).toBe(200);
    expect((await workProductsOf(typeId)).map((row) => row.fields["search-term"]).sort()).toEqual(["agent memory", "vector database pricing"]);
    expect(await ctx.db.select().from(tasks).where(eq(tasks.status, "scheduled"))).toHaveLength(3);
  });

  it("the yes fails with the identity sentence when a work product with that identity opened while the request waited", async () => {
    const { typeId } = await anArticleType();
    await holdTheSchedule();
    expect((await schedule([article("agent memory")])).status).toBe(202);
    const open = await anOpenArticle(typeId, { "search-term": "agent memory" });
    const [held] = await pendingOf("schedule_work");
    await accept(held!.id);
    const [decided] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, held!.id));
    expect(decided!.result).toMatchObject({ effectState: "failed", effectError: `Article "agent memory" is open already: work product ${open.id}. An item creates no second work product with that search-term.` });
    expect(await workProductsOf(typeId)).toHaveLength(1);
  });

  it("refuses an item with the identity of an item that waits for the boss", async () => {
    await anArticleType();
    await holdTheSchedule();
    expect((await schedule([article("agent memory")])).status).toBe(202);
    const res = await schedule([article("vector database pricing"), article("agent memory", { startsAt: at(9) })], writer);
    expect(res.status).toBe(400);
    expect(await refusalOf(res)).toMatchObject({ message: 'Item 2 has the same search-term as an item that waits for the boss: "agent memory".', details: { field: "items.1.fields" } });
  });

  it("the result check of a scheduled work product gets the goal of the item", async () => {
    await dropGoalGuardrail();
    const goal = await aGoal();
    await anArticleType();
    const task = await scheduledArticle({ goalId: goal.id });
    await ctx.services.schedule.startDue(new Date(Date.parse(task.startsAt!) + 1000));
    const move = (toStageKey: string, by: { id: string }) =>
      ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: task.workProductId!, toStageKey, by: { kind: "agent", id: by.id }, note: null, task: { title: `Do ${toStageKey}`, description: "Read the work product first." } }));
    await move("review", writer);
    await ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: task.workProductId!, toStageKey: "published", by: person(), note: null }));
    const [check] = await ctx.db.select().from(tasks).where(eq(tasks.resultOfWorkProductId, task.workProductId!));
    expect(check).toMatchObject({ status: "scheduled", goalId: goal.id });
  });
});

/** The commitment of the function: a rate of 3 in 7 days and no cap, unless `over` says so. */
const aCommitment = (over: Partial<typeof commitments.$inferInsert> = {}) => ctx.db.insert(commitments).values({ id: newId(), companyId, businessFunctionId: functionId, kind: "rate", count: 3, periodMinutes: 7 * 24 * 60, ...over });

describe("the rate of the commitment", () => {
  const days = (from: number, count: number) => Array.from({ length: count }, (_, n) => item({ title: `Long page ${from + n}`, startsAt: at(from + n) }));

  it("refuses the fourth item in 7 days, and gives the span that is full", async () => {
    await aCommitment();
    expect((await schedule(days(2, 3))).status).toBe(201);
    const res = await schedule(days(5, 1));
    expect(res.status).toBe(400);
    const refusal = await refusalOf(res);
    expect(refusal.details.field).toBe("items.0.startsAt");
    expect(refusal.message).toBe(`The commitment is 3 work products in 7 days. ${inDays(2)} to ${inDays(8)} already has 3.`);
    expect(await ctx.db.select().from(workProducts)).toHaveLength(3);
  });

  it("accepts the fourth item 7 days after the first", async () => {
    await aCommitment();
    expect((await schedule(days(2, 3))).status).toBe(201);
    expect((await schedule(days(9, 1))).status).toBe(201);
  });

  it("accepts 9 items in 9 days when the function has no commitment", async () => {
    expect((await schedule(days(2, 9))).status).toBe(201);
  });

  it("does not count a cancelled item, and does not count an item with no type", async () => {
    await aCommitment();
    const made = ((await (await schedule(days(2, 3))).json()) as ScheduleResult).items;
    expect((await changeScheduled(made[0]!.id, { cancel: true })).status).toBe(200);
    expect((await schedule([item({ deliverableType: null, startsAt: at(5), title: "Read the numbers" })])).status).toBe(201);
    expect((await schedule(days(5, 1))).status).toBe(201);
  });

  it("checks the rate only for a commitment of the kind rate", async () => {
    await aCommitment({ kind: "response_window", count: null, periodMinutes: null, withinMinutes: 60 });
    expect((await schedule(days(2, 5))).status).toBe(201);
  });
});

describe("PATCH /agents/me/schedule/{taskId}", () => {
  it("moves a scheduled task, and cancel sets cancelled", async () => {
    const [first, second] = ((await (await schedule([item(), item({ title: "Second page" })])).json()) as ScheduleResult).items;
    const later = at(5);
    const moved = await changeScheduled(first!.id, { startsAt: later }, writer);
    expect(moved.status, await moved.clone().text()).toBe(200);
    expect((await taskRow(first!.id)).startsAt?.getTime()).toBe(Date.parse(later));
    expect((await changeScheduled(second!.id, { cancel: true })).status).toBe(200);
    expect(await taskRow(second!.id)).toMatchObject({ status: "cancelled" });
  });

  it("refuses a start time that has passed with 400, and a task that is not scheduled with 409", async () => {
    const [first] = ((await (await schedule([item()])).json()) as ScheduleResult).items;
    expect((await changeScheduled(first!.id, { startsAt: at(-1) })).status).toBe(400);
    await ctx.db.update(tasks).set({ status: "todo" }).where(eq(tasks.id, first!.id));
    expect((await changeScheduled(first!.id, { startsAt: at(5) })).status).toBe(409);
  });
});

describe("an agent and a scheduled task", () => {
  it("cannot check the task out before its start, and gets 409", async () => {
    const [first] = ((await (await schedule([item()])).json()) as ScheduleResult).items;
    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${first!.id}/checkout`, {}, await on(writer));
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe("The task starts at its time. Move it with change_scheduled_work.");
    expect(await taskRow(first!.id)).toMatchObject({ status: "scheduled" });
  });

  it("cannot move the status out of scheduled with PATCH, and gets 409", async () => {
    const [first] = ((await (await schedule([item()])).json()) as ScheduleResult).items;
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${first!.id}`, { status: "todo" }, await on(writer));
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe("The task starts at its time. Move it with change_scheduled_work.");
    expect(await taskRow(first!.id)).toMatchObject({ status: "scheduled" });
    // The agent may still change the title.
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${first!.id}`, { title: "A longer page" }, await on(writer))).status).toBe(200);
    // The person may still move it.
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${first!.id}`, { status: "todo" })).status).toBe(200);
  });
});

describe("the boss's PATCH /tasks/{id}", () => {
  it("moves a scheduled task with startsAt, and cancels it with the status", async () => {
    const [first, second] = ((await (await schedule([item(), item({ title: "Second page" })])).json()) as ScheduleResult).items;
    const later = at(6);
    const moved = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${first!.id}`, { startsAt: later });
    expect(moved.status, await moved.clone().text()).toBe(200);
    expect((await taskRow(first!.id)).startsAt?.getTime()).toBe(Date.parse(later));
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${first!.id}`, { startsAt: at(-1) })).status).toBe(400);
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${second!.id}`, { status: "cancelled" })).status).toBe(200);
    expect(await taskRow(second!.id)).toMatchObject({ status: "cancelled" });
  });

  it("starts a scheduled task early with status todo, and wakes its agent once with scheduled_start", async () => {
    const [first] = ((await (await schedule([item()])).json()) as ScheduleResult).items;
    const wakes = async () => (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, first!.id))).filter((wake) => wake.reason === "scheduled_start");
    expect(await wakes()).toEqual([]);
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${first!.id}`, { status: "todo" })).status).toBe(200);
    expect(await wakes()).toEqual([expect.objectContaining({ agentId: writer.id })]);
  });
});

describe("the task read", () => {
  /** PRD 4.4: the Scheduled column names the goal of each item, and says when the goal waits for a yes. */
  it("names the goal of a scheduled task, and says while the goal is proposed", async () => {
    const goal = await aGoal();
    expect(goal.status).toBe("proposed");
    const [first] = ((await (await schedule([item({ goalId: goal.id })])).json()) as ScheduleResult).items;
    const read = async () => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${first!.id}`)).json()) as { goal: { id: string; measureKey: string; target: number; proposed: boolean } | null };
    expect((await read()).goal).toMatchObject({ measureKey: "readers", target: 200, proposed: true });
    const held = (await pendingOf("set_goal")).find((row) => JSON.stringify(row.payload).includes(goal.id));
    expect((await accept(held!.id)).status).toBe(200);
    expect((await read()).goal).toMatchObject({ proposed: false });
  });
});

describe("endsBeforeResults", () => {
  const goal = { id: "g1", endOn: "2026-12-01" };
  const typesById = new Map([["t-article", { resultAfterHours: 672 }], ["t-post", { resultAfterHours: 2 }]]);
  it("is true when the last item's start plus the result wait of its type comes after the end of endOn", () => {
    expect(endsBeforeResults(goal, [{ goalId: "g1", startsAt: new Date("2026-11-10T09:00:00Z"), typeId: "t-article" }], typesById)).toBe(true);
    expect(endsBeforeResults(goal, [{ goalId: "g1", startsAt: new Date("2026-11-30T09:00:00Z"), typeId: "t-post" }], typesById)).toBe(false);
  });
  it("reads an item with no type as a result at its start, and leaves out items of other goals", () => {
    expect(endsBeforeResults(goal, [{ goalId: "g1", startsAt: new Date("2026-12-01T23:00:00Z"), typeId: null }], typesById)).toBe(false);
    expect(endsBeforeResults(goal, [{ goalId: "g1", startsAt: new Date("2026-12-02T01:00:00Z"), typeId: null }], typesById)).toBe(true);
    expect(endsBeforeResults(goal, [{ goalId: "g2", startsAt: new Date("2027-01-10T09:00:00Z"), typeId: "t-article" }], typesById)).toBe(false);
  });
  it("writes a start time as the day, the clock and the zone of the function", () => {
    const at = new Date("2026-11-21T16:00:00Z");
    expect(startWords(at, "America/Denver")).toBe("Nov 21, 2026, 09:00 MT");
    expect(startWords(at, "UTC")).toBe("Nov 21, 2026, 16:00 UTC");
    // The day is the day of the zone: 01:00 UTC is the evening before in Denver.
    expect(startWords(new Date("2026-11-22T01:00:00Z"), "America/Denver")).toBe("Nov 21, 2026, 18:00 MT");
  });

  it("ends the goal at the end of its end day in the function's timezone", () => {
    // 2026-12-02 01:00 UTC is 2026-12-01 19:00 in Chicago, so the goal has not ended there yet.
    expect(endsBeforeResults(goal, [{ goalId: "g1", startsAt: new Date("2026-12-02T01:00:00Z"), typeId: null }], typesById, "America/Chicago")).toBe(false);
    expect(endsBeforeResults(goal, [{ goalId: "g1", startsAt: new Date("2026-12-02T07:00:00Z"), typeId: null }], typesById, "America/Chicago")).toBe(true);
  });
});

describe("schedule.startDue", () => {
  /** Puts work on the schedule and moves its start to `startsAt`, as if the time came. */
  const due = async (startsAt: Date, over: Record<string, unknown> = {}) => {
    const [task] = ((await (await schedule([item(over)])).json()) as ScheduleResult).items;
    await ctx.db.update(tasks).set({ startsAt }).where(eq(tasks.id, task!.id));
    return task!;
  };
  const startWakes = async (taskId: string) => (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId))).filter((wake) => wake.reason === "scheduled_start");

  it("moves each due task to todo with an activity row and a scheduled_start wake, and leaves a task in the future", async () => {
    const now = new Date();
    const started = await due(new Date(now.getTime() - 60_000));
    const later = await due(new Date(now.getTime() + DAY_MS), { title: "Later page" });
    expect(await ctx.services.schedule.startDue(now)).toBe(1);
    expect(await taskRow(started.id)).toMatchObject({ status: "todo" });
    expect(await taskRow(later.id)).toMatchObject({ status: "scheduled" });
    expect(await startWakes(started.id)).toEqual([expect.objectContaining({ agentId: writer.id })]);
    expect(await startWakes(later.id)).toEqual([]);
    const activity = await ctx.db.select().from(taskActivity).where(and(eq(taskActivity.taskId, started.id), eq(taskActivity.kind, "status_changed")));
    expect(activity.map((row) => row.data)).toEqual([expect.objectContaining({ before: "scheduled", after: "todo" })]);
  });

  it("starts each task once when two calls run at the same time", async () => {
    const now = new Date();
    const made = [await due(new Date(now.getTime() - 60_000)), await due(new Date(now.getTime() - 60_000), { title: "Second page" })];
    const counts = await Promise.all([ctx.services.schedule.startDue(now), ctx.services.schedule.startDue(now)]);
    expect(counts[0]! + counts[1]!).toBe(2);
    for (const task of made) expect(await startWakes(task.id)).toHaveLength(1);
  });

  const quietLog = (): Logger & { errors: Record<string, unknown>[] } => {
    const errors: Record<string, unknown>[] = [];
    return { debug: () => {}, info: () => {}, warn: () => {}, error: (_msg, meta) => errors.push(meta ?? {}), errors };
  };

  it("starts the other due tasks when one task fails, and logs the id of the task that failed", async () => {
    const now = new Date();
    const made = [await due(new Date(now.getTime() - 3_000)), await due(new Date(now.getTime() - 2_000), { title: "Second page" }), await due(new Date(now.getTime() - 1_000), { title: "Third page" })];
    const bad = made[1]!.id;
    const log = quietLog();
    const service = createScheduleService({
      db: ctx.db,
      blockers: ctx.services.blockers,
      log,
      tasks: {
        startScheduledWithin: async (tx, orgId, taskId) => {
          const started = await ctx.services.tasks.startScheduledWithin(tx, orgId, taskId);
          if (taskId === bad) throw new Error("the wake failed");
          return started;
        },
      },
    });
    expect(await service.startDue(now)).toBe(2);
    expect(await taskRow(made[0]!.id)).toMatchObject({ status: "todo" });
    expect(await taskRow(made[2]!.id)).toMatchObject({ status: "todo" });
    // The savepoint of the bad task rolls back its own change and nothing else.
    expect(await taskRow(bad)).toMatchObject({ status: "scheduled" });
    expect(await startWakes(bad)).toEqual([]);
    expect(log.errors).toEqual([expect.objectContaining({ taskId: bad })]);
  });

  it("starts at most the limit of tasks on one tick, and the rest on the next tick", async () => {
    const now = new Date();
    const made = [];
    for (let i = 0; i < 3; i += 1) made.push(await due(new Date(now.getTime() - 3_000 + i * 1_000), { title: `Page ${i}` }));
    const service = createScheduleService({ db: ctx.db, log: quietLog(), tasks: ctx.services.tasks, blockers: ctx.services.blockers, startsPerTick: 2 });
    expect(await service.startDue(now)).toBe(2);
    expect(await taskRow(made[2]!.id)).toMatchObject({ status: "scheduled" });
    expect(await service.startDue(now)).toBe(1);
    for (const task of made) expect(await taskRow(task.id)).toMatchObject({ status: "todo" });
  });

  it("tries a task that failed after the tasks that did not, so failing tasks do not hold the others back", async () => {
    const now = new Date();
    const made = [];
    for (let i = 0; i < 5; i += 1) made.push(await due(new Date(now.getTime() - 5_000 + i * 1_000), { title: `Page ${i}` }));
    // The two oldest tasks fail each time. With two starts a tick, they would fill every tick.
    const bad = new Set([made[0]!.id, made[1]!.id]);
    const tried: string[][] = [];
    let tick: string[] = [];
    const service = createScheduleService({
      db: ctx.db,
      blockers: ctx.services.blockers,
      log: quietLog(),
      startsPerTick: 2,
      tasks: {
        startScheduledWithin: async (tx, orgId, taskId) => {
          tick.push(taskId);
          if (bad.has(taskId)) throw new Error("the wake failed");
          return ctx.services.tasks.startScheduledWithin(tx, orgId, taskId);
        },
      },
    });
    const run = async () => {
      tick = [];
      const started = await service.startDue(now);
      tried.push(tick);
      return started;
    };
    expect(await run()).toBe(0);
    expect(await run()).toBe(2);
    expect(tried[1]).toEqual([made[2]!.id, made[3]!.id]);
    // The last good task goes first. Then the failed task that failed first is tried again.
    expect(await run()).toBe(1);
    expect(tried[2]).toEqual([made[4]!.id, made[0]!.id]);
    // Each failed task gets its turn, the one that failed longest ago first.
    expect(await run()).toBe(0);
    expect(tried[3]).toEqual([made[1]!.id, made[0]!.id]);
    bad.clear();
    expect(await run()).toBe(2);
    for (const task of made) expect(await taskRow(task.id)).toMatchObject({ status: "todo" });
  });

  describe("the cap of the commitment", () => {
    const after = (task: { startsAt: string | null }) => new Date(Date.parse(task.startsAt!) + 1000);

    it("wakes the oldest eligible assignment once when any finished product frees room", async () => {
      const { typeId } = await anArticleType();
      await aCommitment({ wipCap: 2 });
      const first = await anArticleHeldForThePerson(typeId, "first");
      const other = await anArticleHeldForThePerson(typeId, "second");
      async function park(title: string) {
        const id = newId();
        await ctx.db.insert(tasks).values({ id, companyId, identifier: title, title, status: "in_progress", businessFunctionId: functionId, assigneeKind: "agent", assigneeId: writer.id });
        await ctx.services.blockers.block(null, { companyId, taskId: id, cause: "wip_cap", params: { capacityFunctionId: functionId, waiting: 2, cap: 2 } });
        return id;
      }
      const oldest = await park("Queued first");
      const next = await park("Queued second");
      const sweep = () => resumeWorkCapacityWaiters(ctx.db, ctx.services.wakes);
      await sweep();
      expect(await wakesOf(oldest)).toHaveLength(0);
      // Lowering the limit updates the recorded wait, without moving the assignment in the queue.
      const since = (await taskRow(oldest)).blockedSince;
      await ctx.db.update(commitments).set({ wipCap: 1 }).where(eq(commitments.businessFunctionId, functionId));
      await sweep();
      expect(await taskRow(oldest)).toMatchObject({ blockedSince: since, blockedReasonParams: { waiting: 2, cap: 1 } });
      await ctx.db.update(commitments).set({ wipCap: 2 }).where(eq(commitments.businessFunctionId, functionId));
      expect((await accept(other.requestId)).status).toBe(200);
      await Promise.all([sweep(), sweep()]);
      expect((await taskRow(oldest)).blockedReasonCode).toBeNull();
      expect((await wakesOf(oldest)).map(w => w.payload)).toEqual([expect.objectContaining({ capacityFunctionId: functionId })]);
      expect(await wakesOf(next)).toHaveLength(0);
      // Once the first resume is admitted, unfinished research consumes no finished-work capacity.
      await ctx.db.update(agentWakeupRequests).set({ status: "done" }).where(eq(agentWakeupRequests.taskId, oldest));
      await sweep();
      expect(await wakesOf(next)).toHaveLength(1);
      expect((await pendingOf("send_out")).some(r => r.id === first.requestId)).toBe(true);
    });

    it("does not start a due task while the cap is full, and says why on the task", async () => {
      const { typeId } = await anArticleType();
      await aCommitment({ wipCap: 1 });
      await anArticleHeldForThePerson(typeId);
      expect(await waitingToGoOut(ctx.db, companyId, functionId)).toBe(1);
      const task = await scheduledArticle();
      expect(await ctx.services.schedule.startDue(after(task))).toBe(0);
      expect(await taskRow(task.id)).toMatchObject({ status: "scheduled", blockedReasonCode: "wip_cap", blockedReasonParams: { waiting: 1, cap: 1 } });
      expect(await wakesOf(task.id)).toHaveLength(0);
      // The next tick writes no second blocker.
      expect(await ctx.services.schedule.startDue(after(task))).toBe(0);
      expect((await ctx.db.select().from(taskActivity).where(and(eq(taskActivity.taskId, task.id), eq(taskActivity.kind, "blocked")))).length).toBe(1);
    });

    it("starts it on the next tick after one goes out, and clears the reason", async () => {
      const { typeId } = await anArticleType();
      await aCommitment({ wipCap: 1 });
      const held = await anArticleHeldForThePerson(typeId);
      const task = await scheduledArticle();
      await ctx.services.schedule.startDue(after(task));
      expect((await accept(held.requestId)).status).toBe(200);
      expect(await waitingToGoOut(ctx.db, companyId, functionId)).toBe(0);
      expect(await ctx.services.schedule.startDue(after(task))).toBe(1);
      expect(await taskRow(task.id)).toMatchObject({ status: "todo", blockedReasonCode: null });
      expect((await wakesOf(task.id)).map((wake) => wake.reason)).toEqual(["scheduled_start"]);
    });

    it("a task that waits for the cap does not stop a plain task that is due", async () => {
      const { typeId } = await anArticleType();
      await aCommitment({ wipCap: 1 });
      await anArticleHeldForThePerson(typeId);
      const waits = await scheduledArticle({ startsAt: at(1) });
      const plain = ((await (await schedule([item({ deliverableType: null, title: "Read the numbers", startsAt: at(2) })])).json()) as ScheduleResult).items[0]!;
      // 1 start for each tick: the task that waits for the cap comes after the plain task, also with an earlier start.
      const service = createScheduleService({ db: ctx.db, log: quietLog(), tasks: ctx.services.tasks, blockers: ctx.services.blockers, startsPerTick: 1 });
      expect(await service.startDue(after(plain))).toBe(0);
      expect(await taskRow(waits.id)).toMatchObject({ status: "scheduled", blockedReasonCode: "wip_cap" });
      expect(await service.startDue(after(plain))).toBe(1);
      expect(await taskRow(plain.id)).toMatchObject({ status: "todo" });
    });

    it("starts each task when the function has no cap", async () => {
      const { typeId } = await anArticleType();
      await aCommitment();
      await anArticleHeldForThePerson(typeId);
      const task = await scheduledArticle();
      expect(await ctx.services.schedule.startDue(after(task))).toBe(1);
    });
  });

  it("keeps the work of a proposed goal scheduled past its start", async () => {
    const goal = await aGoal();
    expect(goal.status).toBe("proposed");
    const task = await due(new Date(Date.now() - DAY_MS), { goalId: goal.id });
    expect(await ctx.services.schedule.startDue(new Date())).toBe(0);
    expect(await taskRow(task.id)).toMatchObject({ status: "scheduled" });
  });

  it("moves the work of a goal that becomes active late by the time it waited, and keeps the spacing", async () => {
    const goal = await aGoal();
    const now = Date.now();
    const first = await due(new Date(now - 3 * DAY_MS), { goalId: goal.id });
    const second = await due(new Date(now + 4 * DAY_MS), { goalId: goal.id, title: "Second page" });
    const [held] = await pendingOf("set_goal");
    expect((await accept(held!.id)).status).toBe(200);
    const [a, b] = [(await taskRow(first.id)).startsAt!.getTime(), (await taskRow(second.id)).startsAt!.getTime()];
    // The first item was 3 days late, so each item moves 3 days. The gap of 7 days stays.
    expect(Math.abs(a - now)).toBeLessThan(60_000);
    expect(b - a).toBe(7 * DAY_MS);
  });

  it("moves the scheduled work of a declined or a dropped goal to backlog", async () => {
    const proposed = await aGoal();
    const waiting = await due(new Date(Date.now() + DAY_MS), { goalId: proposed.id });
    const [held] = await pendingOf("set_goal");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held!.id}/reject`, { reason: "Not now." })).status).toBe(200);
    expect(await taskRow(waiting.id)).toMatchObject({ status: "backlog" });

    await dropGoalGuardrail();
    const active = await aGoal();
    const planned = await due(new Date(Date.now() + DAY_MS), { goalId: active.id });
    expect((await ctx.request("POST", `/api/v1/agents/me/goals/${active.id}/decide`, { status: "dropped", reason: "The site moved." }, await on(lead))).status).toBe(200);
    expect(await taskRow(planned.id)).toMatchObject({ status: "backlog" });
  });
});

import { and, eq } from "drizzle-orm";
import type { RetainItem } from "@hindsight-os/hindsight-client";
import { businessFunctions, goalPaces, goals, hypotheses, lessonInputs, measures, facts, newId, skills, tasks } from "@hindsight-os/db";
import { MeasureDefine } from "@hindsight-os/shared";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

// A test waits up to 5 s for a retain that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/** Plan Part M, Task M2, PRD 4.15.1 and AC 23: each outcome event carries its kind and its static tags. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let pageTypeId: string;
let hypothesisId: string;
let lead: { id: string; apiKey: { token: string } };
let writer: { id: string; apiKey: { token: string } };

const BANK = "hos-acme-site-team";
const DAY_MS = 86_400_000;
const dayAt = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "memoryoutcome" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
  [lead, writer] = [await hire("Editor"), await hire("Writer")];
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id, writer.id] });
  const made = await createBusinessFunction(ctx, companyId, {
    teamId: team.id,
    name: "Site",
    slug: "site",
    deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [{ name: "topic", kind: "text", required: true, identity: true }, { name: "length", kind: "text", choice: true }] }],
  });
  functionId = made.id;
  pageTypeId = made.deliverableTypes[0]!.id;
  await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id, status: "running" }).where(eq(businessFunctions.id, functionId));
  await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
  hypothesisId = newId();
  await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId, teamId: team.id, businessFunctionId: functionId, slug: "long-pages", title: "Long pages", statement: "Long pages keep readers.", measureKey: "readers", expected: {}, scope: "team", status: "testing" });
});
afterAll(() => ctx.close());

const on = async (agent: { id: string; apiKey: { token: string } }) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, null)).id);
const aGoal = async (over: Partial<typeof goals.$inferInsert> = {}) => {
  const id = newId();
  await ctx.db.insert(goals).values({ id, companyId, businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 100, target: 200, startOn: dayAt(-7), endOn: dayAt(60), approach: "Two long pages each week.", status: "active", ...over });
  return id;
};
const aTask = async (over: { goalId?: string | null; openedWith?: "strategy_review" | "goal_ended" | null; assignee?: string } = {}) =>
  ctx.db.transaction((tx) =>
    ctx.services.tasks.createWithin(
      tx,
      companyId,
      { title: "A task", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: over.assignee ?? writer.id }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId },
      null,
      { silentAssign: true, goalId: over.goalId ?? null, ...(over.openedWith ? { openedWith: over.openedWith } : {}) },
    ),
  );

/** Every item of a kind. The retains run after the commit, so this waits for `n` of them, bounded. */
async function ofKind(kind: string, n = 1): Promise<RetainItem[]> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const items = ctx.hindsight.retained(BANK).filter((item) => item.tags.includes(`kind:${kind}`));
    if (items.length >= n || Date.now() > deadline) return items;
    await new Promise((r) => setTimeout(r, 10));
  }
}
async function retainedAs(documentId: string): Promise<RetainItem | undefined> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const item = ctx.hindsight.retained(BANK).find((i) => i.documentId === documentId);
    if (item || Date.now() > deadline) return item;
    await new Promise((r) => setTimeout(r, 10));
  }
}
const settle = () => new Promise((r) => setTimeout(r, 100));

/**
 * Memory that learns, Task L3: a verdict refreshed the team's models, and a comment or an answer did not. The next
 * run then read models that left out what the person just said. A refresh is an LLM call, so one team refreshes at
 * most once in 10 minutes after comments and answers.
 */
describe("a comment and an answer refresh the team's models", () => {
  const refreshesOfWhatWorks = () => ctx.hindsight.banks.get(BANK)?.models.get(`what-works-${functionId}`)?.refreshes ?? 0;
  async function refreshedFrom(before: number): Promise<number> {
    const deadline = Date.now() + 5000;
    while (refreshesOfWhatWorks() === before && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    return refreshesOfWhatWorks();
  }

  it("a person's comment refreshes What works, and a burst of comments refreshes it once", async () => {
    await ctx.services.memory.createWhatWorks(companyId, functionId);
    const task = await aTask();
    const before = refreshesOfWhatWorks();
    const comment = (body: string) => ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body });
    expect((await comment("Never praise a competitor.")).status).toBe(201);
    expect(await refreshedFrom(before)).toBe(before + 1);
    for (const body of ["Again: never praise a competitor.", "Put ours first.", "Same metric only."]) expect((await comment(body)).status).toBe(201);
    await ofKind("feedback", 4);
    await settle();
    expect(refreshesOfWhatWorks()).toBe(before + 1);
  });

  /** The review of L3: a team holds two functions. A comment on A, then B, then A must refresh the models of both. */
  it("comments on two functions of one team, in the order A, B, A, refresh the models of both", async () => {
    const [fn] = await ctx.db.select({ teamId: businessFunctions.teamId }).from(businessFunctions).where(eq(businessFunctions.id, functionId));
    const other = await createBusinessFunction(ctx, companyId, { teamId: fn!.teamId, name: "Docs", slug: "docs", deliverableTypes: [{ key: "doc", label: "Doc", isDeliverable: true, fields: [{ name: "topic", kind: "text", required: true, identity: true }] }] });
    await ctx.services.memory.createWhatWorks(companyId, functionId);
    await ctx.services.memory.createWhatWorks(companyId, other.id);
    const refreshesOf = (id: string) => ctx.hindsight.banks.get(BANK)?.models.get(`what-works-${id}`)?.refreshes ?? 0;
    const onA = await aTask();
    const onB = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "A docs task", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: writer.id }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: other.id }, null, { silentAssign: true }),
    );
    const before = { a: refreshesOf(functionId), b: refreshesOf(other.id) };
    const comment = (taskId: string, body: string) => ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${taskId}/comments`, { body });
    for (const [taskId, body] of [[onA.id, "Put ours first."], [onB.id, "Name the version."], [onA.id, "Same metric only."]] as const) expect((await comment(taskId, body)).status).toBe(201);
    const deadline = Date.now() + 5000;
    while ((refreshesOf(functionId) === before.a || refreshesOf(other.id) === before.b) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    expect(refreshesOf(functionId)).toBe(before.a + 1);
    expect(refreshesOf(other.id)).toBe(before.b + 1);
  });

  it("a person's answer to an agent's question refreshes What works", async () => {
    await ctx.services.memory.createWhatWorks(companyId, functionId);
    const task = await aTask();
    const asked = await ctx.services.interactions.ask(companyId, writer.id, task.id, null, {
      kind: "questions",
      title: "Which hook?",
      payload: { questions: [{ id: "hook", prompt: "Which hook leads?", selectionMode: "single", required: true, allowOther: true, options: [{ id: "price", label: "The price" }] }] },
    } as never);
    const before = refreshesOfWhatWorks();
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/respond`, { answers: [{ questionId: "hook", optionIds: ["price"], otherText: "Lead with the problem." }] });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await refreshedFrom(before)).toBe(before + 1);
  });
});

describe("the events of the loop", () => {
  it("the north star set by the person is retained once, with kind:north-star, fn and measure", async () => {
    const set = await ctx.services.northStars.set(companyId, functionId, { statement: "More people read the site.", measureKey: "readers", doneValue: 1000 });
    const items = await ofKind("north-star");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ documentId: `north-star:${set.id}` });
    expect(items[0]!.tags).toEqual(expect.arrayContaining(["kind:north-star", "fn:site", "measure:readers"]));
    expect(items[0]!.content).toContain("More people read the site.");
    expect(items[0]!.content).toContain("1000");
    // The same north star again changes nothing and retains nothing new.
    await ctx.services.northStars.set(companyId, functionId, { statement: "More people read the site.", measureKey: "readers", doneValue: 1000 });
    await settle();
    expect(await ofKind("north-star")).toHaveLength(1);
  });

  it("a change of a goal's pace from on-pace to behind is retained once, with the goal, the hypothesis, the measure and the pace", async () => {
    const [measure] = await ctx.db.select().from(measures).where(and(eq(measures.businessFunctionId, functionId), eq(measures.key, "readers")));
    for (const [n, value] of [100, 101, 102].entries()) {
      await ctx.db.insert(facts).values({ id: newId(), companyId, measureId: measure!.id, businessFunctionId: functionId, value: String(value), source: "agent", readAt: new Date(Date.now() - (3 - n) * DAY_MS) });
    }
    const goalId = await aGoal();
    await ctx.db.insert(goalPaces).values({ goalId, day: dayAt(-1), current: 101, expectedNow: 101, status: "on-pace" });
    await ctx.services.outcomeLoop.daily(new Date());
    const [today] = await ctx.db.select().from(goalPaces).where(and(eq(goalPaces.goalId, goalId), eq(goalPaces.day, dayAt(0))));
    expect(today!.status).toBe("behind");
    const items = await ofKind("pace");
    expect(items).toHaveLength(1);
    expect(items[0]!.tags).toEqual(expect.arrayContaining(["kind:pace", "fn:site", `goal:${goalId}`, "hypothesis:long-pages", "measure:readers", "pace:behind"]));
    expect(items[0]!.content).toContain("on-pace");
    expect(items[0]!.content).toContain("behind");
    // The next day with the same status retains nothing new.
    await ctx.db.delete(goalPaces).where(and(eq(goalPaces.goalId, goalId), eq(goalPaces.status, "on-pace")));
    await ctx.db.update(goalPaces).set({ day: dayAt(-1) }).where(and(eq(goalPaces.goalId, goalId), eq(goalPaces.day, dayAt(0))));
    await ctx.db.update(businessFunctions).set({ outcomeDailyOn: null }).where(eq(businessFunctions.id, functionId));
    await ctx.services.outcomeLoop.daily(new Date());
    await settle();
    expect(await ofKind("pace")).toHaveLength(1);
  });

  it("a team test that starts and is decided is retained once each, with the test, the hypothesis and the measure", async () => {
    const started = await ctx.request("POST", "/api/v1/agents/me/team-tests", { businessFunctionId: functionId, hypothesisId, measureKey: "readers", change: "Two long pages each week.", startOn: dayAt(1), periodDays: 7, alternate: false }, await on(lead));
    expect(started.status, await started.clone().text()).toBe(201);
    const test = (await started.json()) as { id: string };
    const decided = await ctx.request("POST", `/api/v1/agents/me/team-tests/${test.id}/decide`, { decision: "kept", otherCausesChecked: "No season. No outside event.", reason: "Readers rose by 12." }, await on(lead));
    expect(decided.status, await decided.clone().text()).toBe(200);
    const items = await ofKind("team-test", 2);
    expect(items.map((item) => item.documentId).sort()).toEqual([`team-test:${test.id}:decided`, `team-test:${test.id}:running`].sort());
    for (const item of items) expect(item.tags).toEqual(expect.arrayContaining(["kind:team-test", "fn:site", `test:${test.id}`, "hypothesis:long-pages", "measure:readers"]));
    expect(items.find((item) => item.documentId?.endsWith(":decided"))!.content).toContain("Readers rose by 12.");
  });

  it("hold_plan is retained once, with kind:plan, the goal and the hypothesis", async () => {
    const goalId = await aGoal();
    const res = await ctx.request("POST", `/api/v1/agents/me/goals/${goalId}/hold-plan`, { reason: "The last two pages need their results first." }, await on(lead));
    expect(res.status, await res.clone().text()).toBe(200);
    const items = await ofKind("plan");
    expect(items).toHaveLength(1);
    expect(items[0]!.tags).toEqual(expect.arrayContaining(["kind:plan", "fn:site", `goal:${goalId}`, "hypothesis:long-pages"]));
    expect(items[0]!.content).toContain("The last two pages need their results first.");
  });

  it("schedule_work is retained once for each goal it names, with kind:plan", async () => {
    const goalId = await aGoal();
    const startsAt = new Date(Date.now() + 2 * DAY_MS).toISOString();
    const res = await ctx.request(
      "POST",
      "/api/v1/agents/me/schedule",
      { businessFunctionId: functionId, items: [{ title: "Write a long page", assignee: { kind: "agent", id: writer.id }, startsAt, goalId }, { title: "Write a second long page", assignee: { kind: "agent", id: writer.id }, startsAt, goalId }] },
      await on(lead),
    );
    expect(res.status, await res.clone().text()).toBe(201);
    const items = await ofKind("plan");
    expect(items).toHaveLength(1);
    expect(items[0]!.tags).toEqual(expect.arrayContaining(["kind:plan", "fn:site", `goal:${goalId}`, "hypothesis:long-pages"]));
    expect(items[0]!.content).toContain("Write a second long page");
  });

  it("the end of a strategy review task is retained once, with kind:strategy and the north star's measure", async () => {
    await ctx.services.northStars.set(companyId, functionId, { statement: "More people read the site.", measureKey: "readers", doneValue: 1000 });
    const review = await aTask({ openedWith: "strategy_review", assignee: lead.id });
    await ctx.services.tasks.addComment(companyId, review.id, { body: "I dropped the short pages. They did not move readers." }, { kind: "agent", id: lead.id });
    await ctx.services.tasks.patch(companyId, review.id, { status: "done" }, { kind: "agent", id: lead.id });
    const items = await ofKind("strategy");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ documentId: `strategy:${review.id}` });
    expect(items[0]!.tags).toEqual(expect.arrayContaining(["kind:strategy", "fn:site", "measure:readers"]));
    expect(items[0]!.content).toContain("I dropped the short pages.");
  });

  it("the end of a goal review task is retained once, with kind:goal and the goal's tags", async () => {
    const goalId = await aGoal({ endOn: dayAt(0) });
    const review = await aTask({ openedWith: "goal_ended", assignee: lead.id, goalId });
    await ctx.services.tasks.addComment(companyId, review.id, { body: "The goal is missed by 40 readers." }, { kind: "agent", id: lead.id });
    await ctx.services.tasks.patch(companyId, review.id, { status: "done" }, { kind: "agent", id: lead.id });
    const item = await retainedAs(`goal:${goalId}:review:${review.id}`);
    expect(item).toBeDefined();
    expect(item!.tags).toEqual(expect.arrayContaining(["kind:goal", "fn:site", `goal:${goalId}`, "hypothesis:long-pages", "measure:readers"]));
    expect(item!.content).toContain("The goal is missed by 40 readers.");
  });

  it("a goal review that a person's yes closes is retained once, with kind:goal", async () => {
    const goalId = await aGoal({ endOn: dayAt(0) });
    const review = await aTask({ openedWith: "goal_ended", assignee: lead.id, goalId });
    await ctx.services.tasks.addComment(companyId, review.id, { body: "The goal is met with 210 readers." }, { kind: "agent", id: lead.id });
    const requested = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, review.id, { title: "Close the review", effect: { kind: "complete_task", taskId: review.id } }, { kind: "agent", id: lead.id }));
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${requested.id}/accept`, {});
    expect(res.status, await res.clone().text()).toBe(200);
    const item = await retainedAs(`goal:${goalId}:review:${review.id}`);
    expect(item).toBeDefined();
    expect(item!.content).toContain("The goal is met with 210 readers.");
    expect(ctx.hindsight.retained(BANK).filter((i) => i.documentId === `goal:${goalId}:review:${review.id}`)).toHaveLength(1);
  });

  it("a strategy review closed by a request's yes is retained once, with kind:strategy", async () => {
    const review = await aTask({ openedWith: "strategy_review", assignee: lead.id });
    const requested = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, review.id, { title: "Close the review", effect: { kind: "complete_task", taskId: review.id } }, { kind: "agent", id: lead.id }));
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${requested.id}/accept`, {});
    expect(res.status, await res.clone().text()).toBe(200);
    const items = await ofKind("strategy");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ documentId: `strategy:${review.id}` });
  });
});

describe("the tags of the events that exist today", () => {
  const comment = (taskId: string, body: string) => ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${taskId}/comments`, { body });

  it("a person's comment on a task with a goal carries the goal, the hypothesis and the measure", async () => {
    const goalId = await aGoal();
    const task = await aTask({ goalId });
    const posted = await comment(task.id, "This page is too short.");
    expect(posted.status).toBe(201);
    const item = await retainedAs(`comment:${((await posted.json()) as { id: string }).id}`);
    expect(item!.tags).toEqual(expect.arrayContaining([`goal:${goalId}`, "hypothesis:long-pages", "measure:readers", "kind:feedback"]));
  });

  it("a person's comment on a task with no goal carries none of them", async () => {
    const task = await aTask();
    const posted = await comment(task.id, "This page is too short.");
    const item = await retainedAs(`comment:${((await posted.json()) as { id: string }).id}`);
    expect(item).toBeDefined();
    expect(item!.tags.some((tag) => /^(goal|hypothesis|measure):/.test(tag))).toBe(false);
  });

  it("a reading carries measure:<key>", async () => {
    const task = await aTask();
    const res = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "readers", value: 120, taskId: task.id, readAt: new Date().toISOString() }, await on(writer));
    expect(res.status, await res.clone().text()).toBe(201);
    const [fact] = await ctx.db.select().from(facts).where(eq(facts.taskId, task.id));
    const item = await retainedAs(`reading:${fact!.id}`);
    expect(item!.tags).toEqual(expect.arrayContaining(["kind:result", "measure:readers"]));
  });

  it("a reading with a task keeps the tags of the task, its work product, its choices and the fn scope", async () => {
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId: pageTypeId, title: "The guide to coffee", fields: { topic: "Coffee", length: "Short" }, task: { assignee: { kind: "agent", id: writer.id }, businessFunctionId: functionId } });
    const res = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "readers", value: 80, taskId: task!.id, readAt: new Date().toISOString() }, await on(writer));
    expect(res.status, await res.clone().text()).toBe(201);
    const fact = (await res.json()) as { id: string };
    const item = await retainedAs(`reading:${fact.id}`);
    expect(item!.tags).toEqual(expect.arrayContaining(["kind:result", "measure:readers", "fn:site", `task:${task!.identifier}`, `wp:${workProduct.id}`, "choice:length=short", "topic:coffee"]));
    expect(item!.scopes).toEqual(expect.arrayContaining([["fn:site"]]));
  });

  it("a reading of a work product with no task is retained with its measure, its choices, its identity and the fn scope", async () => {
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId, typeId: pageTypeId, title: "The guide to tea", fields: { topic: "Tea", length: "long" } });
    const readAt = new Date(Math.floor((Date.now() - 60 * 60_000) / 60_000) * 60_000).toISOString();
    const res = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "readers", value: 150, workProductId: workProduct.id, readAt }, await on(writer));
    expect(res.status, await res.clone().text()).toBe(201);
    const fact = (await res.json()) as { id: string; taskId: string | null };
    expect(fact.taskId).toBeNull();
    const item = await retainedAs(`reading:${fact.id}`);
    expect(item).toBeDefined();
    expect(item!.tags).toEqual(expect.arrayContaining(["kind:result", "measure:readers", "fn:site", `wp:${workProduct.id}`, "choice:length=long", "topic:tea"]));
    expect(item!.scopes).toEqual([["fn:site"]]);
    expect(item!.entities).toEqual(["topic:tea"]);
    expect(item!.timestamp).toBe(readAt);
    expect(item!.metadata).toMatchObject({ authority: "system", speaker: "Hindsight OS" });
    expect(item!.content).toContain("The guide to tea");
    expect(item!.content).toContain("150");
    expect(item!.content).toContain("length: long");
  });

  it("a reading with no task and no work product retains nothing and does not fail", async () => {
    const res = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "readers", value: 90, readAt: new Date().toISOString() }, await on(writer));
    expect(res.status, await res.clone().text()).toBe(201);
    const fact = (await res.json()) as { id: string };
    await settle();
    expect(ctx.hindsight.retained(BANK).find((i) => i.documentId === `reading:${fact.id}`)).toBeUndefined();
  });
});

/**
 * Plan Task C4: a decided hypothesis is evidence for the skills it names. A hypothesis names the skills of the work
 * that served its goals. Plan Part W2: the skills of every team count, so the work of two teams is evidence for the
 * skills of both. Each input goes to the team of its skill.
 */
describe("a hypothesis result is evidence for the skills it names", () => {
  const aSkill = async (slug: string, teamId: string | null) => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: `---\nname: ${slug}\ndescription: x\n---\n\n# Body\n` }] });
    const id = ((await res.json()) as { id: string }).id;
    if (teamId) await ctx.db.update(skills).set({ teamId }).where(eq(skills.id, id));
    return id;
  };
  const aTaskOn = (goalId: string, skillId: string) =>
    ctx.db.transaction(async (tx) => {
      const task = await ctx.services.tasks.createWithin(tx, companyId, { title: "A task", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: writer.id }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, goalId });
      await tx.update(tasks).set({ skillId }).where(eq(tasks.id, task.id));
      return task;
    });
  const evidence = () => ctx.db.select().from(lessonInputs).where(and(eq(lessonInputs.companyId, companyId), eq(lessonInputs.kind, "evidence")));
  async function inputs(n: number) {
    const deadline = Date.now() + 5000;
    for (;;) {
      const rows = await evidence();
      if (rows.length >= n || Date.now() > deadline) return rows;
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  it("a refuted hypothesis that names two skills writes two evidence inputs, and the retain carries both skill tags", async () => {
    const [hypothesis] = await ctx.db.select().from(hypotheses).where(eq(hypotheses.id, hypothesisId));
    const teamSkill = await aSkill("doing-a", hypothesis!.teamId);
    const orgSkill = await aSkill("doing-b", null);
    const goalId = await aGoal();
    for (const skillId of [teamSkill, teamSkill, orgSkill]) await aTaskOn(goalId, skillId);
    const res = await ctx.request("PATCH", `/api/v1/agents/me/hypotheses/${hypothesisId}`, { status: "failed", decision: "The number fell.", reason: "The number fell." }, await on(lead));
    expect(res.status, await res.clone().text()).toBe(200);
    const rows = await inputs(2);
    expect(rows.map((row) => row.skillId).sort()).toEqual([teamSkill, orgSkill].sort());
    for (const row of rows) expect(row).toMatchObject({ authority: "evidence", teamId: hypothesis!.teamId, sourceRef: `hypothesis:${hypothesisId}:failed`, memoryDocumentId: `hypothesis:${hypothesisId}:failed` });
    const item = await retainedAs(`hypothesis:${hypothesisId}:failed`);
    expect(item?.tags).toEqual(expect.arrayContaining(["hypothesis:long-pages", `skill:${teamSkill}`, `skill:${orgSkill}`, "authority:evidence", `team:${hypothesis!.teamId}`]));
  });

  it("a held hypothesis that names the work of two teams is evidence for the skills of both teams, each on its own team", async () => {
    const [hypothesis] = await ctx.db.select().from(hypotheses).where(eq(hypotheses.id, hypothesisId));
    const ownSkill = await aSkill("doing-a", hypothesis!.teamId);
    const otherTeam = (await createTeam(ctx, companyId, { name: "Other", slug: "other-team", agentIds: [] })).id;
    const otherSkill = await aSkill("doing-c", otherTeam);
    const goalId = await aGoal();
    for (const skillId of [ownSkill, otherSkill]) await aTaskOn(goalId, skillId);
    const res = await ctx.request("PATCH", `/api/v1/agents/me/hypotheses/${hypothesisId}`, { status: "held", decision: "The number rose.", reason: "The number rose." }, await on(lead));
    expect(res.status, await res.clone().text()).toBe(200);
    const rows = await inputs(2);
    expect(rows.map((row) => [row.skillId, row.teamId]).sort()).toEqual(
      [
        [ownSkill, hypothesis!.teamId],
        [otherSkill, otherTeam],
      ].sort(),
    );
    for (const row of rows) expect(row).toMatchObject({ authority: "evidence", sourceRef: `hypothesis:${hypothesisId}:held` });
    const item = await retainedAs(`hypothesis:${hypothesisId}:held`);
    expect(item?.tags).toEqual(expect.arrayContaining([`skill:${ownSkill}`, `skill:${otherSkill}`, "authority:evidence", `team:${hypothesis!.teamId}`, `team:${otherTeam}`]));
  });

  it("a dropped hypothesis is no evidence, and a hypothesis that names no skill writes no input", async () => {
    const goalId = await aGoal();
    await aTaskOn(goalId, await aSkill("doing-a", null));
    expect((await ctx.request("PATCH", `/api/v1/agents/me/hypotheses/${hypothesisId}`, { status: "dropped", decision: "Out of scope.", reason: "Out of scope." }, await on(lead))).status).toBe(200);
    await retainedAs(`hypothesis:${hypothesisId}:dropped`);
    expect(await evidence()).toEqual([]);
  });
});

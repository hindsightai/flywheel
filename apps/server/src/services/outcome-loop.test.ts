import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, businessFunctions, facts, goalPaces, goals, hypotheses, measures, newId, northStarDays, routineRuns, routines as routinesTable, rules, runs, taskComments, taskInteractions, tasks } from "@hindsight-os/db";
import { MeasureDefine, PACING_DEFAULTS, RoutineCreate, type TaskStatus } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { DONE_VALUE_TITLE, GOAL_REVIEW_TITLE, goalReviewDescription, needsPlan, PLAN_TITLE, STRATEGY_REVIEW_TITLE, strategyTriggers } from "./outcome-loop";

/** Plan Task E3: the date of a past report is a day of the function's time zone, as the other dates of the review. */
describe("the past reports in a goal review", () => {
  const goalOf = { id: "g", measureKey: "readers", startValue: 1, target: 2, startOn: "2026-11-01", endOn: "2026-11-30", approach: "a" };
  const pace = { goalId: "g", day: "2026-11-30", current: null, expectedNow: 1, neededRate: null, actualRate: null, projected: null, status: "no-data" as const };
  const past = [{ title: "Long pages", slug: "long-pages", reports: [{ kind: "lookback" as const, title: "A report", createdAt: "2026-11-22T12:00:00.000Z", teamSlug: "one" }] }];

  it("names the day of the report in the function's time zone, and the team of the report", () => {
    expect(goalReviewDescription(goalOf, pace, [], [], past, "Pacific/Kiritimati")).toContain('- 2026-11-23: "A report" (look-back, team one)');
    expect(goalReviewDescription(goalOf, pace, [], [], past, "UTC")).toContain('- 2026-11-22: "A report" (look-back, team one)');
  });
});

/** PRD 4.6, AC 12 and 13: the lead plans when a goal has no work ahead. */

const goal = (over: Partial<{ status: "active" | "proposed"; endOn: string; planQuietSince: string | null }> = {}) => ({ status: "active" as const, endOn: "2026-12-31", planQuietSince: null, ...over });
const task = (over: { status: TaskStatus; startsAt: string | null }) => over;

describe("needsPlan", () => {
  it("a goal with no work in its cover window needs a plan", () => {
    expect(needsPlan(goal({ endOn: "2026-12-31" }), [], "2026-11-17", { planAheadDays: 14 })).toBe(true);
  });
  it("scheduled work inside the window covers it; work after the window does not", () => {
    expect(needsPlan(goal(), [task({ status: "scheduled", startsAt: "2026-11-25" })], "2026-11-17", { planAheadDays: 14 })).toBe(false);
    expect(needsPlan(goal(), [task({ status: "scheduled", startsAt: "2026-12-20" })], "2026-11-17", { planAheadDays: 14 })).toBe(true);
  });
  it("the window ends at the goal's end day when that comes first", () => {
    expect(needsPlan(goal({ endOn: "2026-11-20" }), [task({ status: "scheduled", startsAt: "2026-11-25" })], "2026-11-17", { planAheadDays: 14 })).toBe(true);
  });
  it("open work in progress covers the window", () => {
    expect(needsPlan(goal(), [task({ status: "in_progress", startsAt: null })], "2026-11-17", { planAheadDays: 14 })).toBe(false);
  });
  it("a goal with planQuietSince set does not need a plan", () => {
    expect(needsPlan(goal({ planQuietSince: "2026-11-16T09:00:00Z" }), [], "2026-11-17", { planAheadDays: 14 })).toBe(false);
  });
  it("work in backlog or closed work does not cover the window, and a goal that is not active needs no plan", () => {
    expect(needsPlan(goal(), [task({ status: "backlog", startsAt: null }), task({ status: "done", startsAt: null })], "2026-11-17", { planAheadDays: 14 })).toBe(true);
    expect(needsPlan(goal({ status: "proposed" }), [], "2026-11-17", { planAheadDays: 14 })).toBe(false);
  });
  it("a goal past its end day needs no plan: its review plans it", () => {
    expect(needsPlan(goal({ endOn: "2026-11-16" }), [], "2026-11-17", { planAheadDays: 14 })).toBe(false);
  });
  it("a goal on its end day with no work needs a plan: the end day is still a day of the goal", () => {
    expect(needsPlan(goal({ endOn: "2026-11-17" }), [], "2026-11-17", { planAheadDays: 14 })).toBe(true);
  });
  it("reads the last day of the cover window in the function's timezone", () => {
    // The last day of the cover window ends at midnight in the function's timezone. 2026-12-02 05:00 UTC is still 2026-12-01 in Chicago.
    expect(needsPlan(goal(), [task({ status: "scheduled", startsAt: "2026-12-02T05:00:00Z" })], "2026-11-17", { planAheadDays: 14 }, "America/Chicago")).toBe(false);
    expect(needsPlan(goal(), [task({ status: "scheduled", startsAt: "2026-12-02T05:00:00Z" })], "2026-11-17", { planAheadDays: 14 })).toBe(true);
  });
});

/** PRD 4.8 and AC 15, 16: when the strategy review opens. */
describe("strategyTriggers", () => {
  const settings = { behindDays: 3, reviewEveryDays: 28, reviewGapDays: 14 };
  const today = "2026-11-17";
  const day = (back: number) => new Date(Date.parse(`${today}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
  const paces = (statuses: string[]) => statuses.map((status, n) => ({ day: day(statuses.length - 1 - n), status: status as "behind" }));
  const ns = (trend: number | null) => [{ day: day(40), current: 10, trend: 1 }, { day: today, current: 50, trend }];
  const kinds = (found: ReadonlyArray<{ kind: string }>) => found.map((t) => t.kind);

  it("a goal behind for behindDays days in a row", () => {
    expect(kinds(strategyTriggers({ doneValue: null }, new Map([["g1", paces(["on-pace", "behind", "behind", "behind"])]]), [], ns(1), day(20), today, settings))).toEqual(["behind"]);
    expect(kinds(strategyTriggers({ doneValue: null }, new Map([["g1", paces(["on-pace", "behind", "behind"])]]), [], ns(1), day(20), today, settings))).toEqual([]);
  });

  it("a change to behindDays changes when the review opens", () => {
    const two = new Map([["g1", paces(["on-pace", "behind", "behind"])]]);
    expect(kinds(strategyTriggers({ doneValue: null }, two, [], ns(1), day(20), today, settings))).toEqual([]);
    expect(kinds(strategyTriggers({ doneValue: null }, two, [], ns(1), day(20), today, { ...settings, behindDays: 2 }))).toEqual(["behind"]);
  });

  it("a goal that changes to far-behind, also within reviewGapDays", () => {
    expect(kinds(strategyTriggers({ doneValue: null }, new Map([["g1", paces(["behind", "far-behind"])]]), [], ns(1), day(2), today, settings))).toEqual(["far-behind"]);
    expect(kinds(strategyTriggers({ doneValue: null }, new Map([["g1", paces(["far-behind", "far-behind"])]]), [], ns(1), day(20), today, settings))).toEqual([]);
  });

  it("a goal that ends missed", () => {
    expect(kinds(strategyTriggers({ doneValue: null }, new Map(), [{ id: "g1", status: "missed", endedOn: day(1) }], ns(1), day(20), today, settings))).toEqual(["missed"]);
    // A goal that ended before the last review was read in it.
    expect(kinds(strategyTriggers({ doneValue: null }, new Map(), [{ id: "g1", status: "missed", endedOn: day(21) }], ns(1), day(20), today, settings))).toEqual([]);
  });

  it("met goals with a north star that does not move or moves the wrong way", () => {
    const met = [{ id: "g1", status: "met" as const, endedOn: day(2) }];
    expect(kinds(strategyTriggers({ doneValue: null }, new Map(), met, ns(0), day(20), today, settings))).toEqual(["met-no-move"]);
    expect(kinds(strategyTriggers({ doneValue: null }, new Map(), met, ns(-1), day(20), today, settings))).toEqual(["met-no-move"]);
    expect(kinds(strategyTriggers({ doneValue: null }, new Map(), met, ns(1), day(20), today, settings))).toEqual([]);
    // The right sign points toward the done value.
    expect(kinds(strategyTriggers({ doneValue: 0 }, new Map(), met, ns(-1), day(20), today, settings))).toEqual([]);
    expect(kinds(strategyTriggers({ doneValue: 0 }, new Map(), met, ns(1), day(20), today, settings))).toEqual(["met-no-move"]);
  });

  it("met goals with a north star past its done value open no review for the trend", () => {
    const met = [{ id: "g1", status: "met" as const, endedOn: day(2) }];
    // The north star went from 10 to 50, past its done value of 40.
    for (const trend of [-1, 0, 1]) expect(kinds(strategyTriggers({ doneValue: 40 }, new Map(), met, ns(trend), day(20), today, settings)), `trend ${trend}`).toEqual([]);
    // Short of the done value of 60, a trend down still opens the review.
    expect(kinds(strategyTriggers({ doneValue: 60 }, new Map(), met, ns(-1), day(20), today, settings))).toEqual(["met-no-move"]);
  });

  it("reviewEveryDays since the last review, or since the first day of the north star", () => {
    expect(kinds(strategyTriggers({ doneValue: null }, new Map(), [], ns(1), day(28), today, settings))).toEqual(["every"]);
    expect(kinds(strategyTriggers({ doneValue: null }, new Map(), [], ns(1), day(27), today, settings))).toEqual([]);
    expect(kinds(strategyTriggers({ doneValue: null }, new Map(), [], ns(1), null, today, settings))).toEqual(["every"]);
    expect(kinds(strategyTriggers({ doneValue: null }, new Map(), [], [{ day: day(3), current: 1, trend: 1 }], null, today, settings))).toEqual([]);
  });

  it("a second trigger within reviewGapDays opens none, except a change to far-behind", () => {
    const behind = new Map([["g1", paces(["on-pace", "behind", "behind", "behind"])]]);
    expect(kinds(strategyTriggers({ doneValue: null }, behind, [{ id: "g2", status: "missed", endedOn: today }], ns(1), day(5), today, { ...settings, reviewGapDays: 14 }))).toEqual([]);
    const both = new Map([...behind, ["g3", paces(["behind", "far-behind"])]]);
    expect(kinds(strategyTriggers({ doneValue: null }, both, [], ns(1), day(5), today, settings))).toEqual(["far-behind"]);
  });
});

describe("the outcome loop on the database", () => {
  let ctx: TestContext;
  let companyId: string;
  let functionId: string;
  let teamId: string;
  let hypothesisId: string;
  let lead: { id: string; apiKey: { token: string } };
  let writer: { id: string; apiKey: { token: string } };

  const DAY_MS = 86_400_000;
  const dayAt = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

  beforeAll(async () => {
    ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "outcomeloop" });
  }, 120_000);
  beforeEach(async () => {
    await ctx.reset();
    companyId = ((await createCompany(ctx)) as { id: string }).id;
    const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    [lead, writer] = [await hire("Editor"), await hire("Writer")];
    teamId = (await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id, writer.id] })).id;
    functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Site", slug: "site" })).id;
    await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id, status: "running" }).where(eq(businessFunctions.id, functionId));
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
    hypothesisId = newId();
    await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId, teamId, businessFunctionId: functionId, slug: "long-pages", title: "Long pages", statement: "Long pages keep readers.", measureKey: "readers", expected: {}, scope: "piece", status: "testing" });
  });
  afterAll(() => ctx.close());

  const on = async (agent: { id: string; apiKey: { token: string } }) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, null)).id);
  const aGoal = async (over: Partial<typeof goals.$inferInsert> = {}) => {
    const id = newId();
    await ctx.db.insert(goals).values({ id, companyId, businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 100, target: 200, startOn: dayAt(-7), endOn: dayAt(60), approach: "Two long pages each week.", status: "active", ...over });
    return id;
  };
  const goalRow = async (id: string) => (await ctx.db.select().from(goals).where(eq(goals.id, id)))[0]!;
  const planTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, functionId), eq(tasks.title, PLAN_TITLE)));
  const planWakes = async (taskId: string) => (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId))).filter((wake) => wake.reason === "plan_ahead");
  const newDay = () => ctx.db.update(businessFunctions).set({ outcomeDailyOn: null }).where(eq(businessFunctions.id, functionId));
  const scheduled = async (goalId: string | null, startsInDays: number, over: Partial<typeof tasks.$inferInsert> = {}) => {
    const made = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Write a long page", description: "", status: "scheduled", priority: 0, assignee: { kind: "agent", id: writer.id }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, startsAt: new Date(Date.now() + startsInDays * DAY_MS), goalId }),
    );
    if (Object.keys(over).length > 0) await ctx.db.update(tasks).set(over).where(eq(tasks.id, made.id));
    return made.id;
  };
  /** A result check of the goal, on a new work product, that its reader finished at `finishedAt`. */
  const finishedResultCheck = async (goalId: string, finishedAt: Date) => {
    const id = await scheduled(goalId, -1);
    await ctx.db.update(tasks).set({ status: "done", completedAt: finishedAt, title: "Read the result of Long page", resultOfWorkProductId: await aWorkProduct() }).where(eq(tasks.id, id));
    return id;
  };

  it("daily opens one 'Plan the schedule' for the lead, with no assigned wake, a plan_ahead wake, and the reasons and goals", async () => {
    const goalId = await aGoal();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(1);
    const [plan] = await planTasks();
    expect(plan).toMatchObject({ status: "todo", assigneeKind: "agent", assigneeId: lead.id, openedWith: "plan_ahead" });
    expect(plan!.description).toContain(goalId);
    expect(plan!.description).toContain("readers");
    expect(plan!.description).toContain("hold_plan");
    expect(plan!.description).toContain("schedule_work");
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, plan!.id));
    expect(wakes.map((wake) => wake.reason)).toEqual(["plan_ahead"]);
  });

  it("daily does its work once a day for a function", async () => {
    await aGoal();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(1);
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(0);
    expect(await planTasks()).toHaveLength(1);
  });

  it("a goal with work in its cover window opens no plan", async () => {
    const goalId = await aGoal();
    await scheduled(goalId, 3);
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(0);
    expect(await planTasks()).toEqual([]);
  });

  it("opens at most maxPlanTasksPerDay plan tasks in one day", async () => {
    const first = await aGoal();
    await ctx.services.outcomeLoop.daily(new Date());
    const reason = [{ kind: "goal-ended" as const, goalId: first, status: "dropped" as const, tasks: 1 }];
    // The lead finished the first plan task, so no plan task is open.
    await ctx.db.update(tasks).set({ status: "done", completedAt: new Date() }).where(eq(tasks.title, PLAN_TITLE));
    expect(await ctx.db.transaction((tx) => ctx.services.outcomeLoop.planNeeded(tx, companyId, functionId, reason, new Date()))).toBeNull();
    expect(await planTasks()).toHaveLength(1);
    await ctx.db.update(businessFunctions).set({ pacing: { maxPlanTasksPerDay: 2 } }).where(eq(businessFunctions.id, functionId));
    expect(await ctx.db.transaction((tx) => ctx.services.outcomeLoop.planNeeded(tx, companyId, functionId, reason, new Date()))).not.toBeNull();
    expect(await planTasks()).toHaveLength(2);
  });

  it("with a plan task open, new reasons go on it as a comment that wakes nobody, and no second plan task opens", async () => {
    const goalId = await aGoal();
    await ctx.db.update(businessFunctions).set({ pacing: { maxPlanTasksPerDay: 5 } }).where(eq(businessFunctions.id, functionId));
    await ctx.services.outcomeLoop.daily(new Date());
    const [plan] = await planTasks();
    const reason = [{ kind: "goal-ended" as const, goalId, status: "dropped" as const, tasks: 2 }];
    expect(await ctx.db.transaction((tx) => ctx.services.outcomeLoop.planNeeded(tx, companyId, functionId, reason, new Date()))).toBeNull();
    // The same reason a second time adds nothing.
    expect(await ctx.db.transaction((tx) => ctx.services.outcomeLoop.planNeeded(tx, companyId, functionId, reason, new Date()))).toBeNull();
    // The next day the goal still has no work. The task names that reason already, so no comment is added.
    await newDay();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(0);
    expect(await planTasks()).toHaveLength(1);
    const bodies = (await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, plan!.id))).map((row) => row.body);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain(`Goal ${goalId} is dropped`);
    expect(plan!.description).toContain(`Goal ${goalId} has no work on the schedule`);
    expect(await planWakes(plan!.id)).toHaveLength(1);
    expect((await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, lead.id))).map((wake) => wake.reason)).toEqual(["plan_ahead"]);
  });

  it("a dropped goal on a day at maxPlanTasksPerDay keeps its reason: the next daily check finds its work in backlog", async () => {
    const goalId = await aGoal();
    await scheduled(goalId, 3);
    // The lead planned once today and finished, so the day is at its limit and no plan task is open.
    const earlier = await ctx.db.transaction((tx) => ctx.services.outcomeLoop.planNeeded(tx, companyId, functionId, [{ kind: "no-work", goalId, windowEnd: dayAt(14) }], new Date()));
    await ctx.db.update(tasks).set({ status: "done", completedAt: new Date() }).where(eq(tasks.id, earlier!.id));
    expect((await ctx.request("POST", `/api/v1/agents/me/goals/${goalId}/decide`, { status: "dropped", reason: "The site moved." }, await on(lead))).status).toBe(200);
    expect(await planTasks()).toHaveLength(1);
    // The next day.
    await ctx.db.update(tasks).set({ createdAt: new Date(Date.now() - 2 * DAY_MS) }).where(eq(tasks.id, earlier!.id));
    await newDay();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(1);
    const opened = (await planTasks()).find((row) => row.id !== earlier!.id)!;
    expect(opened.description).toContain(`Goal ${goalId} is dropped. Its 1 tasks in backlog`);
    // After the lead runs the plan, the goal is no reason any more.
    const run = await startRun(ctx, companyId, lead.id, opened.id);
    await ctx.db.update(runs).set({ status: "completed", finishedAt: new Date() }).where(eq(runs.id, run.id));
    await ctx.db.update(tasks).set({ status: "done", completedAt: new Date(), createdAt: new Date(Date.now() - 2 * DAY_MS) }).where(eq(tasks.id, opened.id));
    await newDay();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(0);
  });

  it("names at most maxPlanReasons result checks, and counts the others", async () => {
    const goalId = await aGoal();
    await scheduled(goalId, 3);
    await ctx.db.update(businessFunctions).set({ pacing: { maxPlanReasons: 2 } }).where(eq(businessFunctions.id, functionId));
    for (const hours of [1, 2, 3]) await finishedResultCheck(goalId, new Date(Date.now() - hours * 3_600_000));
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(1);
    const [plan] = await planTasks();
    expect(plan!.description.match(/Read the result of Long page/g)).toHaveLength(2);
    expect(plan!.description).toContain("1 more result checks finished. Read them on the task list.");
  });

  it("a plan task of the day before does not count against today's maxPlanTasksPerDay", async () => {
    const goalId = await aGoal();
    await ctx.services.outcomeLoop.daily(new Date());
    const [first] = await planTasks();
    await ctx.db.update(tasks).set({ status: "done", completedAt: new Date(), createdAt: new Date(Date.now() - 2 * DAY_MS) }).where(eq(tasks.id, first!.id));
    await newDay();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(1);
    expect((await goalRow(goalId)).status).toBe("active");
  });

  it("a result check that finished after the end of the last plan_ahead run is a reason", async () => {
    const goalId = await aGoal();
    await scheduled(goalId, 3);
    await ctx.services.outcomeLoop.daily(new Date());
    expect(await planTasks()).toEqual([]);
    // The lead ran a plan task, and the run ended two hours ago.
    const plan = await ctx.db.transaction((tx) => ctx.services.outcomeLoop.planNeeded(tx, companyId, functionId, [{ kind: "no-work", goalId, windowEnd: dayAt(14) }], new Date()));
    const run = await startRun(ctx, companyId, lead.id, plan!.id);
    await ctx.db.update(runs).set({ status: "completed", finishedAt: new Date(Date.now() - 2 * 3_600_000) }).where(eq(runs.id, run.id));
    await ctx.db.update(tasks).set({ status: "done", completedAt: new Date() }).where(eq(tasks.id, plan!.id));
    await ctx.db.update(businessFunctions).set({ pacing: { maxPlanTasksPerDay: 5 } }).where(eq(businessFunctions.id, functionId));

    // A check that finished before the run ended is not a reason.
    await finishedResultCheck(goalId, new Date(Date.now() - 3 * 3_600_000));
    await newDay();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(0);

    await finishedResultCheck(goalId, new Date(Date.now() - 3_600_000));
    await newDay();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(1);
    const opened = (await planTasks()).filter((row) => row.id !== plan!.id);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.description).toContain("Read the result of Long page");
  });

  /** A work product of the function, for the mark of a result check. */
  async function aWorkProduct(): Promise<string> {
    const made = await ctx.services.businessFunctions.addDeliverableType(companyId, functionId, { key: `page-${newId().slice(-8)}`, label: "Page", fields: [], completedBy: null, deliverableMedia: null, maxBytes: null, needsDocument: null, isDeliverable: true, resultAfterHours: null }, { kind: "user", id: ctx.operator.id });
    const type = made.deliverableTypes.at(-1)!;
    const created = await ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: type.id, title: "Long page", fields: {}, source: "person", by: { kind: "user", id: ctx.operator.id } }));
    return created.workProduct.id;
  }

  it("hold_plan sets planQuietSince and records the reason on the open plan task", async () => {
    const goalId = await aGoal();
    await ctx.services.outcomeLoop.daily(new Date());
    const [plan] = await planTasks();
    // Any agent of the team may answer.
    const res = await ctx.request("POST", `/api/v1/agents/me/goals/${goalId}/hold-plan`, { reason: "Two results come in next week. More work waits for them." }, await on(writer));
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await goalRow(goalId)).planQuietSince).not.toBeNull();
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, plan!.id));
    expect(comments.map((row) => row.body).join("\n")).toContain("Two results come in next week.");
    // The quiet goal opens no plan the next day.
    await newDay();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(0);
  });

  it("hold_plan with no open plan task keeps the reason on the goal", async () => {
    const goalId = await aGoal();
    const res = await ctx.request("POST", `/api/v1/agents/me/goals/${goalId}/hold-plan`, { reason: "The results of last week come first." }, await on(lead));
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).planQuietReason).toBe("The results of last week come first.");
    expect((await goalRow(goalId)).planQuietReason).toBe("The results of last week come first.");
    // The end of the quiet clears the reason too.
    await finishedResultCheck(goalId, new Date());
    await ctx.services.outcomeLoop.daily(new Date());
    expect(await goalRow(goalId)).toMatchObject({ planQuietSince: null, planQuietReason: null });
  });

  it("hold_plan refuses an empty reason and an agent of another team", async () => {
    const goalId = await aGoal();
    expect((await ctx.request("POST", `/api/v1/agents/me/goals/${goalId}/hold-plan`, { reason: "" }, await on(lead))).status).toBe(400);
    const outsider = (await hireAgent(ctx, companyId, { name: "Seller", title: "Seller", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Sales", slug: "sales-team", agentIds: [outsider.id] });
    expect((await ctx.request("POST", `/api/v1/agents/me/goals/${goalId}/hold-plan`, { reason: "Not mine." }, await on(outsider))).status).toBe(403);
  });

  it("a finished result check of the goal clears planQuietSince", async () => {
    const goalId = await aGoal({ planQuietSince: new Date(Date.now() - DAY_MS) });
    await finishedResultCheck(goalId, new Date());
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(1);
    expect((await goalRow(goalId)).planQuietSince).toBeNull();
  });

  it("a change to the goal clears planQuietSince", async () => {
    const goalId = await aGoal({ planQuietSince: new Date(Date.now() - DAY_MS) });
    // The set_goal guardrail would hold the change. With it removed, the change is done at once.
    const [rule] = await ctx.db.select().from(rules).where(and(eq(rules.businessFunctionId, functionId), eq(rules.act, "set_goal"), eq(rules.status, "active")));
    await ctx.services.rules.drop(companyId, rule!.id, { kind: "user", id: ctx.operator.id });
    expect((await ctx.request("PATCH", `/api/v1/agents/me/goals/${goalId}`, { target: 250, reason: "The first month went well." }, await on(lead))).status).toBe(200);
    expect((await goalRow(goalId)).planQuietSince).toBeNull();
  });

  it("the goal's end day clears planQuietSince", async () => {
    const goalId = await aGoal({ endOn: dayAt(0), planQuietSince: new Date(Date.now() - DAY_MS) });
    await ctx.services.outcomeLoop.daily(new Date());
    expect((await goalRow(goalId)).planQuietSince).toBeNull();
  });

  it("a dropped goal with scheduled work opens 'Plan the schedule' with that reason", async () => {
    const goalId = await aGoal();
    await scheduled(goalId, 3);
    expect((await ctx.request("POST", `/api/v1/agents/me/goals/${goalId}/decide`, { status: "dropped", reason: "The site moved." }, await on(lead))).status).toBe(200);
    const [plan] = await planTasks();
    expect(plan).toBeDefined();
    expect(plan!.description).toContain(goalId);
    expect(plan!.description).toContain("dropped");
    expect(await planWakes(plan!.id)).toHaveLength(1);
  });

  it("a goal the person declines, with scheduled work, opens 'Plan the schedule'", async () => {
    // The set_goal guardrail holds the new goal, so it is proposed until the person decides.
    const res = await ctx.request("POST", "/api/v1/agents/me/goals", { businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 100, target: 200, startOn: dayAt(0), endOn: dayAt(60), approach: "Two long pages each week.", reason: "Long pages test the hypothesis." }, await on(lead));
    expect(res.status).toBe(202);
    const goalId = ((await res.json()) as { goal: { id: string } }).goal.id;
    await scheduled(goalId, 3);
    const [held] = (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === "set_goal" && row.status === "pending");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held!.id}/reject`, { reason: "Not now." })).status).toBe(200);
    const [plan] = await planTasks();
    expect(plan!.description).toContain(goalId);
    expect(plan!.description).toContain("declined");
    expect(await planWakes(plan!.id)).toHaveLength(1);
  });

  it("AC 13: planAheadDays on the function changes when the lead plans, with no code change", async () => {
    const goalId = await aGoal();
    await scheduled(goalId, 10);
    expect(PACING_DEFAULTS.planAheadDays).toBeGreaterThan(10);
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(0);
    await ctx.db.update(businessFunctions).set({ pacing: { planAheadDays: 5 } }).where(eq(businessFunctions.id, functionId));
    await newDay();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(1);
  });
  /** Plan 2026-11-24, Task C2: the reasons to plan, as data. `read_plan_needs` returns them. */
  describe("planReasonsOf", () => {
    const reasonsOf = () => ctx.services.outcomeLoop.planReasonsOf(companyId, functionId, new Date());
    /** A routine of the function that the server keeps as "Plan the schedule", and one task it made. */
    const aKeptPlanTask = async () => {
      const { routine } = await ctx.services.routines.create(companyId, RoutineCreate.parse({ name: PLAN_TITLE, taskTitle: PLAN_TITLE, agentId: lead.id, businessFunctionId: functionId }), null);
      await ctx.db.update(routinesTable).set({ keptKey: "plan-the-schedule" }).where(eq(routinesTable.id, routine.id));
      const taskId = await scheduled(null, -1, { status: "done", completedAt: new Date(), title: PLAN_TITLE });
      const runId = newId();
      await ctx.db.insert(routineRuns).values({ id: runId, companyId, routineId: routine.id, trigger: "schedule", outcome: "materialised", taskId });
      await ctx.db.update(tasks).set({ routineRunId: runId }).where(eq(tasks.id, taskId));
      return taskId;
    };

    it("a goal with no work in its cover window is a reason, and it returns the active goals with their approach", async () => {
      const goalId = await aGoal();
      const needs = await reasonsOf();
      expect(needs.reasons).toEqual([{ kind: "no-work", goalId, windowEnd: expect.any(String) }]);
      expect(needs.goals).toEqual([expect.objectContaining({ id: goalId, measureKey: "readers", target: 200, endOn: dayAt(60), approach: "Two long pages each week." })]);
    });

    it("a goal with work in its cover window is no reason", async () => {
      const goalId = await aGoal();
      await scheduled(goalId, 3);
      expect((await reasonsOf()).reasons).toEqual([]);
    });

    it("a result check that finished after the end of the last plan run is a reason", async () => {
      const goalId = await aGoal();
      await scheduled(goalId, 3);
      // The lead ran a plan_ahead task, and the run ended two hours ago.
      const plan = await ctx.db.transaction((tx) => ctx.services.outcomeLoop.planNeeded(tx, companyId, functionId, [{ kind: "no-work", goalId, windowEnd: dayAt(14) }], new Date()));
      const run = await startRun(ctx, companyId, lead.id, plan!.id);
      await ctx.db.update(runs).set({ status: "completed", finishedAt: new Date(Date.now() - 2 * 3_600_000) }).where(eq(runs.id, run.id));
      await ctx.db.update(tasks).set({ status: "done", completedAt: new Date() }).where(eq(tasks.id, plan!.id));
      // A check that finished before the run ended is no reason.
      await finishedResultCheck(goalId, new Date(Date.now() - 3 * 3_600_000));
      expect((await reasonsOf()).reasons).toEqual([]);
      const late = await finishedResultCheck(goalId, new Date(Date.now() - 3_600_000));
      expect((await reasonsOf()).reasons).toEqual([expect.objectContaining({ kind: "result-read", taskId: late, goalId, title: "Read the result of Long page" })]);
    });

    it("the last run of a task of Plan the schedule, the routine the server keeps, is the last plan run too", async () => {
      const goalId = await aGoal();
      await scheduled(goalId, 3);
      await finishedResultCheck(goalId, new Date(Date.now() - 3 * 3_600_000));
      expect((await reasonsOf()).reasons).toHaveLength(1);
      const run = await startRun(ctx, companyId, lead.id, await aKeptPlanTask());
      await ctx.db.update(runs).set({ status: "completed", finishedAt: new Date(Date.now() - 2 * 3_600_000) }).where(eq(runs.id, run.id));
      expect((await reasonsOf()).reasons).toEqual([]);
    });

    it("names at most maxPlanReasons result checks, and counts the others", async () => {
      const goalId = await aGoal();
      await scheduled(goalId, 3);
      await ctx.db.update(businessFunctions).set({ pacing: { maxPlanReasons: 2 } }).where(eq(businessFunctions.id, functionId));
      for (const hours of [1, 2, 3]) await finishedResultCheck(goalId, new Date(Date.now() - hours * 3_600_000));
      const { reasons } = await reasonsOf();
      expect(reasons.filter((reason) => reason.kind === "result-read")).toHaveLength(2);
      expect(reasons.at(-1)).toEqual({ kind: "more-results", goalId: null, count: 1 });
    });

    it("a dropped goal with tasks in backlog is a reason", async () => {
      const goalId = await aGoal({ status: "dropped" });
      await scheduled(goalId, 3, { status: "backlog" });
      expect((await reasonsOf()).reasons).toEqual([{ kind: "goal-ended", goalId, status: "dropped", tasks: 1, inBacklog: true }]);
    });

    it("AC 13: planAheadDays on the function changes the cover window", async () => {
      const goalId = await aGoal();
      await scheduled(goalId, 10);
      expect(PACING_DEFAULTS.planAheadDays).toBeGreaterThan(10);
      expect((await reasonsOf()).reasons).toEqual([]);
      await ctx.db.update(businessFunctions).set({ pacing: { planAheadDays: 5 } }).where(eq(businessFunctions.id, functionId));
      expect((await reasonsOf()).reasons).toEqual([expect.objectContaining({ kind: "no-work", goalId })]);
    });

    it("a quiet goal with a result check that finished since is a reason again, and the read changes no goal", async () => {
      const goalId = await aGoal({ planQuietSince: new Date(Date.now() - DAY_MS) });
      expect((await reasonsOf()).reasons).toEqual([]);
      await finishedResultCheck(goalId, new Date());
      expect((await reasonsOf()).reasons.map((reason) => reason.kind)).toEqual(["no-work", "result-read"]);
      expect((await goalRow(goalId)).planQuietSince).not.toBeNull();
    });
  });

  /** PRD 4.1, 4.3 and AC 7, 14 and 17: the daily values, the goal review and the done value. */
  describe("the daily values and reviews", () => {
    const today = () => new Date().toISOString().slice(0, 10);
    /** Settled readings of `readers`, one each day, the last one yesterday. */
    const readings = async (values: number[], workProductId: string | null = null, lastDaysAgo = 1) => {
      const [measure] = await ctx.db.select().from(measures).where(and(eq(measures.businessFunctionId, functionId), eq(measures.key, "readers")));
      for (const [n, value] of values.entries()) {
        await ctx.db.insert(facts).values({ id: newId(), companyId, measureId: measure!.id, businessFunctionId: functionId, workProductId, value: String(value), source: "agent", readAt: new Date(Date.now() - (values.length - 1 - n + lastDaysAgo) * DAY_MS) });
      }
    };
    const northStar = (doneValue: number | null = null) => ctx.services.northStars.set(companyId, functionId, { statement: "More people read the site.", measureKey: "readers", doneValue });
    const reviewTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, functionId), eq(tasks.title, GOAL_REVIEW_TITLE)));
    const doneTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, functionId), eq(tasks.title, DONE_VALUE_TITLE)));

    it("writes one north_star_days row and one goal_paces row for each active goal, each day", async () => {
      await northStar(1000);
      await readings([100, 110, 120]);
      const goalId = await aGoal();
      await aGoal({ status: "proposed" });
      await ctx.services.outcomeLoop.daily(new Date());
      const days = await ctx.db.select().from(northStarDays);
      expect(days).toHaveLength(1);
      expect(days[0]).toMatchObject({ day: today(), current: 120 });
      expect(days[0]!.trend).toBeGreaterThan(0);
      expect(days[0]!.projectedDoneOn).not.toBeNull();
      const paces = await ctx.db.select().from(goalPaces);
      expect(paces).toHaveLength(1);
      expect(paces[0]).toMatchObject({ goalId, day: today(), current: 120, neededRateKind: "linear", actualRateKind: "linear" });
      expect(paces[0]!.status).not.toBe("no-data");
      // The same day again writes no second row.
      await newDay();
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await ctx.db.select().from(northStarDays)).toHaveLength(1);
      expect(await ctx.db.select().from(goalPaces)).toHaveLength(1);
    });

    it("writes no-data with fewer than minReadingsForPace readings", async () => {
      await readings([100, 110]);
      await aGoal();
      expect(PACING_DEFAULTS.minReadingsForPace).toBe(3);
      await ctx.services.outcomeLoop.daily(new Date());
      const [pace] = await ctx.db.select().from(goalPaces);
      expect(pace).toMatchObject({ status: "no-data", neededRate: null, actualRate: null });
      // A function with no north star writes no north star row.
      expect(await ctx.db.select().from(northStarDays)).toEqual([]);
    });

    it("on endOn, opens one 'Review the goal' with the wake goal_ended, the pace, the work products and their results, and the work not started", async () => {
      await readings([100, 110, 120]);
      const goalId = await aGoal({ endOn: today() });
      await scheduled(goalId, 3, { title: "Write the next long page" });
      const workProductId = await aWorkProduct();
      await scheduled(goalId, -1, { status: "done", workProductId, title: "Write the long page" });
      await readings([42], workProductId, 5);
      await ctx.services.outcomeLoop.daily(new Date());
      const [review, ...more] = await reviewTasks();
      expect(more).toEqual([]);
      expect(review).toMatchObject({ status: "todo", assigneeId: lead.id, openedWith: "goal_ended", goalId });
      const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, review!.id));
      expect(wakes.map((wake) => wake.reason)).toEqual(["goal_ended"]);
      for (const needle of [goalId, "Current: 120", "Status:", "Long page", "readers 42", "Write the next long page", "decide_goal"]) expect(review!.description, needle).toContain(needle);
      await newDay();
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await reviewTasks()).toHaveLength(1);
    });

    it("a goal whose endOn moved past its last review opens a second 'Review the goal' on the new endOn", async () => {
      await readings([100, 110, 120]);
      const goalId = await aGoal({ endOn: dayAt(-10) });
      await ctx.services.outcomeLoop.daily(new Date());
      const [first] = await reviewTasks();
      expect(first).toBeDefined();
      // The review opened on the old endOn. The person then moved endOn to today.
      await ctx.db.update(tasks).set({ createdAt: new Date(Date.now() - 10 * DAY_MS) }).where(eq(tasks.id, first!.id));
      await ctx.db.update(goals).set({ endOn: today() }).where(eq(goals.id, goalId));
      await newDay();
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await reviewTasks()).toHaveLength(2);
      await newDay();
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await reviewTasks()).toHaveLength(2);
    });

    /**
     * Plan Task E3: a look-back on a goal starts with the past reports on its open hypothesis. Plan Part W1: the
     * reports come from every team of the organization, and each names its team.
     */
    describe("the past reports on the hypothesis", () => {
      const report = (over: { teamId?: string; title: string; body: string; sourceRef: string }) => ctx.services.library.write({ companyId, teamId: over.teamId ?? teamId, kind: "lookback", title: over.title, body: over.body, sourceRef: over.sourceRef });

      it("a look-back on a goal with one open hypothesis lists the matching past reports of every team, with title, date and team", async () => {
        await readings([100, 110, 120]);
        await report({ title: "Look-back on the March pages", body: "The long pages kept their readers to the end.", sourceRef: "lookback:a" });
        await report({ title: "Look-back on the logo", body: "The new colour tested well.", sourceRef: "lookback:b" });
        const otherTeam = (await createTeam(ctx, companyId, { name: "Other", slug: "other" })).id;
        await report({ teamId: otherTeam, title: "Look-back of another team", body: "Long pages kept readers.", sourceRef: "lookback:c" });
        const goalId = await aGoal({ endOn: today() });
        await ctx.services.outcomeLoop.daily(new Date());
        const [review] = await reviewTasks();
        expect(review!.goalId).toBe(goalId);
        expect(review!.description).toContain('Past reports in the organization\'s library that share words with the hypothesis "Long pages" (long-pages):');
        expect(review!.description).toContain(`${today()}: "Look-back on the March pages" (look-back, team site-team)`);
        expect(review!.description).toContain(`${today()}: "Look-back of another team" (look-back, team other)`);
        expect(review!.description).not.toContain("the logo");
        expect(review!.description).not.toContain("search_library");
      });

      it("with no matching report, or with a decided hypothesis, the description names no past report", async () => {
        await readings([100, 110, 120]);
        await aGoal({ endOn: today() });
        await ctx.services.outcomeLoop.daily(new Date());
        const [first] = await reviewTasks();
        expect(first!.description).not.toMatch(/past report/i);
        await ctx.db.delete(tasks).where(eq(tasks.id, first!.id));
        await report({ title: "Look-back on the March pages", body: "The long pages kept their readers.", sourceRef: "lookback:a" });
        await ctx.db.update(hypotheses).set({ status: "held" }).where(eq(hypotheses.id, hypothesisId));
        await newDay();
        await ctx.services.outcomeLoop.daily(new Date());
        const [second] = await reviewTasks();
        expect(second!.description).not.toMatch(/past report/i);
      });
    });

    it("the north star reached, then a day with no reading, then reached again opens one task", async () => {
      await northStar(120);
      await readings([100, 110, 120]);
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await doneTasks()).toHaveLength(1);
      const [reached] = await ctx.db.select().from(northStarDays);
      await ctx.db.update(northStarDays).set({ day: dayAt(-2) });
      await ctx.db.insert(northStarDays).values({ northStarId: reached!.northStarId, day: dayAt(-1), current: null, trend: null, projectedDoneOn: null });
      await newDay();
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await doneTasks()).toHaveLength(1);
    });

    it("the north star at its done value opens one task for the lead, and a second day at the value opens none", async () => {
      await northStar(120);
      await readings([100, 110, 120]);
      await ctx.services.outcomeLoop.daily(new Date());
      const [done, ...more] = await doneTasks();
      expect(more).toEqual([]);
      expect(done).toMatchObject({ status: "todo", assigneeId: lead.id });
      expect(done!.description).toContain("120");
      // PRD 9, open question 2: the task does not say whether the team keeps its schedule.
      expect(done!.description).not.toContain("Keep the schedule");
      const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, done!.id));
      expect(wakes.map((wake) => wake.reason)).toEqual(["assigned"]);
      await ctx.db.update(northStarDays).set({ day: dayAt(-1) });
      await newDay();
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await doneTasks()).toHaveLength(1);
    });

    it("a north star short of its done value opens no task", async () => {
      await northStar(500);
      await readings([100, 110, 120]);
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await doneTasks()).toEqual([]);
    });
  });
  /** PRD 4.8 and AC 15: the daily job opens "Review the strategy" for the lead. */
  describe("the strategy review", () => {
    const strategyTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, functionId), eq(tasks.title, STRATEGY_REVIEW_TITLE)));
    const withNorthStar = async () => {
      const set = await ctx.services.northStars.set(companyId, functionId, { statement: "More people read the site.", measureKey: "readers", doneValue: null });
      return set.id;
    };
    const readingsOf = async (values: number[]) => {
      const [measure] = await ctx.db.select().from(measures).where(and(eq(measures.businessFunctionId, functionId), eq(measures.key, "readers")));
      for (const [n, value] of values.entries()) await ctx.db.insert(facts).values({ id: newId(), companyId, measureId: measure!.id, businessFunctionId: functionId, value: String(value), source: "agent", readAt: new Date(Date.now() - (values.length - n) * DAY_MS) });
    };

    it("opens one task for the lead with the wake strategy_review when reviewEveryDays passed, and none the next day", async () => {
      const northStarId = await withNorthStar();
      await ctx.db.insert(northStarDays).values({ northStarId, day: dayAt(-30), current: 10, trend: 1 });
      await ctx.services.outcomeLoop.daily(new Date());
      const [review, ...more] = await strategyTasks();
      expect(more).toEqual([]);
      expect(review).toMatchObject({ status: "todo", assigneeId: lead.id, openedWith: "strategy_review" });
      expect(review!.description).toContain("reviewing-the-strategy");
      const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, review!.id));
      expect(wakes.map((wake) => wake.reason)).toEqual(["strategy_review"]);
      await newDay();
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await strategyTasks()).toHaveLength(1);
    });

    it("a goal that becomes far-behind opens one even within reviewGapDays", async () => {
      await withNorthStar();
      await readingsOf([100, 100, 100]);
      const goalId = await aGoal();
      // A review opened yesterday.
      await ctx.db.transaction((tx) => ctx.services.tasks.createWithin(tx, companyId, { title: STRATEGY_REVIEW_TITLE, description: "", status: "done", priority: 0, assignee: { kind: "agent", id: lead.id }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, openedWith: "strategy_review" }));
      await ctx.db.update(tasks).set({ createdAt: new Date(Date.now() - DAY_MS) }).where(eq(tasks.title, STRATEGY_REVIEW_TITLE));
      await ctx.services.outcomeLoop.daily(new Date());
      const [pace] = await ctx.db.select().from(goalPaces).where(eq(goalPaces.goalId, goalId));
      expect(pace!.status).toBe("far-behind");
      const opened = (await strategyTasks()).filter((row) => row.status === "todo");
      expect(opened).toHaveLength(1);
      expect(opened[0]!.description).toContain(goalId);
    });

    it("a function with no north star opens no strategy review", async () => {
      await readingsOf([100, 100, 100]);
      await aGoal();
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await strategyTasks()).toEqual([]);
    });
  });
});

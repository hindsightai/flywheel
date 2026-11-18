import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, businessFunctions, facts, goalPaces, goals, hypotheses, measures, newId, northStarDays, rules, runs, taskComments, taskInteractions, tasks } from "@hindsight-os/db";
import { MeasureDefine, PACING_DEFAULTS, type TaskStatus } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { DONE_VALUE_TITLE, GOAL_REVIEW_TITLE, needsPlan, PLAN_TITLE } from "./outcome-loop";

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
    expect(await ctx.db.transaction((tx) => ctx.services.outcomeLoop.planNeeded(tx, companyId, functionId, reason, new Date()))).toBeNull();
    expect(await planTasks()).toHaveLength(1);
    await ctx.db.update(businessFunctions).set({ pacing: { maxPlanTasksPerDay: 2 } }).where(eq(businessFunctions.id, functionId));
    expect(await ctx.db.transaction((tx) => ctx.services.outcomeLoop.planNeeded(tx, companyId, functionId, reason, new Date()))).not.toBeNull();
    expect(await planTasks()).toHaveLength(2);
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
    const made = await ctx.services.businessFunctions.addDeliverableType(companyId, functionId, { key: `page-${newId().slice(-8)}`, label: "Page", fields: [], completedBy: null, maxBytes: null, needsDocument: null, isDeliverable: true, resultAfterHours: null }, { kind: "user", id: ctx.operator.id });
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

    it("the north star at its done value opens one task for the lead, and a second day at the value opens none", async () => {
      await northStar(120);
      await readings([100, 110, 120]);
      await ctx.services.outcomeLoop.daily(new Date());
      const [done, ...more] = await doneTasks();
      expect(more).toEqual([]);
      expect(done).toMatchObject({ status: "todo", assigneeId: lead.id });
      expect(done!.description).toContain("120");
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
});

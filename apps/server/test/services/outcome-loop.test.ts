import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, businessFunctions, deliverableTypes, facts, goalPaces, goals, hypotheses, measures, newId, northStarDays, northStars, routineRuns, routines as routinesTable, routineTriggers, rules, runs, taskComments, taskInteractions, tasks, workProducts } from "@hindsightai/db";
import { MeasureDefine, PACING_DEFAULTS, RoutineCreate, type RoutineSchedule, type TaskStatus } from "@hindsightai/shared";
import { boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, startRun, firstTaskOf } from "../support/fixtures";
import { expectFactLines } from "../support/fact-lines";
import { createTestContext, type TestContext } from "../support/harness";
import { nextDueAt } from "../../src/services/routine-schedule";
import { GOAL_REVIEW_TITLE, metDidNotMove, needsPlan, PLAN_TITLE, reviewIsDue, STRATEGY_REVIEW_TITLE } from "../../src/services/outcome-loop";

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

/** When the strategy review opens. */
describe("reviewIsDue", () => {
  const HOUR_MS = 3_600_000;
  const now = new Date("2026-11-17T12:00:00Z");
  const ago = (hours: number) => new Date(now.getTime() - hours * HOUR_MS);

  it("2 reviews a week are due 84 hours after the last one, on any day of the week", () => {
    expect(reviewIsDue(ago(84), now, { reviewsPerWeek: 2 })).toBe(true);
    expect(reviewIsDue(ago(83), now, { reviewsPerWeek: 2 })).toBe(false);
  });
  it("the boss sets another number of reviews a week", () => {
    expect(reviewIsDue(ago(24), now, { reviewsPerWeek: 7 })).toBe(true);
    expect(reviewIsDue(ago(167), now, { reviewsPerWeek: 1 })).toBe(false);
    expect(reviewIsDue(ago(168), now, { reviewsPerWeek: 1 })).toBe(true);
  });
});

describe("metDidNotMove", () => {
  const met = [{ status: "met" as const }];

  it("met goals with a north star that does not move or moves the wrong way", () => {
    expect(metDidNotMove(true, met, 0)).toBe(true);
    expect(metDidNotMove(true, met, -1)).toBe(true);
    expect(metDidNotMove(true, met, 1)).toBe(false);
    // A measure that gets better as it goes down: the right trend is below 0.
    expect(metDidNotMove(false, met, -1)).toBe(false);
    expect(metDidNotMove(false, met, 0)).toBe(true);
    expect(metDidNotMove(false, met, 1)).toBe(true);
  });
  it("no goal ended, a goal ended missed, or the trend is not known", () => {
    expect(metDidNotMove(true, [], 0)).toBe(false);
    expect(metDidNotMove(true, [...met, { status: "missed" }], 0)).toBe(false);
    expect(metDidNotMove(true, met, null)).toBe(false);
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
  const newDay = () => ctx.db.update(businessFunctions).set({ outcomeDailyOn: null }).where(eq(businessFunctions.id, functionId));
  const scheduled = async (goalId: string | null, startsInDays: number, over: Partial<typeof tasks.$inferInsert> = {}) => {
    const made = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Write a long page", description: "", status: "scheduled", priority: 0, assignee: { kind: "agent", id: writer.id }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, startsAt: new Date(Date.now() + startsInDays * DAY_MS), goalId }),
    );
    if (Object.keys(over).length > 0) await ctx.db.update(tasks).set(over).where(eq(tasks.id, made.id));
    return made.id;
  };
  /** A "Plan the schedule" task of the kind that the daily check opened before Task C4. */
  const aPlanAheadTask = async () =>
    (
      await ctx.db.transaction((tx) =>
        ctx.services.tasks.createWithin(tx, companyId, { title: PLAN_TITLE, description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: lead.id }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, openedWith: "plan_ahead" }),
      )
    ).id;
  /** A result check of the goal, on a new work product, that its reader finished at `finishedAt`. */
  const finishedResultCheck = async (goalId: string, finishedAt: Date) => {
    const id = await scheduled(goalId, -1);
    await ctx.db.update(tasks).set({ status: "done", completedAt: finishedAt, title: "Read the result of Long page", resultOfWorkProductId: await aWorkProduct() }).where(eq(tasks.id, id));
    return id;
  };

  /** Plan 2026-11-24, Task C4: the routine "Plan the schedule" that the server keeps for the function, and its schedule trigger. */
  const keptRoutine = async () => {
    await ctx.db.transaction((tx) => ctx.services.keptRoutines.ensureKeptRoutinesWithin(tx, companyId, functionId));
    const [routine] = await ctx.db.select().from(routinesTable).where(and(eq(routinesTable.businessFunctionId, functionId), eq(routinesTable.keptKey, "plan-the-schedule")));
    const [trigger] = await ctx.db.select().from(routineTriggers).where(eq(routineTriggers.routineId, routine!.id));
    return { routine: routine!, trigger: trigger! };
  };
  const dueOf = async (triggerId: string) => (await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt }).from(routineTriggers).where(eq(routineTriggers.id, triggerId)))[0]!.nextDueAt!;
  /** The tasks that the routine made. */
  const routineTasks = (routineId: string) =>
    ctx.db
      .select({ id: tasks.id, status: tasks.status })
      .from(tasks)
      .innerJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
      .where(eq(routineRuns.routineId, routineId));
  const drop = async (goalId: string) => expect((await ctx.request("POST", `/api/v1/agents/me/goals/${goalId}/decide`, { status: "dropped", reason: "The site moved." }, await on(lead))).status).toBe(200);

  it("daily opens no Plan the schedule task", async () => {
    await keptRoutine();
    await aGoal();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(1);
    expect(await planTasks()).toEqual([]);
    expect(await ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, functionId), eq(tasks.openedWith, "plan_ahead")))).toEqual([]);
  });

  it("daily does its work once a day for a function", async () => {
    await aGoal();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(1);
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(0);
    await newDay();
    expect(await ctx.services.outcomeLoop.daily(new Date())).toBe(1);
  });

  it("a dropped goal with scheduled work sets the Plan the schedule routine to run now", async () => {
    const { trigger } = await keptRoutine();
    expect((await dueOf(trigger.id)).getTime()).toBeGreaterThan(Date.now());
    const goalId = await aGoal();
    await scheduled(goalId, 3);
    await drop(goalId);
    expect((await dueOf(trigger.id)).getTime()).toBeLessThanOrEqual(Date.now());
    expect(await planTasks()).toEqual([]);
  });

  it("a goal the person declines, with scheduled work, sets the routine to run now", async () => {
    const { trigger } = await keptRoutine();
    // The set_goal guardrail holds the new goal, so it is proposed until the person decides.
    const res = await ctx.request("POST", "/api/v1/agents/me/goals", { businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 100, target: 200, startOn: dayAt(0), endOn: dayAt(60), approach: "Two long pages each week.", reason: "Long pages test the hypothesis." }, await on(lead));
    expect(res.status).toBe(202);
    const goalId = ((await res.json()) as { goal: { id: string } }).goal.id;
    await scheduled(goalId, 3);
    const [held] = (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === "set_goal" && row.status === "pending");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held!.id}/reject`, { reason: "Not now." })).status).toBe(200);
    expect((await goalRow(goalId)).status).toBe("declined");
    expect((await dueOf(trigger.id)).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("the routine sweep then runs it once, and the next run is the next 07:00", async () => {
    const { routine, trigger } = await keptRoutine();
    const goalId = await aGoal();
    await scheduled(goalId, 3);
    await drop(goalId);
    const at = new Date();
    expect(await ctx.services.routines.sweep(at)).toEqual({ fired: 1 });
    const made = await routineTasks(routine.id);
    expect(made).toEqual([{ id: expect.any(String), status: "todo" }]);
    // The run now does not move the daily schedule.
    expect(await dueOf(trigger.id)).toEqual(nextDueAt(trigger.schedule as RoutineSchedule, at));
    expect(await ctx.services.routines.sweep(new Date())).toEqual({ fired: 0 });
    expect(await routineTasks(routine.id)).toHaveLength(1);
  });

  it("with the routine's task open, a dropped goal adds its reason to that task as a comment", async () => {
    const { routine, trigger } = await keptRoutine();
    await ctx.services.routines.runNow(companyId, routine.id, null);
    const [open] = await routineTasks(routine.id);
    const due = await dueOf(trigger.id);
    const goalId = await aGoal();
    await scheduled(goalId, 3);
    await drop(goalId);
    const bodies = (await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, open!.id))).map((row) => row.body);
    expect(bodies).toEqual([`More reasons to plan:\n- Goal ${goalId} is dropped. Its 1 scheduled tasks moved to backlog. Keep, move or cancel each one.`]);
    // The comment wakes the lead. The schedule stays as it was, and no second task opens.
    expect((await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, open!.id))).map((wake) => wake.reason)).toContain("commented");
    expect(await dueOf(trigger.id)).toEqual(due);
    expect(await routineTasks(routine.id)).toHaveLength(1);
    // The same reason a second time adds nothing.
    const line = `Goal ${goalId} is dropped. Its 1 scheduled tasks moved to backlog. Keep, move or cancel each one.`;
    await ctx.db.transaction((tx) => ctx.services.routines.runSoonWithin(tx, companyId, routine.id, [line]));
    expect(await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, open!.id))).toHaveLength(1);
  });

  it("a function with no Plan the schedule routine still drops the goal, and nothing runs", async () => {
    const goalId = await aGoal();
    await scheduled(goalId, 3);
    await drop(goalId);
    expect((await goalRow(goalId)).status).toBe("dropped");
    expect(await ctx.db.select().from(routinesTable).where(eq(routinesTable.businessFunctionId, functionId))).toEqual([]);
  });

  /** A work product of the function, for the mark of a result check. */
  async function aWorkProduct(): Promise<string> {
    const made = await ctx.services.businessFunctions.addDeliverableType(companyId, functionId, { key: `page-${newId().slice(-8)}`, label: "Page", fields: [], completedBy: null, deliverableMedia: null, maxBytes: null, isDeliverable: true, resultAfterHours: null }, { kind: "user", id: ctx.operator.id });
    const type = made.deliverableTypes.at(-1)!;
    const created = await firstTaskOf(ctx, type.id).then((task) => ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: type.id, title: "Long page", fields: {}, source: "person", by: { kind: "user", id: ctx.operator.id }, task, scheduled: null })));
    return created.workProduct.id;
  }

  it("hold_plan records the reason on the open task of the routine", async () => {
    const goalId = await aGoal();
    const { routine } = await keptRoutine();
    await ctx.services.routines.runNow(companyId, routine.id, null);
    const [open] = await routineTasks(routine.id);
    // Any agent of the team may answer.
    const res = await ctx.request("POST", `/api/v1/agents/me/goals/${goalId}/hold-plan`, { reason: "Two results come in next week. More work waits for them." }, await on(writer));
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await goalRow(goalId)).planQuietSince).not.toBeNull();
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, open!.id));
    expect(comments.map((row) => row.body).join("\n")).toContain("Two results come in next week.");
    // The quiet goal is no reason to plan.
    expect((await ctx.services.outcomeLoop.planReasonsOf(companyId, functionId, new Date())).reasons).toEqual([]);
  });

  it("hold_plan records the reason on an open plan_ahead task of the old kind", async () => {
    const goalId = await aGoal();
    const plan = await aPlanAheadTask();
    expect((await ctx.request("POST", `/api/v1/agents/me/goals/${goalId}/hold-plan`, { reason: "The results come first." }, await on(lead))).status).toBe(200);
    expect((await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, plan))).map((row) => row.body).join("\n")).toContain("The results come first.");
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
      const plan = await aPlanAheadTask();
      const run = await startRun(ctx, companyId, lead.id, plan);
      await ctx.db.update(runs).set({ status: "completed", finishedAt: new Date(Date.now() - 2 * 3_600_000) }).where(eq(runs.id, run.id));
      await ctx.db.update(tasks).set({ status: "done", completedAt: new Date() }).where(eq(tasks.id, plan));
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

  /** PRD 4.1, 4.3 and AC 7 and 14: the daily values and the goal review. */
  describe("the daily values and reviews", () => {
    const today = () => new Date().toISOString().slice(0, 10);
    /** Settled readings of `readers`, one each day, the last one yesterday. */
    const readings = async (values: number[], workProductId: string | null = null, lastDaysAgo = 1) => {
      const [measure] = await ctx.db.select().from(measures).where(and(eq(measures.businessFunctionId, functionId), eq(measures.key, "readers")));
      for (const [n, value] of values.entries()) {
        await ctx.db.insert(facts).values({ id: newId(), companyId, measureId: measure!.id, businessFunctionId: functionId, workProductId, value: String(value), source: "agent", readAt: new Date(Date.now() - (values.length - 1 - n + lastDaysAgo) * DAY_MS) });
      }
    };
    const northStar = () => ctx.services.northStars.set(companyId, functionId, { statement: "More people read the site.", body: null, measureKeys: ["readers"] }, { kind: "user", id: ctx.operator.id });
    const reviewTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, functionId), eq(tasks.title, GOAL_REVIEW_TITLE)));

    it("writes one north_star_days row each day, and no row for a goal", async () => {
      await northStar();
      await readings([100, 110, 120]);
      await aGoal();
      await aGoal({ status: "proposed" });
      await ctx.services.outcomeLoop.daily(new Date());
      const days = await ctx.db.select().from(northStarDays);
      expect(days).toHaveLength(1);
      expect(days[0]).toMatchObject({ day: today(), current: 120 });
      expect(days[0]!.trend).toBeGreaterThan(0);
      // The server no longer writes a projected day.
      expect(days[0]!.projectedDoneOn).toBeNull();
      // The server does not judge a goal, so it writes no pace.
      expect(await ctx.db.select().from(goalPaces)).toEqual([]);
      // The same day again writes no second row.
      await newDay();
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await ctx.db.select().from(northStarDays)).toHaveLength(1);
    });

    it("the row of a north star with several measures holds the values of the first one", async () => {
      await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "replies", name: "Replies", source: "agent", from: "An agent of the team" }));
      await ctx.services.northStars.set(companyId, functionId, { statement: "More people read the site.", body: null, measureKeys: ["replies", "readers"] }, { kind: "user", id: ctx.operator.id });
      await readings([100, 110, 120]);
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await ctx.db.select().from(northStarDays)).toMatchObject([{ day: today(), current: null, trend: null }]);
    });

    it("a function with no north star writes no north star row", async () => {
      await readings([100, 110]);
      await aGoal();
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await ctx.db.select().from(northStarDays)).toEqual([]);
    });

    it("on endOn, opens one 'Review the goal' with the wake goal_ended, the numbers of the measure, the work products and their results, and the work not started", async () => {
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
      for (const needle of [goalId, `- Numbers of the measure: Value now: 120. Latest readings: 120 on ${dayAt(-1)}; 110 on ${dayAt(-2)}; 100 on ${dayAt(-3)}; 42 on ${dayAt(-5)}.`, "Long page", "readers 42", "Write the next long page"]) expect(review!.description, needle).toContain(needle);
      // The server gives the numbers and does not judge the goal.
      expect(review!.description).not.toMatch(/Status:|Pace|on-pace|behind|Projected|Expected now/);
      expectFactLines(review!.description, "reviewing-the-strategy");
      expect(review!.description).toContain(`- Goal: ${goalId}`);
      expect(review!.description).not.toMatch(/What to do|decide_goal|decide_hypothesis|change_scheduled_work|Review it/);
      await newDay();
      await ctx.services.outcomeLoop.daily(new Date());
      expect(await reviewTasks()).toHaveLength(1);
    });

    it("the goal review marks an early reading of a work product with the hours after it went out", async () => {
      await readings([100, 110, 120]);
      const goalId = await aGoal({ endOn: today() });
      const workProductId = await aWorkProduct();
      const [sentOut] = await ctx.db.update(workProducts).set({ sentOutAt: new Date(Date.now() - 6 * DAY_MS) }).where(eq(workProducts.id, workProductId)).returning();
      await ctx.db.update(deliverableTypes).set({ resultAfterHours: 168 }).where(eq(deliverableTypes.id, sentOut!.typeId));
      await scheduled(goalId, -1, { status: "done", workProductId, title: "Write the long page" });
      await readings([42], workProductId, 5);
      await ctx.services.outcomeLoop.daily(new Date());
      const [review] = await reviewTasks();
      expect(review!.description).toMatch(/readers 42 on \d{4}-\d{2}-\d{2}, an early reading 24 hours after it went out/);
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

    it("opens no task for a value the north star reaches, because a north star has no finish line", async () => {
      await northStar();
      // A row written before the done value went away still holds one. The server no longer reads it.
      await ctx.db.update(northStars).set({ doneValue: 120 });
      await readings([100, 110, 120]);
      await ctx.services.outcomeLoop.daily(new Date());
      const opened = await ctx.db.select({ title: tasks.title }).from(tasks).where(eq(tasks.businessFunctionId, functionId));
      expect(opened.filter((task) => /done value/i.test(task.title))).toEqual([]);
    });
  });
  /** The hourly job opens "Review the strategy" for the lead, about 2 times a week. */
  describe("the strategy review", () => {
    const HOUR_MS = 3_600_000;
    const strategyTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, functionId), eq(tasks.title, STRATEGY_REVIEW_TITLE))).orderBy(tasks.createdAt);
    const withNorthStar = async () => {
      const set = await ctx.services.northStars.set(companyId, functionId, { statement: "More people read the site.", body: null, measureKeys: ["readers"] }, { kind: "user", id: ctx.operator.id });
      return set.id;
    };
    const readingsOf = async (values: number[]) => {
      const [measure] = await ctx.db.select().from(measures).where(and(eq(measures.businessFunctionId, functionId), eq(measures.key, "readers")));
      for (const [n, value] of values.entries()) await ctx.db.insert(facts).values({ id: newId(), companyId, measureId: measure!.id, businessFunctionId: functionId, value: String(value), source: "agent", readAt: new Date(Date.now() - (values.length - n) * DAY_MS) });
    };
    /** The boss accepted the plan `hours` ago. */
    const planAccepted = (hours: number) => ctx.db.update(businessFunctions).set({ planAcceptedAt: new Date(Date.now() - hours * HOUR_MS) }).where(eq(businessFunctions.id, functionId));
    /** The review `id` opened `hours` ago, and the lead ended it. */
    const endedReview = (id: string, hours: number) => ctx.db.update(tasks).set({ status: "done", createdAt: new Date(Date.now() - hours * HOUR_MS) }).where(eq(tasks.id, id));
    const check = () => ctx.services.outcomeLoop.reviewStrategies(new Date());

    it("reviews a measured assignment without plan acceptance and coalesces repeated ticks", async () => {
      await withNorthStar();
      await ctx.db.update(businessFunctions).set({
        optionalPlanning: true, planAcceptedAt: null, createdAt: new Date(Date.now() - 85 * HOUR_MS),
      }).where(eq(businessFunctions.id, functionId));
      expect(await check()).toBe(1);
      await check();
      expect(await strategyTasks()).toHaveLength(1);
    });

    it("opens one task for the lead with the wake strategy_review 84 hours after the plan was accepted, and the next one 84 hours after that review", async () => {
      await withNorthStar();
      await planAccepted(83);
      expect(await check()).toBe(0);
      expect(await strategyTasks()).toEqual([]);
      await planAccepted(85);
      expect(await check()).toBe(1);
      const [review, ...more] = await strategyTasks();
      expect(more).toEqual([]);
      expect(review).toMatchObject({ status: "todo", assigneeId: lead.id, openedWith: "strategy_review" });
      expectFactLines(review!.description, "reviewing-the-strategy");
      expect(review!.description).toMatch(/^- Last review: none yet\. The plan was accepted on \d{4}-\d{2}-\d{2}\.$/m);
      expect(review!.description).not.toMatch(/Reasons for the review|Review the strategy of your team|Tell the person/);
      const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, review!.id));
      expect(wakes.map((wake) => wake.reason)).toEqual(["strategy_review"]);
      // The lead ended the review. The time counts from the day it opened.
      await endedReview(review!.id, 83);
      expect(await check()).toBe(0);
      await endedReview(review!.id, 84);
      expect(await check()).toBe(1);
      const [, second] = await strategyTasks();
      expect(second!.description).toMatch(/^- Last review: \d{4}-\d{2}-\d{2}$/m);
    });

    it("opens no second review while one is open, and writes the facts of now on the open one", async () => {
      await withNorthStar();
      await readingsOf([100, 100, 100]);
      const goalId = await aGoal();
      await planAccepted(85);
      expect(await check()).toBe(1);
      const [open] = await strategyTasks();
      expect(open!.description).toContain("- Goals that ended since the last review: none");
      // The review stays open for 2 weeks. A goal ends missed in that time.
      await ctx.db.update(tasks).set({ status: "in_progress", createdAt: new Date(Date.now() - 14 * DAY_MS) }).where(eq(tasks.id, open!.id));
      await planAccepted(20 * 24);
      await ctx.db.update(goals).set({ status: "missed", updatedAt: new Date() }).where(eq(goals.id, goalId));
      expect(await check()).toBe(0);
      const [same, ...more] = await strategyTasks();
      expect(more).toEqual([]);
      expect(same!.description).toContain(`  - Goal ${goalId} ended missed.`);
      expectFactLines(same!.description, "reviewing-the-strategy");
      expect(await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, same!.id))).toHaveLength(1);
    });

    it("opens no review before the plan is accepted, for a function that does not run, or for a function with no north star", async () => {
      await readingsOf([100, 100, 100]);
      await aGoal();
      await planAccepted(30 * 24);
      expect(await check()).toBe(0);
      await withNorthStar();
      await ctx.db.update(businessFunctions).set({ planAcceptedAt: null }).where(eq(businessFunctions.id, functionId));
      expect(await check()).toBe(0);
      await planAccepted(30 * 24);
      await ctx.db.update(businessFunctions).set({ status: "paused" }).where(eq(businessFunctions.id, functionId));
      expect(await check()).toBe(0);
      expect(await strategyTasks()).toEqual([]);
      await ctx.db.update(businessFunctions).set({ status: "running" }).where(eq(businessFunctions.id, functionId));
      expect(await check()).toBe(1);
    });

    it("a team from before the change, with a stored 28 days and a review 4 days ago, gets the next review now", async () => {
      await withNorthStar();
      await planAccepted(60 * 24);
      await ctx.db.update(businessFunctions).set({ pacing: { reviewEveryDays: 28, reviewGapDays: 14, planAheadDays: 21 } }).where(eq(businessFunctions.id, functionId));
      const old = await ctx.db.transaction((tx) => ctx.services.tasks.createWithin(tx, companyId, { title: STRATEGY_REVIEW_TITLE, description: "", status: "done", priority: 0, assignee: { kind: "agent", id: lead.id }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, openedWith: "strategy_review" }));
      await endedReview(old.id, 3 * 24);
      expect(await check()).toBe(0);
      await endedReview(old.id, 4 * 24);
      expect(await check()).toBe(1);
      expect((await strategyTasks()).filter((row) => row.status === "todo")).toHaveLength(1);
    });

    it("a goal that ended missed opens the review before its time, once", async () => {
      await withNorthStar();
      await readingsOf([100, 100, 100]);
      const goalId = await aGoal();
      await planAccepted(10 * 24);
      const last = await ctx.db.transaction((tx) => ctx.services.tasks.createWithin(tx, companyId, { title: STRATEGY_REVIEW_TITLE, description: "", status: "done", priority: 0, assignee: { kind: "agent", id: lead.id }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, openedWith: "strategy_review" }));
      await endedReview(last.id, 24);
      expect(await check()).toBe(0);
      await ctx.db.update(goals).set({ status: "missed", updatedAt: new Date() }).where(eq(goals.id, goalId));
      expect(await check()).toBe(1);
      const opened = (await strategyTasks()).filter((row) => row.status === "todo");
      expect(opened).toHaveLength(1);
      expect(opened[0]!.description).toContain(`  - Goal ${goalId} ended missed.`);
      // The lead ends that review. The goal ended before it opened, so it opens no other.
      await ctx.db.update(tasks).set({ status: "done" }).where(eq(tasks.id, opened[0]!.id));
      expect(await check()).toBe(0);
    });

    it.each(["lower", "higher"] as const)("interprets a falling trend against the stored %s direction", async (better) => {
      const northStarId = await withNorthStar();
      const goalId = await aGoal();
      await planAccepted(24);
      await ctx.db.update(measures).set({ better }).where(and(eq(measures.businessFunctionId, functionId), eq(measures.key, "readers")));
      await ctx.db.insert(northStarDays).values({ northStarId, day: dayAt(0), current: 100, trend: -1 });
      await ctx.db.update(goals).set({ status: "met", updatedAt: new Date() }).where(eq(goals.id, goalId));
      expect(await check()).toBe(better === "lower" ? 0 : 1);
    });

    it("met goals with a north star that does not move open the review before its time, with the trend", async () => {
      const northStarId = await withNorthStar();
      const goalId = await aGoal();
      await planAccepted(24);
      await ctx.db.insert(northStarDays).values({ northStarId, day: dayAt(0), current: 100, trend: 0 });
      expect(await check()).toBe(0);
      await ctx.db.update(goals).set({ status: "met", updatedAt: new Date() }).where(eq(goals.id, goalId));
      expect(await check()).toBe(1);
      const [review] = await strategyTasks();
      expect(review!.description).toContain(`  - Goal ${goalId} ended met.`);
      expect(review!.description).toContain("  - The trend of readers over the last 28 days is 0 a day. It does not move the way the measure gets better.");
    });

    it("gives each number of the north star with its trend since the last review, each goal with its latest readings, and the work that went out", async () => {
      await withNorthStar();
      await readingsOf([100, 110, 120, 130, 140]);
      const goalId = await aGoal();
      const before = await aWorkProduct();
      const after = await aWorkProduct();
      await ctx.db.update(workProducts).set({ sentOutAt: new Date(Date.now() - 6 * DAY_MS) }).where(eq(workProducts.id, before));
      await ctx.db.update(workProducts).set({ title: "The long page of this week", sentOutAt: new Date(Date.now() - DAY_MS) }).where(eq(workProducts.id, after));
      await planAccepted(4 * 24);
      expect(await check()).toBe(1);
      const [review] = await strategyTasks();
      const text = review!.description;
      expect(text).toContain('- North star: "More people read the site."');
      expect(text).toContain("  - readers: value now 140. Trend over the last 4 days: 7.5 a day.");
      expect(text).toContain(`  - Goal ${goalId}: readers to 200 by ${dayAt(60)}. Approach: Two long pages each week. Value now: 140. Latest readings: 140 on ${dayAt(-1)}; 130 on ${dayAt(-2)}; 120 on ${dayAt(-3)}; 110 on ${dayAt(-4)}; 100 on ${dayAt(-5)}.`);
      expect(text).toContain(`  - ${dayAt(-1)}: "The long page of this week" (workProductId ${after})`);
      expect(text).not.toContain(before);
      expect(text).not.toMatch(/behind|Status:|on pace/);
      expectFactLines(text, "reviewing-the-strategy");
    });
  });
});

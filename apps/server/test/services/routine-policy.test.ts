import { and, eq, isNull } from "drizzle-orm";
import { businessFunctions, functionPathSteps, newId, routineRuns, routineTriggers, tasks } from "@hindsightai/db";
import { RoutineCreate, type RoutineRun } from "@hindsightai/shared";
import { createCompany } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  // Its own database: a pick holds the company row lock across one long transaction.
  // Legacy fixture for channel metrics, roles and scheduled tasks from the original package.
  ctx = await createLegacyWorkflowContext({}, { databaseSuffix: "routine_policy" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const operator = () => ({ kind: "user", id: ctx.operator.id }) as const;
const hourly = { kind: "schedule" as const, enabled: true, schedule: { kind: "interval" as const, everyMinutes: 60 } };
const make = async (body: Record<string, unknown>) =>
  (await ctx.services.routines.create(companyId, RoutineCreate.parse({ name: "Morning standup", taskTitle: "Standup {date} {time}", ...body }), operator())).routine;
const runNow = (routineId: string) => ctx.services.routines.runNow(companyId, routineId, operator());
const runsOf = async (routineId: string): Promise<RoutineRun[]> => ctx.services.routines.runs(companyId, { routineId });

describe("what a routine does while its last task is open", () => {
  it("skips by default, which is what it did before the policy", async () => {
    const routine = await make({});
    expect(routine.onOverlap).toBe("skip");
    expect((await runNow(routine.id)).outcome).toBe("materialised");
    expect((await runNow(routine.id)).outcome).toBe("skipped");
  });

  it("keeps one follow-up queued while a run is open, and records the rest as skipped with the reason", async () => {
    const routine = await make({ onOverlap: "queue_one" });
    const first = await runNow(routine.id);
    const second = await runNow(routine.id);
    const third = await runNow(routine.id);
    expect([first.outcome, second.outcome, third.outcome]).toEqual(["materialised", "materialised", "skipped"]);
    expect(third.detail).toBe(`${first.taskIdentifier} is still open and ${second.taskIdentifier} waits behind it.`);
  });

  it("makes a task every time with queue_all", async () => {
    const routine = await make({ onOverlap: "queue_all" });
    await runNow(routine.id);
    await runNow(routine.id);
    expect((await runNow(routine.id)).outcome).toBe("materialised");
  });

  it("reads a routine written with skipWhenOpen off as queue_all", async () => {
    const routine = await make({ skipWhenOpen: false });
    expect(routine.onOverlap).toBe("queue_all");
    expect(routine.skipWhenOpen).toBe(false);
  });
});

describe("what a routine does with the times it missed", () => {
  const theTrigger = async (routineId: string) => (await ctx.services.routines.get(companyId, routineId)).triggers[0]!;
  const offFiveHours = async (routineId: string) => {
    const trigger = await theTrigger(routineId);
    await ctx.services.routines.patchTrigger(companyId, routineId, trigger.id, { enabled: false });
    await ctx.db.update(routineTriggers).set({ lastFiredAt: new Date(Date.now() - 5 * 3_600_000 - 60_000) }).where(eq(routineTriggers.id, trigger.id));
    return trigger.id;
  };

  it("fires one run per missed window, capped at 3, when the trigger is turned back on with catch_up", async () => {
    const routine = await make({ onOverlap: "queue_all", onMissed: "catch_up", trigger: hourly });
    const triggerId = await offFiveHours(routine.id);
    const back = await ctx.services.routines.patchTrigger(companyId, routine.id, triggerId, { enabled: true });
    const runs = await runsOf(routine.id);
    expect(runs.map((run) => [run.outcome, run.trigger, run.triggerId])).toEqual([
      ["materialised", "schedule", triggerId],
      ["materialised", "schedule", triggerId],
      ["materialised", "schedule", triggerId],
    ]);
    // Then the clock restarts from now.
    expect(new Date(back.nextDueAt!).getTime()).toBeGreaterThan(Date.now());
  });

  it("fires nothing for the missed windows with skip", async () => {
    const routine = await make({ onOverlap: "queue_all", trigger: hourly });
    expect(routine.onMissed).toBe("skip");
    const triggerId = await offFiveHours(routine.id);
    await ctx.services.routines.patchTrigger(companyId, routine.id, triggerId, { enabled: true });
    expect(await runsOf(routine.id)).toEqual([]);
  });

  it("fires one run per missed window when the routine is turned back on with catch_up", async () => {
    const routine = await make({ onOverlap: "queue_all", onMissed: "catch_up", trigger: hourly });
    const trigger = await theTrigger(routine.id);
    // The last run the trigger made was two and a half hours ago.
    await ctx.services.routines.sweep(new Date(new Date(trigger.nextDueAt!).getTime() + 1000));
    const [made] = await runsOf(routine.id);
    await ctx.db.update(routineRuns).set({ createdAt: new Date(Date.now() - 2.5 * 3_600_000) }).where(eq(routineRuns.id, made!.id));

    await ctx.services.routines.patch(companyId, routine.id, { enabled: false }, operator());
    await ctx.services.routines.patch(companyId, routine.id, { enabled: true }, operator());
    const runs = await runsOf(routine.id);
    expect(runs.filter((run) => run.outcome === "materialised")).toHaveLength(3);
  });
});

describe("what a routine does on a quiet day", () => {
  const pick = () => ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: {} }, operator());

  it("skips when no task of the function changed since the last run, and says so", async () => {
    const made = await pick();
    await ctx.db.update(businessFunctions).set({ status: "running", planAcceptedAt: new Date() }).where(eq(businessFunctions.id, made.businessFunctionId));
    // The entry's routines run after the boss approves the pilot.
    await ctx.db.insert(functionPathSteps).values({ id: newId(), companyId, businessFunctionId: made.businessFunctionId, stepKey: "pilot", status: "done", doneAt: new Date() });
    const routineId = made.routineIds[0]!;
    await ctx.services.routines.patch(companyId, routineId, { onOverlap: "queue_all", skipWhenQuiet: true }, operator());

    expect((await runNow(routineId)).outcome).toBe("materialised");
    const quiet = await runNow(routineId);
    expect(quiet).toMatchObject({ outcome: "skipped", detail: "Nothing changed since the last run." });

    // A task of the function that no routine made changes.
    const [ofFunction] = await ctx.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.businessFunctionId, made.businessFunctionId), isNull(tasks.routineRunId)))
      .limit(1);
    await ctx.db.update(tasks).set({ updatedAt: new Date(Date.now() + 1000) }).where(eq(tasks.id, ofFunction!.id));
    expect((await runNow(routineId)).outcome).toBe("materialised");
  });

  it("never skips for quiet when the routine has no function", async () => {
    const routine = await make({ onOverlap: "queue_all", skipWhenQuiet: true });
    await runNow(routine.id);
    expect((await runNow(routine.id)).outcome).toBe("materialised");
  });
});

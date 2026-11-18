import { and, asc, eq, inArray } from "drizzle-orm";
import { teamTests, newId, type Database, type Executor } from "@hindsight-os/db";
import { EVIDENCE_NOTE_MAX, PACING_LABELS, pacingOf, SYSTEM_ACTOR, type TeamTest, type TeamTestCreate, type TeamTestDecide, type TeamTestPeriod, type TeamTestPlannedPeriod } from "@hindsight-os/shared";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findFunction, findFunctionForUpdate } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { measuresByKeys } from "../repos/facts";
import { leadOfFunction } from "../repos/function-of-task";
import { dayIn } from "./business-functions";
import { addEvidenceWithin, findHypothesis, isOpen } from "./hypotheses";
import { isSettled, measureValues, type Reading } from "./measure-value";
import type { MemoryService } from "./memory";
import { requireDeclaredMeasure } from "./north-stars";
import { zoneOf } from "./outcome-loop";
import { numberWords } from "./pace";
import { median } from "./progress";
import { requireOnTeam } from "./team-lead";
import type { TaskService } from "./tasks";

/**
 * Team tests (PRD 4.10). A team test compares periods of one measure. It tests a hypothesis of scope `team`: a change
 * to the whole team's work that no single piece of work can test. The server reads the period before the start day and
 * the periods after it. On the review day it opens "Decide the team test" for the lead.
 */

export const TEAM_TEST_REVIEW_TITLE = "Decide the team test";
/** PRD 4.10: the limit the review task states. */
export const OTHER_CAUSES_LIMIT = "A comparison of periods cannot rule out other causes, such as a season or an outside event.";
const NOT_YOUR_TEAM = "This function is not the work of your team.";
const DAY_MS = 86_400_000;
/** The longest note of evidence a hypothesis keeps. */

type TeamTestRow = typeof teamTests.$inferSelect;
const OPEN: ReadonlyArray<TeamTestRow["status"]> = ["running", "due"];

const addDays = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * The periods of a team test, the days the team switches the change, and the review day. The function is pure.
 *
 * The period before is the `periodDays` before `startOn`, with no change. Each period after a switch starts once the
 * readings of the switch are settled: `settleDays` after it. With `alternate`, the team makes the change, reverts it,
 * and makes it again. The review day is the day after the last period, plus the settle time, so the last readings are
 * settled on it.
 */
export function teamTestPlan(test: { startOn: string; periodDays: number; alternate: boolean }, settleDays: number): { periods: TeamTestPlannedPeriod[]; switchDays: string[]; reviewOn: string } {
  const periods: TeamTestPlannedPeriod[] = [{ startOn: addDays(test.startOn, -test.periodDays), endOn: addDays(test.startOn, -1), withChange: false }];
  const switchDays: string[] = [];
  const blocks = test.alternate ? 3 : 1;
  for (let block = 0; block < blocks; block += 1) {
    const switchDay = addDays(test.startOn, block * (settleDays + test.periodDays));
    switchDays.push(switchDay);
    const startOn = addDays(switchDay, settleDays);
    periods.push({ startOn, endOn: addDays(startOn, test.periodDays - 1), withChange: block % 2 === 0 });
  }
  return { periods, switchDays, reviewOn: addDays(periods.at(-1)!.endOn, settleDays + 1) };
}

/** The spread of the values: the median distance from their median. Null with no value. */
export function spreadOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const mid = median(values);
  return median(values.map((value) => Math.abs(value - mid)));
}

/** The median, the spread and the count of `values`. */
const statsOf = (values: readonly number[]) => ({ median: values.length > 0 ? median(values) : null, spread: spreadOf(values), count: values.length });

/** The readings that count in a period: read on one of its days in `timezone`, and settled at `now`. */
const valuesIn = (readings: readonly Reading[], period: TeamTestPlannedPeriod, settleDays: number, now: Date, timezone: string): number[] =>
  readings
    .filter((reading) => {
      const day = dayIn(timezone, reading.readAt);
      return day >= period.startOn && day <= period.endOn && isSettled(reading, settleDays, now);
    })
    .map((reading) => reading.value);

/** Each period with the median, the spread and the count of its settled readings. The function is pure. */
export function periodStats(readings: readonly Reading[], periods: readonly TeamTestPlannedPeriod[], settleDays: number, now: Date, timezone: string): TeamTestPeriod[] {
  return periods.map((period) => ({ ...period, ...statsOf(valuesIn(readings, period, settleDays, now, timezone)) }));
}

/** One period's values in words. */
function statsWords(stats: { median: number | null; spread: number | null; count: number }): string {
  if (stats.median === null) return "no settled reading.";
  return `median ${numberWords(stats.median)}, spread ${numberWords(stats.spread ?? 0)}, ${stats.count} ${stats.count === 1 ? "reading" : "readings"}.`;
}

/** The description of "Decide the team test". */
export function reviewDescription(test: Pick<TeamTestRow, "id" | "measureKey" | "change" | "alternate">, periods: readonly TeamTestPeriod[], pooled: { with: ReturnType<typeof statsOf>; without: ReturnType<typeof statsOf> } | null): string {
  return [
    `The team test ${test.id} reached its review day. Decide it.`,
    `The change: ${JSON.stringify(test.change)}. The measure: ${test.measureKey}.`,
    "",
    "The periods:",
    ...periods.map((period) => `- ${period.startOn} to ${period.endOn}, ${period.withChange ? "with" : "without"} the change: ${statsWords(period)}`),
    ...(pooled ? ["", `All periods with the change: ${statsWords(pooled.with)}`, `All periods without the change: ${statsWords(pooled.without)}`] : []),
    "",
    OTHER_CAUSES_LIMIT,
    "Look for other causes in the same days, such as a season, an outside event or other work of the team.",
    "Decide with decide_team_test: kept or reverted. Name the other causes you checked in otherCausesChecked. Give the reason with the numbers.",
  ].join("\n");
}

export interface TeamTestServiceDeps {
  db: Database;
  log: Logger;
  tasks: Pick<TaskService, "createWithin">;
  now?: () => Date;
  /** PRD 4.15.1: a test that starts or is decided goes to the team's memory after the commit. */
  memory?: Pick<MemoryService, "retainTeamTest"> | undefined;
}

export function createTeamTestService(deps: TeamTestServiceDeps) {
  const { db, log } = deps;
  const clock = deps.now ?? (() => new Date());

  /** The settle days of the test's measure. 0 when the function no longer declares it. */
  async function settleDaysOf(tx: Executor, businessFunctionId: string, measureKey: string): Promise<number> {
    const [measure] = await measuresByKeys(tx, businessFunctionId, [measureKey]);
    return measure?.settleDays ?? 0;
  }

  async function toTeamTest(tx: Executor, row: TeamTestRow): Promise<TeamTest> {
    const plan = teamTestPlan(row, await settleDaysOf(tx, row.businessFunctionId, row.measureKey));
    return {
      id: row.id,
      companyId: row.companyId,
      businessFunctionId: row.businessFunctionId,
      hypothesisId: row.hypothesisId,
      measureKey: row.measureKey,
      change: row.change,
      startOn: row.startOn,
      periodDays: row.periodDays,
      alternate: row.alternate,
      reviewOn: row.reviewOn,
      reviewTaskId: row.reviewTaskId,
      status: row.status,
      periods: plan.periods,
      switchDays: plan.switchDays,
      result: (row.result as TeamTest["result"]) ?? null,
      decision: row.decision,
      reason: row.reason,
      otherCausesChecked: row.otherCausesChecked,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  return {
    /**
     * An agent of the team starts a team test. The hypothesis must be an open hypothesis of the function with scope
     * `team`, and the function must declare the measure. One more running test than `maxTeamTests` gets 409. A piece
     * test can run at the same time.
     */
    async start(companyId: string, agentId: string, input: TeamTestCreate): Promise<TeamTest> {
      const found = await findFunction(db, companyId, input.businessFunctionId);
      if (!found) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: input.businessFunctionId });
      await requireOnTeam(db, companyId, found.id, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: found.id, agentId }));
      const hypothesis = await findHypothesis(db, companyId, input.hypothesisId);
      if (!hypothesis || hypothesis.businessFunctionId !== found.id) throw new ValidationError("Name a hypothesis of this function.", { field: "hypothesisId", hypothesisId: input.hypothesisId });
      if (hypothesis.scope !== "team") throw new ValidationError("A team test tests a hypothesis of scope team. Test a hypothesis of scope piece with start_experiment.", { field: "hypothesisId", scope: hypothesis.scope });
      if (!isOpen(hypothesis.status)) throw new ValidationError(`The hypothesis is ${hypothesis.status}. Test an open hypothesis.`, { field: "hypothesisId", status: hypothesis.status });
      await requireDeclaredMeasure(db, companyId, found.id, input.measureKey);
      const row = await db.transaction(async (tx) => {
        const fn = await findFunctionForUpdate(tx, companyId, found.id);
        if (!fn) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: found.id });
        const { maxTeamTests } = pacingOf(fn.pacing, (await findCompanyById(tx, companyId))?.pacing);
        const open = await tx.select({ id: teamTests.id }).from(teamTests).where(and(eq(teamTests.companyId, companyId), eq(teamTests.businessFunctionId, fn.id), inArray(teamTests.status, [...OPEN])));
        if (open.length >= maxTeamTests) {
          throw new ConflictError(`The function has ${open.length} team tests running. The setting "${PACING_LABELS.maxTeamTests}" is ${maxTeamTests}. Decide a team test first, or ask the person to change the setting.`, { code: "conflict", maxTeamTests });
        }
        const { reviewOn } = teamTestPlan(input, await settleDaysOf(tx, fn.id, input.measureKey));
        const [inserted] = await tx
          .insert(teamTests)
          .values({ id: newId(), companyId, businessFunctionId: fn.id, hypothesisId: hypothesis.id, measureKey: input.measureKey, change: input.change, startOn: input.startOn, periodDays: input.periodDays, alternate: input.alternate, reviewOn, status: "running" })
          .returning();
        return inserted!;
      });
      log.info("team test started", { companyId, businessFunctionId: found.id, teamTestId: row.id, agentId, reviewOn: row.reviewOn });
      const test = await toTeamTest(db, row);
      void deps.memory?.retainTeamTest({ companyId, agentId, test });
      return test;
    },

    /**
     * An agent of the team decides a team test: `kept` or `reverted`, with the other causes it checked and the reason.
     * The decision adds evidence to the hypothesis. A decided test gets 409.
     */
    async decide(companyId: string, agentId: string, teamTestId: string, input: TeamTestDecide): Promise<TeamTest> {
      const [found] = await db.select().from(teamTests).where(and(eq(teamTests.companyId, companyId), eq(teamTests.id, teamTestId)));
      if (!found) throw new NotFoundError("Team test not found", { teamTestId });
      await requireOnTeam(db, companyId, found.businessFunctionId, agentId, () => new ForbiddenError(NOT_YOUR_TEAM, { businessFunctionId: found.businessFunctionId, agentId }));
      const now = clock();
      const row = await db.transaction(async (tx) => {
        const [locked] = await tx.select().from(teamTests).where(eq(teamTests.id, found.id)).for("update");
        if (!locked || locked.status === "decided") throw new ConflictError("The team test is decided already.", { code: "conflict", teamTestId });
        const [updated] = await tx.update(teamTests).set({ status: "decided", decision: input.decision, reason: input.reason, otherCausesChecked: input.otherCausesChecked, decidedAt: now }).where(eq(teamTests.id, locked.id)).returning();
        const note = `Team test ${input.decision}: ${input.reason} Other causes checked: ${input.otherCausesChecked}`.slice(0, EVIDENCE_NOTE_MAX);
        const linked = await addEvidenceWithin(tx, companyId, locked.hypothesisId, { kind: "team-test", ref: locked.id, note });
        if (!linked) log.warn("the decided team test was not linked to its hypothesis", { companyId, teamTestId: locked.id, hypothesisId: locked.hypothesisId });
        return updated!;
      });
      log.info("team test decided", { companyId, businessFunctionId: row.businessFunctionId, teamTestId: row.id, agentId, decision: input.decision });
      const test = await toTeamTest(db, row);
      void deps.memory?.retainTeamTest({ companyId, agentId, test });
      return test;
    },

    /**
     * The sweep (PRD 5.3). Each running test whose review day has come, in the function's own day, gets one "Decide
     * the team test" for the lead, with the values of each period. The test becomes `due`. A function with no lead
     * gets none, and the log says so. Answers how many tasks opened.
     */
    async openDueReviews(at: Date): Promise<number> {
      const running = await db.select().from(teamTests).where(eq(teamTests.status, "running")).orderBy(asc(teamTests.reviewOn), asc(teamTests.id));
      let opened = 0;
      for (const due of running) {
        try {
          if (due.reviewOn > dayIn(await zoneOf(db, due.businessFunctionId), at)) continue;
          const lead = await leadOfFunction(db, due.companyId, due.businessFunctionId);
          if (!lead) {
            log.warn("no team test review: the function has no lead", { companyId: due.companyId, teamTestId: due.id, businessFunctionId: due.businessFunctionId });
            continue;
          }
          const values = await measureValues(db, due.companyId, due.businessFunctionId, due.measureKey);
          const settleDays = values?.combine.settleDays ?? 0;
          const plan = teamTestPlan(due, settleDays);
          const readings = values?.readings ?? [];
          const timezone = values?.timezone ?? "UTC";
          const periods = periodStats(readings, plan.periods, settleDays, at, timezone);
          const pool = (withChange: boolean) => statsOf(plan.periods.filter((period) => period.withChange === withChange).flatMap((period) => valuesIn(readings, period, settleDays, at, timezone)));
          const pooled = due.alternate ? { with: pool(true), without: pool(false) } : null;
          const made = await db.transaction(async (tx) => {
            const [row] = await tx.select().from(teamTests).where(eq(teamTests.id, due.id)).for("update");
            if (!row || row.status !== "running") return null;
            const task = await deps.tasks.createWithin(
              tx,
              row.companyId,
              { title: TEAM_TEST_REVIEW_TITLE, description: reviewDescription(row, periods, pooled), status: "todo", priority: 0, assignee: { kind: "agent", id: lead }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: row.businessFunctionId },
              null,
              { createdBy: SYSTEM_ACTOR },
            );
            await tx.update(teamTests).set({ status: "due", reviewTaskId: task.id, result: { periods } }).where(eq(teamTests.id, row.id));
            return task;
          });
          if (made) {
            opened += 1;
            log.info("team test review opened", { companyId: due.companyId, teamTestId: due.id, taskId: made.id, leadAgentId: lead });
          }
        } catch (err) {
          log.warn("the review of a team test failed", { companyId: due.companyId, teamTestId: due.id, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return opened;
    },
  };
}

export type TeamTestService = ReturnType<typeof createTeamTestService>;

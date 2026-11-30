import { and, asc, eq, inArray, isNotNull, lt } from "drizzle-orm";
import { agents, goals, hypotheses, measures, tasks, type Executor } from "@hindsight-os/db";
import { pacingOf, type TaskStatus } from "@hindsight-os/shared";
import { findFunction } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { leadOfFunction } from "../repos/function-of-task";
import type { OutcomeGoal, OutcomeOfRun } from "../runtime/prompt";
import { dayIn } from "./business-functions";
import { goalWarningsOf, paceToday, type GoalRow } from "./goals";
import { activeNorthStarOf, northStarValuesWithin } from "./north-stars";
import { zoneOf } from "./outcome-loop";

/**
 * PRD 4.7: what a run of the function sees of its north star and its goals. Null when the function has no active
 * north star. The lead gets the active goals with their pace, the schedule of the next `planAheadDays`, the result
 * checks due and the open hypotheses. Another agent gets the north star and the goal its task serves.
 */

const DAY_MS = 86_400_000;
/** A result check in one of these statuses is due now. */
const OPEN: readonly TaskStatus[] = ["todo", "in_progress", "in_review", "blocked"];

export async function outcomeOfRun(
  db: Executor,
  companyId: string,
  businessFunctionId: string,
  agentId: string,
  taskGoalId: string | null,
  now: Date,
): Promise<OutcomeOfRun | null> {
  const northStar = await activeNorthStarOf(db, companyId, businessFunctionId);
  if (!northStar) return null;
  const fn = await findFunction(db, companyId, businessFunctionId);
  if (!fn) return null;
  const settings = pacingOf(fn.pacing, (await findCompanyById(db, companyId))?.pacing);
  const values = await northStarValuesWithin(db, companyId, fn, northStar, now);
  const declared = await db.select().from(measures).where(and(eq(measures.businessFunctionId, fn.id), inArray(measures.key, northStar.measureKeys)));
  const byLead = (await leadOfFunction(db, companyId, fn.id)) === agentId;
  const base = {
    byLead,
    northStar: {
      statement: northStar.statement,
      body: northStar.body,
      measures: values.measures.map((value) => {
        const measure = declared.find((row) => row.key === value.measureKey);
        return { key: value.measureKey, name: measure?.name ?? null, definition: measure ? `${measure.unit}${measure.fromName ? `, read from ${measure.fromName}` : ""}` : null, current: value.current, trend: value.trend };
      }),
      doneValue: northStar.doneValue,
      projectedDoneOn: values.projectedDoneOn,
    },
    planAheadDays: settings.planAheadDays,
    maxChars: settings.outcomePromptChars,
  };
  const titles = async (rows: readonly GoalRow[]) => {
    const ids = [...new Set(rows.map((row) => row.hypothesisId))];
    const found = ids.length > 0 ? await db.select({ id: hypotheses.id, title: hypotheses.title }).from(hypotheses).where(inArray(hypotheses.id, ids)) : [];
    return new Map(found.map((row) => [row.id, row.title]));
  };
  const toOutcomeGoal = async (row: GoalRow, hypothesisTitles: Map<string, string>, full: boolean): Promise<OutcomeGoal> => ({
    id: row.id,
    measureKey: row.measureKey,
    startValue: row.startValue,
    target: row.target,
    endOn: row.endOn,
    approach: row.approach,
    hypothesis: hypothesisTitles.get(row.hypothesisId) ?? null,
    pace: full && row.status === "active" ? await paceToday(db, companyId, fn, row, now) : null,
    warnings: full ? await goalWarningsOf(db, companyId, row) : [],
  });

  const active = await db.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), eq(goals.status, "active"))).orderBy(goals.endOn, goals.createdAt, goals.id);
  if (!byLead) {
    // The task's goal must be a goal of the run's function.
    const [goal] = taskGoalId ? await db.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), eq(goals.id, taskGoalId))) : [];
    return { ...base, goals: goal ? [await toOutcomeGoal(goal, await titles([goal]), false)] : [], schedule: [], resultChecks: [], hypotheses: [] };
  }

  const hypothesisTitles = await titles(active);
  const zone = await zoneOf(db, fn.id);
  const until = new Date(now.getTime() + settings.planAheadDays * DAY_MS);
  const scheduled = await db
    .select({ title: tasks.title, startsAt: tasks.startsAt, goalId: tasks.goalId, assigneeId: tasks.assigneeId, assigneeKind: tasks.assigneeKind, resultOf: tasks.resultOfWorkProductId })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), eq(tasks.status, "scheduled"), isNotNull(tasks.startsAt), lt(tasks.startsAt, until)))
    .orderBy(asc(tasks.startsAt), asc(tasks.id));
  const due = await db
    .select({ title: tasks.title, assigneeId: tasks.assigneeId, assigneeKind: tasks.assigneeKind })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), isNotNull(tasks.resultOfWorkProductId), inArray(tasks.status, [...OPEN])))
    .orderBy(asc(tasks.createdAt), asc(tasks.id));
  const agentIds = [...new Set([...scheduled, ...due].flatMap((row) => (row.assigneeKind === "agent" && row.assigneeId ? [row.assigneeId] : [])))];
  const names = new Map((agentIds.length > 0 ? await db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, agentIds)) : []).map((row) => [row.id, row.name]));
  const nameOf = (row: { assigneeKind: string | null; assigneeId: string | null }) => (row.assigneeKind === "agent" && row.assigneeId ? (names.get(row.assigneeId) ?? null) : null);
  const open = await db
    .select({ title: hypotheses.title, status: hypotheses.status })
    .from(hypotheses)
    .where(and(eq(hypotheses.companyId, companyId), eq(hypotheses.businessFunctionId, fn.id), inArray(hypotheses.status, ["proposed", "testing"])))
    .orderBy(hypotheses.createdAt, hypotheses.id);
  return {
    ...base,
    goals: await Promise.all(active.map((row) => toOutcomeGoal(row, hypothesisTitles, true))),
    schedule: scheduled.filter((row) => row.resultOf === null).map((row) => ({ day: dayIn(zone, row.startsAt!), title: row.title, assignee: nameOf(row), goalId: row.goalId })),
    resultChecks: [
      ...due.map((row) => ({ day: null, title: row.title, assignee: nameOf(row) })),
      ...scheduled.filter((row) => row.resultOf !== null).map((row) => ({ day: dayIn(zone, row.startsAt!), title: row.title, assignee: nameOf(row) })),
    ],
    hypotheses: open,
  };
}

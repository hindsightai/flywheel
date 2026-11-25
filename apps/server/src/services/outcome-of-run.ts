import { and, asc, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { agents, goals, hypotheses, measures, memoryPages, taskComments, tasks, type Executor } from "@hindsight-os/db";
import { pacingOf, type TaskStatus } from "@hindsight-os/shared";
import { findFunction } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { leadOfFunction } from "../repos/function-of-task";
import type { MemoryPageRow } from "../repos/memory-pages";
import type { OutcomeGoal, OutcomeOfRun, OutcomePage } from "../runtime/prompt";
import { dayIn } from "./business-functions";
import { goalWarningsOf, paceToday, type GoalRow } from "./goals";
import { activeNorthStarOf, northStarValuesWithin } from "./north-stars";
import { PLAN_ROUTINE_KEY, zoneOf } from "./outcome-loop";

/**
 * PRD 4.7: what a run of the function sees of its north star and its goals. Null when the function has no active
 * north star. The lead gets the active goals with their pace, the schedule of the next `planAheadDays`, the result
 * checks due and the open hypotheses. Another agent gets the north star and the goal its task serves.
 */

const DAY_MS = 86_400_000;
/** A result check in one of these statuses is due now. */
const OPEN: readonly TaskStatus[] = ["todo", "in_progress", "in_review", "blocked"];

/** The body of a page as the run reads it. Null leaves the page out. */
export type PageBody = { content: string; lastRefreshedAt: string | null };
/** Reads the bodies of the pages, by row id. A page that fails to load is not in the answer. */
export type ReadPages = (rows: readonly MemoryPageRow[]) => Promise<Map<string, PageBody>>;

/** The run's task as the choice of pages needs it. */
export interface RunTaskOfOutcome {
  id: string;
  openedWith: string | null;
  goalId: string | null;
  description: string;
  /** The `keptKey` of the routine that made the task. Null for a task that no kept routine made. */
  keptKey?: string | null;
}

/**
 * PRD 4.15.5: the pages a run reads, in the order of the table. The pages of a goal are its "How ... is going" and
 * the "Evidence on" of its hypothesis. `plan_ahead` reads the pages of each goal its task names, then "What moves".
 * A task of the kept routine "Plan the schedule" reads the pages of each active goal, then "What moves" (Task C4).
 * `goal_ended` reads the goal's pages, then "What we tried". `strategy_review` reads "What moves", "What we tried",
 * "Decisions and their effects", then the pages of each active goal. Another task with a goal reads the goal's pages.
 * A retired page is left out. A page that no longer refreshes stays.
 */
async function pagesOfRun(db: Executor, companyId: string, businessFunctionId: string, task: RunTaskOfOutcome | null, active: ReadonlyArray<Pick<GoalRow, "id" | "hypothesisId">>, readPages: ReadPages | undefined): Promise<OutcomePage[]> {
  if (!task || !readPages) return [];
  const rows = await db.select().from(memoryPages).where(and(eq(memoryPages.companyId, companyId), eq(memoryPages.businessFunctionId, businessFunctionId), isNull(memoryPages.retiredAt), isNotNull(memoryPages.modelId)));
  const byKind = (kind: MemoryPageRow["kind"], ownerId: string | null = null) => rows.find((row) => row.kind === kind && (ownerId === null || row.ownerId === ownerId));
  const goalsById = async (ids: readonly string[]) => (ids.length > 0 ? await db.select({ id: goals.id, hypothesisId: goals.hypothesisId }).from(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, businessFunctionId), inArray(goals.id, [...ids]))) : []);
  const chosen: Array<{ row: MemoryPageRow | undefined; goalId: string | null }> = [];
  const ofGoal = (goal: Pick<GoalRow, "id" | "hypothesisId">) => chosen.push({ row: byKind("goal", goal.id), goalId: goal.id }, { row: byKind("hypothesis", goal.hypothesisId), goalId: goal.id });
  const functionPage = (kind: MemoryPageRow["kind"]) => chosen.push({ row: byKind(kind), goalId: null });
  if (task.keptKey === PLAN_ROUTINE_KEY) {
    // The task names no goal. The routine plans for each active goal of the function.
    for (const goal of active) ofGoal(goal);
    functionPage("north-star");
  } else if (task.openedWith === "plan_ahead") {
    // The goals the task names: in its description and in the reasons added to it as comments.
    const comments = await db.select({ body: taskComments.body }).from(taskComments).where(eq(taskComments.taskId, task.id));
    const text = [task.description, ...comments.map((comment) => comment.body)].join("\n");
    for (const goal of active.filter((row) => text.includes(row.id))) ofGoal(goal);
    functionPage("north-star");
  } else if (task.openedWith === "strategy_review") {
    functionPage("north-star");
    functionPage("tried");
    functionPage("effects");
    for (const goal of active) ofGoal(goal);
  } else if (task.goalId) {
    const [goal] = await goalsById([task.goalId]);
    if (goal) ofGoal(goal);
    if (task.openedWith === "goal_ended") functionPage("tried");
  }
  const picked = chosen.filter((item): item is { row: MemoryPageRow; goalId: string | null } => item.row !== undefined);
  const bodies = await readPages(picked.map((item) => item.row));
  return picked.flatMap(({ row, goalId }) => {
    const body = bodies.get(row.id);
    return body ? [{ id: row.id, name: row.name, goalId, content: body.content, lastRefreshedAt: body.lastRefreshedAt }] : [];
  });
}

export async function outcomeOfRun(
  db: Executor,
  companyId: string,
  businessFunctionId: string,
  agentId: string,
  taskGoalId: string | null,
  now: Date,
  run: { task?: RunTaskOfOutcome | null; readPages?: ReadPages } = {},
): Promise<OutcomeOfRun | null> {
  const northStar = await activeNorthStarOf(db, companyId, businessFunctionId);
  if (!northStar) return null;
  const fn = await findFunction(db, companyId, businessFunctionId);
  if (!fn) return null;
  const settings = pacingOf(fn.pacing, (await findCompanyById(db, companyId))?.pacing);
  const values = await northStarValuesWithin(db, companyId, fn, northStar, now);
  const [measure] = await db.select().from(measures).where(and(eq(measures.businessFunctionId, fn.id), eq(measures.key, northStar.measureKey))).limit(1);
  const byLead = (await leadOfFunction(db, companyId, fn.id)) === agentId;
  const base = {
    byLead,
    northStar: {
      statement: northStar.statement,
      measureKey: northStar.measureKey,
      measureName: measure?.name ?? null,
      measureDefinition: measure ? `${measure.unit}${measure.fromName ? `, read from ${measure.fromName}` : ""}` : null,
      current: values.current,
      trend: values.trend,
      doneValue: northStar.doneValue,
      projectedDoneOn: values.projectedDoneOn,
    },
    planAheadDays: settings.planAheadDays,
    maxChars: settings.outcomePromptChars,
    pagesMaxChars: settings.outcomePagesChars,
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
  const pages = await pagesOfRun(db, companyId, fn.id, run.task ?? null, active, run.readPages);
  if (!byLead) {
    // The task's goal must be a goal of the run's function.
    const [goal] = taskGoalId ? await db.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), eq(goals.id, taskGoalId))) : [];
    return { ...base, goals: goal ? [await toOutcomeGoal(goal, await titles([goal]), false)] : [], schedule: [], resultChecks: [], hypotheses: [], pages };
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
    pages,
  };
}

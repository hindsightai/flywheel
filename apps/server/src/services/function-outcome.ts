import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { agents, experiments, goals, hypotheses, runs, taskComments, teamTests, tasks, type Executor } from "@hindsight-os/db";
import type { FunctionProgress, ProgressGoal } from "@hindsight-os/shared";
import type { BusinessFunctionRow } from "../repos/business-functions";
import { leadOfFunction } from "../repos/function-of-task";
import { findOpenApproveForEffect } from "../repos/interactions";
import { goalNumbers, goalWarningsOf, NO_NUMBERS, toGoal } from "./goals";
import { toHypothesis } from "./hypotheses";
import { activeNorthStarOf, northStarValuesWithin, toNorthStar } from "./north-stars";

async function strategyReviewOf(db: Executor, companyId: string, functionId: string): Promise<FunctionProgress["latestStrategyReview"]> {
  const completed = and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, functionId), eq(tasks.openedWith, "strategy_review"), eq(tasks.status, "done"));
  const completedAt = sql<Date>`coalesce(${tasks.completedAt}, ${tasks.updatedAt})`.mapWith(tasks.updatedAt);
  const newest = [desc(completedAt), desc(tasks.id)];
  const [latest] = await db.select({ identifier: tasks.identifier }).from(tasks).where(completed).orderBy(...newest).limit(1);
  if (!latest) return null;

  const leadId = await leadOfFunction(db, companyId, functionId);
  if (!leadId) return latest;
  const [author] = await db.select({ id: agents.id, name: agents.name }).from(agents)
    .where(and(eq(agents.id, leadId), eq(agents.companyId, companyId)));
  if (!author) return latest;

  // report_progress writes a task comment. A successful run that finished the review can also carry the
  // lead's final report. Ignore bare acknowledgments and use the same completion order for both sources.
  const source = { identifier: tasks.identifier, completedAt };
  const hasProse = (body: typeof taskComments.body | typeof runs.summary) => sql`
    trim(${body}) ~ '[[:alnum:]].*[[:space:]].*[[:alnum:]]'
    and trim(${body}) !~* '^(done|all done|review (is )?(complete|completed|done)|task (is )?(complete|completed|done))[.![:space:]]*$'
    and ${body} !~* '^I could not make progress on this task after [0-9]+ tries'
  `;
  const [comments, reports] = await Promise.all([
    db.select({ ...source, body: taskComments.body, at: taskComments.createdAt }).from(tasks)
      .innerJoin(taskComments, and(eq(taskComments.taskId, tasks.id), eq(taskComments.companyId, companyId)))
      .where(and(completed, eq(taskComments.authorKind, "agent"), eq(taskComments.authorId, leadId), hasProse(taskComments.body)))
      .orderBy(...newest, desc(taskComments.createdAt), desc(taskComments.id)).limit(1),
    db.select({ ...source, body: runs.summary, at: runs.finishedAt }).from(tasks)
      .innerJoin(runs, and(eq(runs.taskId, tasks.id), eq(runs.companyId, companyId)))
      .where(and(completed, eq(runs.agentId, leadId), inArray(runs.harness, ["codex_local", "claude_local"]),
        eq(runs.status, "completed"), eq(runs.outcome, "completed"), isNotNull(runs.finishedAt), hasProse(runs.summary)))
      .orderBy(...newest, desc(runs.finishedAt), desc(runs.id)).limit(1),
  ]);
  const comment = comments[0];
  const report = reports[0];
  const entry = report && (!comment || report.completedAt >= comment.completedAt) ? report : comment;
  if (!entry?.body || !entry.at) return latest;
  // Keep the opening paragraph for the dashboard and the original Markdown for reading in place.
  const body = entry.body.trim();
  const opening = body.split(/\r?\n[ \t]*\r?\n/u, 1)[0]!;
  const excerpt = opening.length > 600 ? "" : opening;
  return { identifier: entry.identifier, assessment: { author, excerpt, ...(body !== excerpt ? { body } : {}), at: entry.at.toISOString() } };
}

/**
 * PRD 5.2: what the team page shows of the function's outcome. The active north star with its values today, the
 * active and proposed goals with the numbers of their measures, every hypothesis, and the next start of scheduled work. The server
 * computes each value now. No row stores it.
 */
export async function outcomeOfFunction(
  db: Executor,
  companyId: string,
  fn: Pick<BusinessFunctionRow, "id" | "pacing">,
  now: Date,
  includeStrategy: boolean,
) {
  const star = await activeNorthStarOf(db, companyId, fn.id);
  const northStar = star ? { ...toNorthStar(star), values: await northStarValuesWithin(db, companyId, fn, star, now) } : null;

  const rows = await db.select().from(hypotheses).where(and(eq(hypotheses.companyId, companyId), eq(hypotheses.businessFunctionId, fn.id))).orderBy(asc(hypotheses.createdAt), asc(hypotheses.id));
  const titleOf = new Map(rows.map((row) => [row.id, row.title]));
  const open = await db.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), inArray(goals.status, ["active", "proposed"]))).orderBy(asc(goals.createdAt), asc(goals.id));
  const goalsOut: ProgressGoal[] = [];
  for (const row of open) {
    let request: ProgressGoal["request"] = null;
    if (row.status === "proposed") {
      const waiting = await findOpenApproveForEffect(db, companyId, "set_goal", "goalId", row.id);
      const [task] = waiting ? await db.select({ identifier: tasks.identifier }).from(tasks).where(eq(tasks.id, waiting.taskId)) : [];
      if (waiting && task) request = { id: waiting.id, taskIdentifier: task.identifier };
    }
    goalsOut.push({
      ...toGoal(row),
      ...(row.status === "active" ? await goalNumbers(db, companyId, row, now) : NO_NUMBERS),
      warnings: await goalWarningsOf(db, companyId, row),
      hypothesisTitle: titleOf.get(row.hypothesisId) ?? null,
      request,
    });
  }

  const active = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), eq(tasks.status, "in_progress"))).limit(1);
  const [next] = active.length > 0 ? [] : await db.select({ startsAt: tasks.startsAt }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, fn.id), eq(tasks.status, "scheduled"))).orderBy(asc(tasks.startsAt)).limit(1);
  const outcome = { northStar, goals: goalsOut, hypotheses: rows.map(toHypothesis), nextStartsAt: next?.startsAt?.toISOString() ?? null };
  // A per-work-product chart only needs its readings. Avoid querying the same review for every row in the gallery.
  if (!includeStrategy) return outcome;
  const [latestStrategyReview, pieceTests, periodTests] = await Promise.all([
    strategyReviewOf(db, companyId, fn.id),
    db.select({ hypothesisId: experiments.hypothesisId, title: experiments.question, reviewOn: experiments.reviewOn }).from(experiments)
      .where(and(eq(experiments.companyId, companyId), eq(experiments.businessFunctionId, fn.id), eq(experiments.status, "running"), isNotNull(experiments.hypothesisId))),
    db.select({ hypothesisId: teamTests.hypothesisId, title: teamTests.change, reviewOn: teamTests.reviewOn }).from(teamTests)
      .where(and(eq(teamTests.companyId, companyId), eq(teamTests.businessFunctionId, fn.id), eq(teamTests.status, "running"))),
  ]);
  const runningHypothesisTests = [...pieceTests, ...periodTests].flatMap(test => test.hypothesisId ? [{ ...test, hypothesisId: test.hypothesisId }] : []);
  return { ...outcome, latestStrategyReview, runningHypothesisTests };
}

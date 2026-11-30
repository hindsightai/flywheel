import { and, asc, eq, inArray } from "drizzle-orm";
import { goals, hypotheses, tasks, type Executor } from "@hindsight-os/db";
import type { ProgressGoal, ProgressNorthStar, Hypothesis } from "@hindsight-os/shared";
import type { BusinessFunctionRow } from "../repos/business-functions";
import { findOpenApproveForEffect } from "../repos/interactions";
import { goalNumbers, goalWarningsOf, NO_NUMBERS, toGoal } from "./goals";
import { toHypothesis } from "./hypotheses";
import { activeNorthStarOf, northStarValuesWithin, toNorthStar } from "./north-stars";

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
): Promise<{ northStar: ProgressNorthStar | null; goals: ProgressGoal[]; hypotheses: Hypothesis[]; nextStartsAt: string | null }> {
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
  return { northStar, goals: goalsOut, hypotheses: rows.map(toHypothesis), nextStartsAt: next?.startsAt?.toISOString() ?? null };
}

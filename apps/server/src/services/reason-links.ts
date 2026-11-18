import { and, eq } from "drizzle-orm";
import { experiments, goals, hypotheses, type Executor } from "@hindsight-os/db";
import type { ReasonLink } from "@hindsight-os/shared";
import { ValidationError } from "../errors";

/** The reason columns of a change row (PRD 4.11). */
export interface ReasonColumns {
  reasonHypothesisId: string | null;
  reasonGoalId: string | null;
  reasonExperimentId: string | null;
}

export const NO_REASON_LINK: ReasonColumns = { reasonHypothesisId: null, reasonGoalId: null, reasonExperimentId: null };

/**
 * The columns of a reason link, after a check that each named hypothesis, goal and test is of the organization. A
 * link to something else gets 400. No link gives null columns.
 */
export async function reasonColumnsOf(db: Executor, companyId: string, link: ReasonLink | undefined): Promise<ReasonColumns> {
  if (!link) return NO_REASON_LINK;
  const checks = [
    { id: link.hypothesisId, table: hypotheses, field: "hypothesisId", words: "a hypothesis" },
    { id: link.goalId, table: goals, field: "goalId", words: "a goal" },
    { id: link.experimentId, table: experiments, field: "experimentId", words: "a test" },
  ] as const;
  for (const check of checks) {
    if (!check.id) continue;
    const [row] = await db.select({ id: check.table.id }).from(check.table).where(and(eq(check.table.companyId, companyId), eq(check.table.id, check.id))).limit(1);
    if (!row) throw new ValidationError(`Name ${check.words} of your organization as the reason.`, { field: check.field });
  }
  return { reasonHypothesisId: link.hypothesisId ?? null, reasonGoalId: link.goalId ?? null, reasonExperimentId: link.experimentId ?? null };
}

/**
 * The columns of a reason link on the yes to a held change. The link was checked when the agent asked. A hypothesis,
 * goal or test deleted while the request waited gives a null column, so the yes still writes the change.
 */
export async function keptReasonColumnsOf(db: Executor, companyId: string, link: ReasonLink | undefined): Promise<ReasonColumns> {
  if (!link) return NO_REASON_LINK;
  const exists = async (table: typeof hypotheses | typeof goals | typeof experiments, id: string | undefined) =>
    id ? (await db.select({ id: table.id }).from(table).where(and(eq(table.companyId, companyId), eq(table.id, id))).limit(1)).length > 0 : false;
  return {
    reasonHypothesisId: (await exists(hypotheses, link.hypothesisId)) ? link.hypothesisId! : null,
    reasonGoalId: (await exists(goals, link.goalId)) ? link.goalId! : null,
    reasonExperimentId: (await exists(experiments, link.experimentId)) ? link.experimentId! : null,
  };
}

/** The reason link of a body that may carry one. */
export const linkOf = (body: { hypothesisId?: string | undefined; goalId?: string | undefined; experimentId?: string | undefined }): ReasonLink | undefined =>
  body.hypothesisId || body.goalId || body.experimentId ? { ...(body.hypothesisId ? { hypothesisId: body.hypothesisId } : {}), ...(body.goalId ? { goalId: body.goalId } : {}), ...(body.experimentId ? { experimentId: body.experimentId } : {}) } : undefined;

import { and, desc, eq } from "drizzle-orm";
import { newId, reviewChecks, ruleHits, type Database, type Executor } from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { DomainError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { keyOfRule, listActiveRules, stageKeyOf } from "../repos/rules";
import { findTask, type TaskRow } from "../repos/tasks";
import { findWorkProduct, listWorkProductActivity, type WorkProductRow } from "../repos/work-products";
import type { BoundAgent } from "./agent-api";

/**
 * Part 5: an agent other than the one that filed the deliverable reviews it. The filer is the agent that created
 * the task. A task an install or a person made has no filer, so nothing on it is a review.
 */
export function isReviewer(task: Pick<TaskRow, "createdByKind" | "createdById">, actor: RequestActor): boolean {
  return actor.kind === "agent" && task.createdByKind === "agent" && task.createdById !== null && task.createdById !== actor.id;
}

/** One check a review answers: the key of a person rule and its question. */
export interface ReviewCheck {
  ruleKey: string;
  question: string;
}

/** The reviewer's newest answer to one check, on the current revision. */
export interface ReviewAnswer {
  id: string;
  ruleKey: string;
  passed: boolean;
  note: string | null;
}

/** What one review of a work product must answer, and what the reviewer answered on the current revision. */
export interface ReviewOfTask {
  workProduct: WorkProductRow;
  /** The newest revision of the deliverable. Null when nobody wrote it yet. */
  revision: { id: string; createdAt: Date } | null;
  checks: ReviewCheck[];
  answers: Map<string, ReviewAnswer>;
}

/** 422: a check has no answer, or a done follows a failed check. */
export class ChecksUnansweredError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("checks_unanswered", 422, message, details);
  }
}

const quoted = (checks: readonly ReviewCheck[]) => checks.map((check) => `"${check.question}"`).join(" ");

/** The newest revision of the work product's deliverable, or null. */
async function currentRevisionOf(exec: Executor, companyId: string, workProductId: string): Promise<{ id: string; createdAt: Date } | null> {
  const doc = await findDocumentByOwnerKey(exec, companyId, "work_product", workProductId, WORK_PRODUCT_DELIVERABLE_KEY);
  const revision = doc?.currentRevisionId ? await findRevisionById(exec, companyId, doc.currentRevisionId) : null;
  return revision ? { id: revision.id, createdAt: revision.createdAt } : null;
}

/**
 * Plan Part F, Task F1: the checks a review of this task answers, and the answers of the reviewer.
 *
 * The checks are the checks of the active person rules that bind the task: the rules of the work product's function
 * and of every team, for the stage of the task, and for the role of the reviewer or for every role. This is the
 * filter of the run prompt's Rules section. Null when the task has no work product.
 */
export async function reviewOfTask(exec: Executor, companyId: string, task: Pick<TaskRow, "workProductId" | "workProductStageId">, agentId: string): Promise<ReviewOfTask | null> {
  if (!task.workProductId) return null;
  const workProduct = await findWorkProduct(exec, companyId, task.workProductId);
  if (!workProduct) return null;
  const stageKey = task.workProductStageId ? await stageKeyOf(exec, companyId, task.workProductStageId) : null;
  const roleKey = (await findAgent(exec, companyId, agentId))?.solutionRoleKey ?? null;
  const rows = (await listActiveRules(exec, companyId, [workProduct.businessFunctionId], { stageKey, roleKey })).filter((row) => row.source === "person" && row.checkQuestion);
  const checks: ReviewCheck[] = [];
  for (const row of rows) checks.push({ ruleKey: await keyOfRule(exec, companyId, row), question: row.checkQuestion! });
  const revision = await currentRevisionOf(exec, companyId, workProduct.id);
  const answers = new Map<string, ReviewAnswer>();
  if (revision && checks.length > 0) {
    const rowsOfAnswers = await exec
      .select()
      .from(reviewChecks)
      .where(and(eq(reviewChecks.companyId, companyId), eq(reviewChecks.workProductId, workProduct.id), eq(reviewChecks.revisionId, revision.id), eq(reviewChecks.agentId, agentId)))
      .orderBy(desc(reviewChecks.createdAt), desc(reviewChecks.id));
    for (const row of rowsOfAnswers) if (!answers.has(row.ruleKey)) answers.set(row.ruleKey, { id: row.id, ruleKey: row.ruleKey, passed: row.passed, note: row.note });
  }
  return { workProduct, revision, checks, answers };
}

const unanswered = (review: ReviewOfTask) => review.checks.filter((check) => !review.answers.has(check.ruleKey));
const failedOf = (review: ReviewOfTask) => review.checks.filter((check) => review.answers.get(check.ruleKey)?.passed === false);

/**
 * The gate on a reviewer's done. Answers whether the review has checks that all passed. It throws 422 when a check
 * has no answer, or has a failed answer. A work product with no version has nothing to check. A done after the
 * reviewer sent the current version back, or after the work product left the stage of the task, passes nothing, so
 * the gate does not apply.
 */
export async function assertChecksPassed(exec: Executor, companyId: string, task: TaskRow, actor: RequestActor): Promise<boolean> {
  if (!isReviewer(task, actor)) return false;
  const review = await reviewOfTask(exec, companyId, task, actor.id);
  if (!review || review.checks.length === 0 || !review.revision) return false;
  if (review.workProduct.stageId !== task.workProductStageId) return false;
  const since = review.revision.createdAt.getTime();
  const sentBack = (await listWorkProductActivity(exec, review.workProduct.id)).some((row) => row.kind === "sent_back" && row.taskId === task.id && row.createdAt.getTime() >= since);
  if (sentBack) return false;
  const missing = unanswered(review);
  const failed = failedOf(review);
  if (missing.length === 0 && failed.length === 0) return true;
  const parts = [
    ...(missing.length > 0 ? [`Answer each check with record_review before you mark this review done. These checks have no answer: ${quoted(missing)}`] : []),
    ...(failed.length > 0 ? [`These checks failed: ${quoted(failed)} A failed check sends the work back. Move it with move_work_product, then mark your task done.`] : []),
  ];
  throw new ChecksUnansweredError(parts.join(" "), { taskId: task.id, missing: missing.map((check) => check.ruleKey), failed: failed.map((check) => check.ruleKey) });
}

/**
 * The gate on a reviewer's send-back, inside the move's transaction. It throws 422 when a check has no answer, and
 * when no check failed and the move has no note. Answers the failed answers, with their questions. A send-back
 * from a task that is no review, or of a work product with no version, has no gate.
 */
export async function assertSendBackAnswered(exec: Executor, companyId: string, task: TaskRow, actor: RequestActor, note: string | null): Promise<Array<ReviewAnswer & { question: string }>> {
  if (!isReviewer(task, actor)) return [];
  const review = await reviewOfTask(exec, companyId, task, actor.id);
  if (!review || review.checks.length === 0 || !review.revision) return [];
  const missing = unanswered(review);
  if (missing.length > 0) {
    throw new ChecksUnansweredError(`Answer each check with record_review before you send the work back. These checks have no answer: ${quoted(missing)}`, { taskId: task.id, missing: missing.map((check) => check.ruleKey) });
  }
  const failed = failedOf(review).map((check) => ({ ...review.answers.get(check.ruleKey)!, question: check.question }));
  if (failed.length === 0 && !note?.trim()) {
    throw new ChecksUnansweredError("Every check passed. A send-back needs a failed check or a note that says what must change.", { taskId: task.id });
  }
  return failed;
}

/**
 * Each failed check of a send-back writes one `check_failed` hit. The source is the answer, `review:<answer id>`, so
 * a second send-back of the same version does not count the same answer again.
 */
export async function writeCheckFailedHits(exec: Executor, companyId: string, businessFunctionId: string, failed: readonly ReviewAnswer[]): Promise<void> {
  for (const answer of failed) {
    const sourceId = `review:${answer.id}`;
    const [seen] = await exec.select({ id: ruleHits.id }).from(ruleHits).where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.sourceId, sourceId), eq(ruleHits.kind, "check_failed"))).limit(1);
    if (!seen) await exec.insert(ruleHits).values({ id: newId(), companyId, businessFunctionId, ruleKey: answer.ruleKey, sourceId, kind: "check_failed" });
  }
}

/** The body of `record_review`. */
export interface RecordReviewInput {
  checks: Array<{ ruleKey: string; passed: boolean; note?: string | null | undefined }>;
}

/** What `record_review` answers: each check of the review, with the answer on the current version, or null. */
export interface RecordedReview {
  workProductId: string;
  revisionId: string;
  checks: Array<{ ruleKey: string; question: string; passed: boolean | null; note: string | null }>;
}

export interface ReviewServiceDeps {
  db: Database;
  log: Logger;
}

export function createReviewService(deps: ReviewServiceDeps) {
  const { db } = deps;

  /**
   * Plan Part F, Task F1: `record_review`. The agent answers checks of its review, from its own open task of the work
   * product. The answers are for the current version of the deliverable. A new answer to a check replaces the old one.
   */
  async function record(p: BoundAgent, workProductId: string, input: RecordReviewInput): Promise<RecordedReview> {
    const workProduct = await findWorkProduct(db, p.companyId, workProductId);
    if (!workProduct) throw new NotFoundError("Work product not found", { workProductId });
    const task = p.taskId ? await findTask(db, p.companyId, p.taskId) : null;
    if (!task || task.workProductId !== workProduct.id || task.status === "done" || task.status === "cancelled") {
      throw new ForbiddenError("Record a review from your own open task of this work product.", { code: "forbidden", workProductId });
    }
    return db.transaction(async (tx) => {
      const review = await reviewOfTask(tx, p.companyId, task, p.agentId);
      if (!review?.revision) throw new ChecksUnansweredError("This work product has no version to review. The owner of its stage writes one with write_deliverable.", { workProductId });
      const known = new Set(review.checks.map((check) => check.ruleKey));
      const unknown = input.checks.filter((answer) => !known.has(answer.ruleKey)).map((answer) => answer.ruleKey);
      if (unknown.length > 0) {
        const list = review.checks.length === 0 ? "This review has no checks." : `The checks of this review are: ${review.checks.map((check) => `${check.ruleKey} "${check.question}"`).join("; ")}.`;
        throw new ChecksUnansweredError(`These keys name no check of this review: ${unknown.join(", ")}. ${list}`, { unknown });
      }
      for (const answer of input.checks) {
        const note = answer.note?.trim() ? answer.note.trim() : null;
        await tx.insert(reviewChecks).values({ id: newId(), companyId: p.companyId, workProductId: workProduct.id, revisionId: review.revision.id, ruleKey: answer.ruleKey, agentId: p.agentId, passed: answer.passed, note });
      }
      const after = (await reviewOfTask(tx, p.companyId, task, p.agentId))!;
      return {
        workProductId: workProduct.id,
        revisionId: review.revision.id,
        checks: after.checks.map((check) => {
          const answer = after.answers.get(check.ruleKey);
          return { ruleKey: check.ruleKey, question: check.question, passed: answer ? answer.passed : null, note: answer?.note ?? null };
        }),
      };
    });
  }

  return { record };
}

export type ReviewService = ReturnType<typeof createReviewService>;

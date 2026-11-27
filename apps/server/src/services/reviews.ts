import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { agentSkills, documentRevisions, lessonChecks, lessonInputs, lessonSets, lessons, newId, reviewChecks, ruleHits, ruleTasks, runEvents, runs, skills, tasks as taskRows, type Database, type Executor } from "@hindsight-os/db";
import { SYSTEM_ACTOR, WORK_PRODUCT_DELIVERABLE_KEY, type Actor, type Task, type TaskCreateArgs } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { DomainError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { findFunction } from "../repos/business-functions";
import { lockCompany } from "../repos/companies";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { leadOfFunction, skillOfTaskColumn, teamOfFunctionId } from "../repos/function-of-task";
import { findCurrentOfKey, keyOfRule, lastChangeOf, listActiveRules, stageKeyOf, type RuleRow } from "../repos/rules";
import { skillsOfEveryAgent, type SkillCatalog } from "../repos/skill-scope";
import { findTask, type TaskRow } from "../repos/tasks";
import { findWorkProduct, listWorkProductActivity, openTasksOf, type WorkProductRow } from "../repos/work-products";
import { waitsForStage } from "./work-products";
import type { BoundAgent } from "./agent-api";
import type { DecideService } from "./decide";
import { keyOf, type LessonTarget } from "./lessons";
import type { LessonInputSeam } from "./skill-loop";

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

/** 422: the work moves on after a failed check, and nobody wrote a new version. */
export class FixNotWrittenError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("fix_not_written", 422, message, details);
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
 * The current version of the work product failed a check in a send-back, and nobody wrote a new version since. Then
 * an agent's move forward, and a done in the work product's stage, throw 422. The maker writes the fix first.
 */
export async function assertFixWritten(exec: Executor, companyId: string, workProductId: string): Promise<void> {
  const revision = await currentRevisionOf(exec, companyId, workProductId);
  if (!revision) return;
  const failed = await exec
    .select({ id: reviewChecks.id })
    .from(reviewChecks)
    .where(and(eq(reviewChecks.companyId, companyId), eq(reviewChecks.workProductId, workProductId), eq(reviewChecks.revisionId, revision.id), eq(reviewChecks.passed, false)));
  if (failed.length === 0) return;
  const [sentBack] = await exec
    .select({ id: ruleHits.id })
    .from(ruleHits)
    .where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.kind, "check_failed"), inArray(ruleHits.sourceId, failed.map((row) => `review:${row.id}`))))
    .limit(1);
  if (!sentBack) return;
  throw new FixNotWrittenError("This version failed a check and was sent back. The work moves on only after a new version. The maker writes the fix with write_deliverable first.", { workProductId });
}

/**
 * The gate on an agent's done of a task of a work product, inside the done's transaction. It locks the work product
 * row first, so a new version cannot land between the read of the current version and the done. A version is
 * written under the same lock. Answers whether a review had checks that all passed.
 *
 * The gate applies only while the work product is in the stage of the task. While it is out of that stage, as after
 * a send-back to an earlier stage, the done passes nothing on. Back in the stage, the done needs answers for the
 * current version. A reviewer's done throws 422 when a check has no answer, or has a failed answer. Any agent's done
 * throws 422 when the current version failed a check in a send-back. A work product with no version has nothing to check.
 */
export async function assertDoneAllowed(exec: Executor, companyId: string, task: TaskRow, actor: RequestActor): Promise<boolean> {
  if (actor.kind !== "agent" || !task.workProductId) return false;
  const locked = await findWorkProduct(exec, companyId, task.workProductId, { lock: true });
  if (!locked || locked.stageId !== task.workProductStageId) return false;
  const review = isReviewer(task, actor) ? await reviewOfTask(exec, companyId, task, actor.id) : null;
  const checked = review && review.checks.length > 0 && review.revision ? { review, revision: review.revision } : null;
  if (checked) {
    /*
     * A send-back inside the stage leaves the work product in the stage, and opens a task for the stage owner. The
     * reviewer then marks its own task done, and the done passes nothing on: the owner's task holds the work. A new
     * version after the send-back needs answers again.
     */
    const since = checked.revision.createdAt.getTime();
    const sentBack = (await listWorkProductActivity(exec, locked.id)).some((row) => row.kind === "sent_back" && row.taskId === task.id && row.createdAt.getTime() >= since);
    if (sentBack) {
      // A person can move the work back into the stage with no new version. With no other open task, this done moves it on.
      // Part E: a task written for the next stage waits for that stage. It does not hold the move.
      if (!(await openTasksOf(exec, companyId, locked.id, task.id)).some((other) => !waitsForStage(other))) await assertFixWritten(exec, companyId, locked.id);
      return false;
    }
  }
  // The maker of a version that failed a check writes the fix before any other answer counts.
  await assertFixWritten(exec, companyId, locked.id);
  return checked ? checksPassedOf(checked.review, task) : false;
}

function checksPassedOf(review: ReviewOfTask, task: TaskRow): boolean {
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

/** The body of `record_review`. A call from before Task F2 has no `lessonChecks`. */
export interface RecordReviewInput {
  checks?: Array<{ ruleKey: string; passed: boolean; note?: string | null | undefined }> | undefined;
  lessonChecks?: Array<{ lessonId: string; passed: boolean; note?: string | null | undefined }> | undefined;
}

/**
 * What `record_review` answers: each check of the review, with the answer on the current version, or null. Then each
 * lesson of the skill that made the version, with the newest answer on the version, or null.
 */
export interface RecordedReview {
  workProductId: string;
  revisionId: string;
  checks: Array<{ ruleKey: string; question: string; passed: boolean | null; note: string | null }>;
  lessonChecks: Array<{ lessonId: string; text: string; passed: boolean | null; note: string | null }>;
}

/** Spec §9.2: a lesson missed this many times in a row is an input for the skill loop. */
export const MISSES_IN_A_ROW = 3;
/** The longest text of a version that D5 reads. */
const D5_WORK_MAX = 8_000;

export const D5_INSTRUCTIONS =
  "The state gives one lesson and one piece of work. Answer yes when the work follows the lesson. Answer no when the work goes against the lesson.";

/** One lesson a review answers: the lesson of the active set of the skill that made the version. */
export interface LessonToCheck {
  id: string;
  key: string;
  text: string;
  skillId: string;
}

/**
 * Plan Task F2: the lessons a review of this version answers. They are the active lessons of the skill of the task
 * whose run wrote the version. A version that no run wrote, or a task with no skill, has none.
 */
export async function lessonsToCheck(exec: Executor, companyId: string, revisionId: string): Promise<LessonToCheck[]> {
  const [made] = await exec
    .select({ skillId: skillOfTaskColumn })
    .from(documentRevisions)
    .innerJoin(runs, eq(runs.id, documentRevisions.runId))
    .innerJoin(taskRows, eq(taskRows.id, runs.taskId))
    .where(and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.id, revisionId)))
    .limit(1);
  const skillId = made?.skillId;
  if (!skillId) return [];
  const rows = await exec
    .select({ id: lessons.id, lessonKey: lessons.lessonKey, text: lessons.text })
    .from(lessons)
    .innerJoin(lessonSets, eq(lessonSets.id, lessons.setId))
    .where(and(eq(lessonSets.companyId, companyId), eq(lessonSets.skillId, skillId), eq(lessonSets.status, "active")))
    .orderBy(asc(lessons.position), asc(lessons.createdAt));
  return rows.map((row) => ({ id: row.id, key: keyOf(row), text: row.text, skillId }));
}

/**
 * Plan Task F2: the lessons a reviewer of this task answers on the current version. None for a task that is no
 * review, or for a work product with no version.
 */
export async function lessonsForReviewer(exec: Executor, companyId: string, task: Pick<TaskRow, "workProductId" | "createdByKind" | "createdById">, agentId: string): Promise<LessonToCheck[]> {
  if (!task.workProductId || !isReviewer(task, { kind: "agent", id: agentId })) return [];
  const revision = await currentRevisionOf(exec, companyId, task.workProductId);
  return revision ? lessonsToCheck(exec, companyId, revision.id) : [];
}

/** The newest answer to each lesson on one version, by any reviewer or by D5. */
async function lessonAnswersOf(exec: Executor, companyId: string, revisionId: string, lessonIds: readonly string[]): Promise<Map<string, { passed: boolean; note: string | null }>> {
  const out = new Map<string, { passed: boolean; note: string | null }>();
  if (lessonIds.length === 0) return out;
  const rows = await exec
    .select({ lessonId: lessonChecks.lessonId, passed: lessonChecks.passed, note: lessonChecks.note })
    .from(lessonChecks)
    .where(and(eq(lessonChecks.companyId, companyId), eq(lessonChecks.revisionId, revisionId), inArray(lessonChecks.lessonId, [...lessonIds])))
    .orderBy(desc(lessonChecks.createdAt), desc(lessonChecks.id));
  for (const row of rows) if (!out.has(row.lessonId)) out.set(row.lessonId, { passed: row.passed, note: row.note });
  return out;
}

export interface ReviewServiceDeps {
  db: Database;
  log: Logger;
  /** Plan Part F, Task F2: a check that fails twice opens a task for the team lead, and a later failure comments on it. */
  tasks: {
    createWithin(tx: Executor, companyId: string, input: TaskCreateArgs, actor: RequestActor | null, extra?: { createdBy?: Actor }): Promise<Task>;
    addCommentInTx(tx: Executor, companyId: string, taskId: string, input: { body: string }, actor: RequestActor | null): Promise<unknown>;
  };
  /** What the shipped catalog holds. It says which skills are built in. */
  skillCatalog: SkillCatalog;
  /** Plan Task F2: D5 answers a lesson that the reviewer left with no answer, when a backend can decide D5. */
  decide?: Pick<DecideService, "decide" | "canDecide"> | undefined;
  /** Plan Task F2: a lesson missed three times in a row is an input for the skill loop. `app.ts` fills the seam late. */
  lessonInputs?: LessonInputSeam | undefined;
}

/** The title of the task that asks the team lead to change the method. A task title is at most 200 characters. */
export function changeTheMethodTitle(question: string): string {
  const title = `Change the method: '${question}' failed twice`;
  return title.length <= 200 ? title : `${title.slice(0, 199)}…`;
}

const CLOSED = ["done", "cancelled"];

/** One failure of a check: when it happened, the function it happened in, and one line that says what happened. */
interface Failure {
  at: Date;
  businessFunctionId: string | null;
  line: string;
}

export function createReviewService(deps: ReviewServiceDeps) {
  const { db, log } = deps;

  /**
   * The skills in the prompt of one run, from its "prompt built" event. Null when the run recorded none, as a run
   * from before the event named the skills does.
   */
  async function skillsOfRun(exec: Executor, companyId: string, runId: string): Promise<string[] | null> {
    const events = await exec
      .select({ data: runEvents.data })
      .from(runEvents)
      .where(and(eq(runEvents.companyId, companyId), eq(runEvents.runId, runId), eq(runEvents.kind, "system"), sql`${runEvents.data}->>'message' = 'prompt built'`))
      .orderBy(asc(runEvents.seq));
    const slugs = new Set<string>();
    let recorded = false;
    for (const { data } of events) {
      if (!Array.isArray(data.skillSlugs)) continue;
      recorded = true;
      for (const slug of data.skillSlugs) if (typeof slug === "string") slugs.add(slug);
    }
    return recorded ? [...slugs] : null;
  }

  /**
   * The version an answer was about: the work product, the version number and the maker. Then the skills in the
   * prompt of the run that wrote the version, when the run recorded them, and the skills the maker reads now.
   */
  async function versionOf(exec: Executor, companyId: string, answer: { workProductId: string; revisionId: string }): Promise<string> {
    const [workProduct, revision] = await Promise.all([findWorkProduct(exec, companyId, answer.workProductId), findRevisionById(exec, companyId, answer.revisionId)]);
    const what = `${workProduct?.title ?? "A work product"}${revision ? `, version ${revision.revisionNumber}` : ""}`;
    const maker = revision?.authorKind === "agent" && revision.authorId ? await findAgent(exec, companyId, revision.authorId) : null;
    if (!maker) return `${what}.`;
    const read = revision?.runId ? await skillsOfRun(exec, companyId, revision.runId) : null;
    const ofRun = read === null ? "The run that made it recorded no skills." : read.length === 0 ? "The prompt of the run that made it had no skills." : `The skills in the prompt of the run that made it: ${read.join(", ")}.`;
    const given = await exec
      .select({ slug: skills.slug })
      .from(agentSkills)
      .innerJoin(skills, eq(skills.id, agentSkills.skillId))
      .where(and(eq(agentSkills.agentId, maker.id), eq(skills.companyId, companyId), eq(skills.enabled, true)));
    const every = await skillsOfEveryAgent(exec, companyId, maker.teamId ?? null, deps.skillCatalog, log);
    const readsNow = [...new Set([...given, ...every].map((row) => row.slug))].sort();
    const now = readsNow.length === 0 ? `${maker.name} reads no skill now.` : `The skills ${maker.name} reads now: ${readsNow.join(", ")}.`;
    return `${what}. ${maker.name} made it. ${ofRun} ${now}`;
  }

  const nameOf = async (exec: Executor, companyId: string, agentId: string) => (await findAgent(exec, companyId, agentId))?.name ?? "An agent";

  /**
   * The failures of the check of one rule since `since`, oldest first. A failed answer of a send-back is a failure. A
   * repeat of the person is a failure when a review passed the check after `start`, before the repeat.
   */
  async function failuresSince(exec: Executor, companyId: string, rule: RuleRow, key: string, since: Date, start: Date): Promise<Failure[]> {
    const hits = await exec
      .select()
      .from(ruleHits)
      .where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.ruleKey, key), inArray(ruleHits.kind, ["check_failed", "repeat"]), gte(ruleHits.createdAt, since)))
      .orderBy(asc(ruleHits.createdAt), asc(ruleHits.id));
    if (hits.length === 0) return [];
    const passed = await exec
      .select()
      .from(reviewChecks)
      .where(and(eq(reviewChecks.companyId, companyId), eq(reviewChecks.ruleKey, key), eq(reviewChecks.passed, true), gte(reviewChecks.createdAt, start)))
      .orderBy(asc(reviewChecks.createdAt), asc(reviewChecks.id));
    const failures: Failure[] = [];
    for (const hit of hits) {
      if (hit.kind === "check_failed") {
        const [answer] = await exec.select().from(reviewChecks).where(and(eq(reviewChecks.companyId, companyId), eq(reviewChecks.id, hit.sourceId.slice("review:".length)))).limit(1);
        if (!answer) continue;
        const note = answer.note ? ` The note: ${answer.note}` : " It gave no note.";
        failures.push({ at: hit.createdAt, businessFunctionId: hit.businessFunctionId, line: `${await nameOf(exec, companyId, answer.agentId)} failed the check.${note} The work: ${await versionOf(exec, companyId, answer)}` });
        continue;
      }
      const before = passed.filter((answer) => answer.createdAt.getTime() <= hit.createdAt.getTime()).at(-1);
      if (!before) continue;
      const quote = rule.quotes.find((said) => said.sourceId === hit.sourceId)?.quote;
      const words = quote ? ` The person wrote: "${quote}"` : "";
      failures.push({ at: hit.createdAt, businessFunctionId: hit.businessFunctionId, line: `${await nameOf(exec, companyId, before.agentId)} passed the check, and then the person said the rule again.${words} The work: ${await versionOf(exec, companyId, before)}` });
    }
    return failures;
  }

  /**
   * Plan Part F, Task F2: after a failure of the check of one rule. Two failures after the rule last changed open one
   * task for the team lead. A failure while that task is open adds a comment to it. After the lead closes the task,
   * only the failures after the close count.
   */
  async function checkFailures(companyId: string, key: string): Promise<void> {
    await db.transaction(async (tx) => {
      if (!(await lockCompany(tx, companyId))) return;
      const found = await findCurrentOfKey(tx, companyId, key);
      const rule = found?.row;
      if (!rule || rule.source !== "person" || rule.status !== "active" || !rule.checkQuestion) return;
      const start = await lastChangeOf(tx, companyId, rule);
      const recent = await failuresSince(tx, companyId, rule, key, start, start);
      // An organization rule has no function. Its task goes to the team of the newest failure.
      const functionId = rule.businessFunctionId ?? recent.at(-1)?.businessFunctionId ?? null;
      const fn = functionId ? await findFunction(tx, companyId, functionId) : null;
      if (!functionId || !fn) return;
      const [link] = await tx
        .select({ taskId: ruleTasks.taskId })
        .from(ruleTasks)
        .where(and(eq(ruleTasks.companyId, companyId), eq(ruleTasks.ruleKey, key), eq(ruleTasks.teamId, fn.teamId), eq(ruleTasks.kind, "method")))
        .limit(1);
      const linked = link ? await findTask(tx, companyId, link.taskId) : null;
      // A task from before the rule last changed is about the old rule.
      const earlier = linked && linked.createdAt.getTime() >= start.getTime() ? linked : null;
      if (earlier && !CLOSED.includes(earlier.status)) {
        const newest = recent.filter((failure) => failure.at.getTime() >= earlier.createdAt.getTime()).at(-1);
        if (newest) await deps.tasks.addCommentInTx(tx, companyId, earlier.id, { body: `The check failed again. ${newest.line}` }, null);
        return;
      }
      const closedAt = earlier ? (earlier.completedAt ?? earlier.updatedAt) : null;
      const since = closedAt ?? start;
      const failures = recent.filter((failure) => failure.at.getTime() >= since.getTime());
      if (failures.length < 2) return;
      const lead = await leadOfFunction(tx, companyId, functionId);
      if (!lead) {
        log.warn("a check failed twice, and the team has no lead to change the method", { companyId, ruleKey: key });
        return;
      }
      const description = [
        "The check of a rule of the person failed twice after the rule last changed. The method of the team let the fault through.",
        `The rule: ${rule.text}\nThe check: ${rule.checkQuestion}`,
        ["The failures:", ...failures.map((failure, index) => `${index + 1}. ${failure.line}`)].join("\n"),
        "Find the skill step or the routine that let the fault through. Change it with write_skill or update_routine. Say in your resolution which line you changed.",
      ].join("\n\n");
      const task = await deps.tasks.createWithin(
        tx,
        companyId,
        { title: changeTheMethodTitle(rule.checkQuestion), description, status: "todo", priority: 0, assignee: { kind: "agent", id: lead }, parentTaskId: null, projectId: null, dueDate: null, businessFunctionId: functionId },
        null,
        { createdBy: SYSTEM_ACTOR },
      );
      await tx
        .insert(ruleTasks)
        .values({ id: newId(), companyId, ruleKey: key, teamId: fn.teamId, kind: "method", taskId: task.id })
        .onConflictDoUpdate({ target: [ruleTasks.ruleKey, ruleTasks.teamId, ruleTasks.kind], set: { taskId: task.id } });
    });
  }

  /** The checks of failures that run in the background now. */
  const background = new Set<Promise<unknown>>();

  /** After the commit of a failure of each rule in `keys`. It runs in the background, and it never throws. */
  function afterFailures(companyId: string, keys: readonly string[]): void {
    for (const key of new Set(keys)) {
      const running = checkFailures(companyId, key).catch((err: unknown) => log.warn("the failures of a check were not counted", { companyId, ruleKey: key, error: err instanceof Error ? err.message : String(err) }));
      background.add(running);
      void running.finally(() => background.delete(running));
    }
  }

  /** Waits for each check of failures that runs in the background, so a test reads what it wrote. */
  async function idle(): Promise<void> {
    while (background.size > 0) await Promise.allSettled([...background]);
  }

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
    const checks = input.checks ?? [];
    const answersOfLessons = input.lessonChecks ?? [];
    const missed: LessonTarget[] = [];
    const recorded = await db.transaction(async (tx) => {
      const review = await reviewOfTask(tx, p.companyId, task, p.agentId);
      if (!review?.revision) throw new ChecksUnansweredError("This work product has no version to review. The owner of its stage writes one with write_deliverable.", { workProductId });
      const known = new Set(review.checks.map((check) => check.ruleKey));
      const unknown = checks.filter((answer) => !known.has(answer.ruleKey)).map((answer) => answer.ruleKey);
      if (unknown.length > 0) {
        const list = review.checks.length === 0 ? "This review has no checks." : `The checks of this review are: ${review.checks.map((check) => `${check.ruleKey} "${check.question}"`).join("; ")}.`;
        throw new ChecksUnansweredError(`These keys name no check of this review: ${unknown.join(", ")}. ${list}`, { unknown });
      }
      const toCheck = await lessonsToCheck(tx, p.companyId, review.revision.id);
      const lessonIds = new Set(toCheck.map((lesson) => lesson.id));
      const unknownLessons = answersOfLessons.filter((answer) => !lessonIds.has(answer.lessonId)).map((answer) => answer.lessonId);
      if (unknownLessons.length > 0) {
        const list = toCheck.length === 0 ? "This review has no lessons." : `The lessons of this review are: ${toCheck.map((lesson) => `${lesson.id} "${lesson.text}"`).join("; ")}.`;
        throw new ChecksUnansweredError(`These ids name no lesson of this review: ${unknownLessons.join(", ")}. ${list}`, { unknownLessons });
      }
      for (const answer of checks) {
        const note = answer.note?.trim() ? answer.note.trim() : null;
        await tx.insert(reviewChecks).values({ id: newId(), companyId: p.companyId, workProductId: workProduct.id, revisionId: review.revision.id, ruleKey: answer.ruleKey, agentId: p.agentId, passed: answer.passed, note });
      }
      for (const answer of answersOfLessons) {
        const lesson = toCheck.find((row) => row.id === answer.lessonId)!;
        const target = await answerLesson(tx, p.companyId, { workProductId: workProduct.id, businessFunctionId: workProduct.businessFunctionId, revisionId: review.revision.id }, lesson, { passed: answer.passed, note: answer.note?.trim() ? answer.note.trim() : null, agentId: p.agentId });
        if (target) missed.push(target);
      }
      const after = (await reviewOfTask(tx, p.companyId, task, p.agentId))!;
      const lessonAnswers = await lessonAnswersOf(tx, p.companyId, review.revision.id, toCheck.map((lesson) => lesson.id));
      return {
        workProductId: workProduct.id,
        revisionId: review.revision.id,
        checks: after.checks.map((check) => {
          const answer = after.answers.get(check.ruleKey);
          return { ruleKey: check.ruleKey, question: check.question, passed: answer ? answer.passed : null, note: answer?.note ?? null };
        }),
        lessonChecks: toCheck.map((lesson) => {
          const answer = lessonAnswers.get(lesson.id);
          return { lessonId: lesson.id, text: lesson.text, passed: answer ? answer.passed : null, note: answer?.note ?? null };
        }),
      };
    });
    // After the commit: the skill loop counts each new input. A refresh starts only when the organization turns it on.
    for (const target of missed) deps.lessonInputs?.added(p.companyId, target);
    // D5 answers each lesson that has no answer on this version. It runs in the background, and it never throws.
    const open = recorded.lessonChecks.filter((lesson) => lesson.passed === null);
    if (open.length > 0 && deps.decide?.canDecide("d5")) {
      const running = answerByModel(p.companyId, { workProductId: workProduct.id, businessFunctionId: workProduct.businessFunctionId, revisionId: recorded.revisionId }).catch((err: unknown) =>
        log.warn("D5 did not answer the lessons of a review", { companyId: p.companyId, workProductId: workProduct.id, error: err instanceof Error ? err.message : String(err) }),
      );
      background.add(running);
      void running.finally(() => background.delete(running));
    }
    return recorded;
  }

  /**
   * Plan Task F2: one answer to one lesson, on the caller's transaction. The counts follow the newest answer of each
   * version: a second answer on the same version replaces the first in the counts. A miss adds one to `times_missed`
   * and to `missed_in_a_row`. A pass sets `missed_in_a_row` to 0. The third miss in a row writes one input with kind
   * `finding` for the skill. Answers the target of that input, or null.
   */
  async function answerLesson(
    tx: Executor,
    companyId: string,
    work: { workProductId: string; businessFunctionId: string | null; revisionId: string },
    lesson: LessonToCheck,
    answer: { passed: boolean; note: string | null; agentId: string | null },
  ): Promise<LessonTarget | null> {
    const [locked] = await tx.select().from(lessons).where(and(eq(lessons.companyId, companyId), eq(lessons.id, lesson.id))).for("update");
    if (!locked) return null;
    const before = (await lessonAnswersOf(tx, companyId, work.revisionId, [lesson.id])).get(lesson.id);
    const checkId = newId();
    await tx.insert(lessonChecks).values({ id: checkId, companyId, lessonId: lesson.id, workProductId: work.workProductId, revisionId: work.revisionId, agentId: answer.agentId, passed: answer.passed, note: answer.note });
    if (before && before.passed === answer.passed) return null;
    const timesMissed = answer.passed ? (before ? Math.max(locked.timesMissed - 1, 0) : locked.timesMissed) : locked.timesMissed + 1;
    const missedInARow = answer.passed ? 0 : locked.missedInARow + 1;
    await tx.update(lessons).set({ timesMissed, missedInARow }).where(eq(lessons.id, lesson.id));
    if (answer.passed || missedInARow !== MISSES_IN_A_ROW) return null;
    const teamId = await teamOfFunctionId(tx, companyId, work.businessFunctionId);
    if (!teamId) return null;
    const notes = (
      await tx
        .select({ note: lessonChecks.note })
        .from(lessonChecks)
        .where(and(eq(lessonChecks.companyId, companyId), eq(lessonChecks.lessonId, lesson.id), eq(lessonChecks.passed, false)))
        .orderBy(desc(lessonChecks.createdAt), desc(lessonChecks.id))
        .limit(MISSES_IN_A_ROW)
    )
      .map((row) => row.note)
      .filter((note): note is string => Boolean(note));
    const text = [`The work missed this lesson ${MISSES_IN_A_ROW} times in a row: ${lesson.text}`, ...(notes.length > 0 ? [`The notes of the reviews: ${notes.join(" ")}`] : [])].join("\n");
    await tx.insert(lessonInputs).values({ id: newId(), companyId, teamId, skillId: lesson.skillId, agentId: null, kind: "finding", authority: "agent", sourceRef: `lesson-missed:${lesson.key}:${checkId}`, text });
    return { skillId: lesson.skillId };
  }

  /** D5 on each lesson of the version with no answer. A decided answer is written with no agent. */
  async function answerByModel(companyId: string, work: { workProductId: string; businessFunctionId: string | null; revisionId: string }): Promise<void> {
    const decide = deps.decide;
    if (!decide) return;
    const toCheck = await lessonsToCheck(db, companyId, work.revisionId);
    const answered = await lessonAnswersOf(db, companyId, work.revisionId, toCheck.map((lesson) => lesson.id));
    const revision = await findRevisionById(db, companyId, work.revisionId);
    const body = (revision?.body ?? "").slice(0, D5_WORK_MAX);
    const missed: LessonTarget[] = [];
    for (const lesson of toCheck.filter((row) => !answered.has(row.id))) {
      const result = await decide.decide({ companyId, decision: "d5", state: `The lesson: ${lesson.text}\n\nThe work:\n${body}`, instructions: D5_INSTRUCTIONS, options: ["yes", "no"], subjectRef: `lesson:${lesson.id}` });
      if (result.outcome !== "decided" || (result.answer !== "yes" && result.answer !== "no")) continue;
      const passed = result.answer === "yes";
      const target = await db.transaction(async (tx) => {
        // A reviewer can answer while the model thinks. Then the reviewer's answer stands.
        if ((await lessonAnswersOf(tx, companyId, work.revisionId, [lesson.id])).has(lesson.id)) return null;
        return answerLesson(tx, companyId, work, lesson, { passed, note: "The decision model answered this lesson.", agentId: null });
      });
      if (target) missed.push(target);
    }
    for (const target of missed) deps.lessonInputs?.added(companyId, target);
  }

  return { record, afterFailures, checkFailures, idle };
}

export type ReviewService = ReturnType<typeof createReviewService>;

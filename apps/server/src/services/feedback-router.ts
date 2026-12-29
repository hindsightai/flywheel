import { shareableNote } from "./feedback-decision-scope";
import { bindFeedback } from "./feedback-bindings";
import { and, eq, sql } from "drizzle-orm";
import { deliverableTypes, pipelineStages, skills, skillVersions, tasks, teams, workProducts, type Database, type Executor } from "@hindsightai/db";
import type { Logger } from "../log";
import { findAgent } from "../repos/agents";
import { leadOfFunction } from "../repos/function-of-task";
import { findTask, type TaskRow } from "../repos/tasks";
import type { DecideResult, DecideService } from "./decide";
import { D1_INSTRUCTIONS, D1_OPTIONS, type NoteSort } from "./decide-instructions";
import { openTaskForLead } from "./lead-tasks";
import type { NoteSource, ReadNote } from "./person-notes";
import type { TaskService } from "./tasks";
import type { Fact } from "./triggered-tasks";

/**
 * Each note of the person stays on its task or goes to the team lead. The decision D1 sorts the note.
 *
 * The router reads the outcome of D1. The outcome is `decided` when the confidence of the answer is at or above the
 * threshold of D1 in the thresholds file. Each other outcome gives no sure answer. The router knows 2 kinds of note.
 *
 * - A note about work that exists: a comment, a verdict or an answer to a question of the server. It stays on its
 *   task only when D1 decides `this-work`. Each other result opens one task for the lead of the note's function.
 *   A change that the person asks on a request of that lead is not sorted, and neither is a comment on a task of
 *   that lead. The lead is woken with the note, and opens no second task for it.
 *   An answer to a question that an agent asked is no note. It goes to the agent that has the task.
 * - The brief of a task that the person opens. The task is the work, so the brief opens a task for the lead only
 *   when D1 decides `general`. Each other result does nothing more.
 * - A note that sends back the work of a stage. It goes to the lead whatever D1 answers, also when the work is the
 *   lead's own: the lead changes the skill of that stage first. The task gives the stage and its skill. The decision
 *   opens the task on its own transaction, and the fix waits for it (`holdFixWithin`).
 *
 * When a note stays, the row in the table `decisions` is the record. The lead decides what to change. The server
 * writes no rule from a note.
 */

// The calibration reads the same text, so it lives in its own file.
export { D1_INSTRUCTIONS } from "./decide-instructions";

/** Every place where the person writes a note hands the note to this seam after the commit. `app.ts` fills it in. */
export interface NoteRouter {
  route(source: NoteSource): Promise<void>;
  /**
   * On the transaction of a decision that sent work back: when the work is of a stage, open the lead's task about the
   * note and make it block the task that makes the fix. The fix starts when the lead closes that task.
   */
  holdFixWithin?(tx: Executor, source: NoteSource, fixTaskId: string): Promise<void>;
}

export interface FeedbackRouterDeps {
  db: Database;
  log: Logger;
  decide: Pick<DecideService, "decide">;
  notes: { readNote(source: NoteSource): Promise<ReadNote | null>; readNoteWithin(tx: Executor, source: NoteSource): Promise<ReadNote | null> };
  tasks: Pick<TaskService, "openTriggered" | "addBlockerWithin">;
}

/** The answer of D1 as the lead reads it. */
const ANSWER_IN_WORDS: Record<NoteSort, string> = {
  "this-work": "The note is only about this piece of work.",
  general: "The note says how the team works in general.",
};

/** True for the brief of a task that the person opens. Each other source is a note about work that exists. */
const isBrief = (source: NoteSource) => source.sourceId.startsWith("brief:");

/** True for a comment that the person writes on a task. */
const isComment = (source: NoteSource) => source.sourceId.startsWith("comment:");

const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function createFeedbackRouter(deps: FeedbackRouterDeps) {
  const { db, log } = deps;

  /** What D1 reads: the team, the kind of work, the task and the note. */
  async function stateOf(note: ReadNote, task: TaskRow | null): Promise<string> {
    const [team] = await db.select({ name: teams.name }).from(teams).where(and(eq(teams.companyId, note.companyId), eq(teams.id, note.teamId))).limit(1);
    const [type] = task?.workProductId
      ? await db.select({ name: deliverableTypes.label }).from(workProducts).innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId)).where(and(eq(workProducts.companyId, note.companyId), eq(workProducts.id, task.workProductId))).limit(1)
      : [];
    return [`Team: ${team?.name ?? ""}`, `Work: ${type?.name ?? "a task"}`, ...(task ? [`Task: ${task.title}`] : []), ...(note.inboxSubject ? [`Inbox subject: ${note.inboxSubject}`] : []), "The note:", note.text].join("\n");
  }

  /** The answer of D1 to the note. Null when the context of the note cannot be read, or the call fails. */
  async function sort(note: ReadNote, task: TaskRow | null): Promise<DecideResult | null> {
    try {
      return await deps.decide.decide({ companyId: note.companyId, decision: "d1", state: await stateOf(note, task), instructions: D1_INSTRUCTIONS, options: [...D1_OPTIONS], subjectRef: note.sourceId });
    } catch (err) {
      log.warn("a note of the person was not sorted", { companyId: note.companyId, sourceId: note.sourceId, error: errorOf(err) });
      return null;
    }
  }

  /** The stage that made the work, and the skill of that stage with its version. Empty for a stage that is gone. */
  async function stageFacts(exec: Executor, companyId: string, stageId: string): Promise<Fact[]> {
    const [stage] = await exec.select({ name: pipelineStages.name, skillId: pipelineStages.skillId }).from(pipelineStages).where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.id, stageId))).limit(1);
    if (!stage) return [];
    const [skill] = stage.skillId
      ? await exec.select({ slug: skills.slug, versionNumber: skillVersions.versionNumber }).from(skills).leftJoin(skillVersions, eq(skillVersions.id, skills.currentVersionId)).where(and(eq(skills.companyId, companyId), eq(skills.id, stage.skillId))).limit(1)
      : [];
    return [
      ["Stage of this work", stage.name],
      ["Skill of that stage", skill ? `${skill.slug}, version ${skill.versionNumber ?? 1}` : "The stage has no skill."],
    ];
  }

  /**
   * The stage that made the work of a task that came back. A send-back moves the work product back to that stage, so
   * it is the stage that the work product is in. A work product with no stage gives the stage of the task.
   */
  async function stageOfWork(task: TaskRow): Promise<string | null> {
    const [row] = task.workProductId ? await db.select({ stageId: workProducts.stageId }).from(workProducts).where(and(eq(workProducts.companyId, task.companyId), eq(workProducts.id, task.workProductId))).limit(1) : [];
    return row?.stageId ?? task.workProductStageId;
  }

  /** The facts of every lead task about a note: who wrote it, where, the words, and the version it is about. */
  function noteFacts(note: ReadNote, task: TaskRow | null): Fact[] {
    const about: Fact[] = note.version
      ? [["Version of the work product", `${note.version.workProductTitle}, version ${note.version.revisionNumber}`], ...(note.version.marked ? [["Passage that the boss marked", note.version.marked] as const] : [])]
      : [];
    return [["From", note.speaker], ["Written on", task ? `${task.identifier} (${task.title})` : `Inbox: ${note.inboxSubject}`], ["Note of the boss", note.text], ...about];
  }

  /**
   * Opens the lead's task about a note on the caller's transaction. Answers the task, or null when the note already
   * has one, or the function has no lead.
   */
  async function openLeadTaskWithin(tx: Executor, note: ReadNote, facts: readonly Fact[]): Promise<{ id: string } | null> {
    // The lock of the note makes two routes of one note take turns, so the second finds the task of the first.
    // It locks no row, so it never waits on a transaction that holds the note's task.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`note:${note.companyId}:${note.sourceId}`}, 0))`);
    const [open] = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, note.companyId), eq(tasks.noteSourceId, note.sourceId))).limit(1);
    if (open) {
      await bindFeedback(tx, note, open.id);
      return null;
    }
    const opened = await openTaskForLead(tx, deps, {
      companyId: note.companyId,
      businessFunctionId: note.businessFunctionId,
      title: `Decide what this note changes: ${note.text}`,
      wake: "setup_change",
      facts,
      noteSourceId: note.sourceId,
    });
    if (opened) await bindFeedback(tx, note, opened.id);
    if (!opened) log.warn("a note of the person has no team lead to go to", { companyId: note.companyId, sourceId: note.sourceId, businessFunctionId: note.businessFunctionId });
    return opened;
  }

  /**
   * A task for the lead of the note's function, with the words of the person and the answer of D1. A send-back note
   * also gives the version of the work product, and the passage that the person marked on it. A send-back of the work
   * of a stage gives the stage and its skill. One note opens at most 1 task: a second route of the note finds the task
   * of the first and opens nothing.
   */
  async function openLeadTask(note: ReadNote, task: TaskRow | null, d1: DecideResult | null, stageId: string | null): Promise<void> {
    const answer =
      d1?.answer != null && d1.confidence != null
        ? ([
            ["Answer of the sorting model", ANSWER_IN_WORDS[d1.answer as NoteSort]],
            ["Confidence of the answer", d1.confidence.toFixed(2)],
          ] as const)
        : ([["Answer of the sorting model", "The model gave no answer."]] as const);
    await db.transaction(async (tx) => {
      const stage = stageId ? await stageFacts(tx, note.companyId, stageId) : [];
      const scope: Fact[] = note.inboxThreadId || task?.conversationAgentId ? [["Assignment", "The conversation owner handles the immediate request. Record any lasting instructions for future work here."]] : [];
      await openLeadTaskWithin(tx, note, [...noteFacts(note, task), ...scope, ...stage, ...answer]);
    });
  }

  /**
   * The decision that sent back the work of a stage runs this on its transaction, after it queued the fix. The lead's
   * task opens and blocks the task that makes the fix, so admission refuses the fix until the lead closes the task.
   * The run of the fix then reads the stage skill as the lead left it. Nothing happens for work of no stage, or for a
   * function with no lead: then the fix starts at once.
   */
  async function holdFixWithin(tx: Executor, source: NoteSource, fixTaskId: string): Promise<void> {
    const note = await deps.notes.readNoteWithin(tx, source);
    if (!note?.sentBack || !note.taskId) return;
    const task = await findTask(tx, note.companyId, note.taskId);
    const fix = await findTask(tx, note.companyId, fixTaskId);
    const stageId = fix?.workProductStageId ?? task?.workProductStageId ?? null;
    if (!task || !fix || !stageId) return;
    const facts: Fact[] = [...noteFacts(note, task), ...(await stageFacts(tx, note.companyId, stageId)), ["Fix that waits for this task", `${fix.identifier} (${fix.title})`]];
    const opened = await openLeadTaskWithin(tx, note, facts);
    // A lead that cannot run would hold the fix for good. Its task still opens, and the fix starts at once.
    if (opened && (await leadCanRun(tx, note.companyId, note.businessFunctionId))) await deps.tasks.addBlockerWithin(tx, note.companyId, opened.id, fix.id, null);
  }

  /** True when the lead of the function can run: it is hired, not paused and not retired. */
  async function leadCanRun(tx: Executor, companyId: string, businessFunctionId: string): Promise<boolean> {
    const leadId = await leadOfFunction(tx, companyId, businessFunctionId);
    const lead = leadId ? await findAgent(tx, companyId, leadId) : null;
    return lead !== null && lead.status !== "paused" && lead.status !== "retired" && lead.status !== "pending_approval" && lead.pausedAt === null;
  }

  /** The routes that run now. A trigger does not wait for its route, so a caller that must, such as a test, waits on `idle`. */
  const running = new Set<Promise<void>>();

  function route(source: NoteSource): Promise<void> {
    const work = routeOnce(source).finally(() => running.delete(work));
    running.add(work);
    return work;
  }

  async function routeOnce(source: NoteSource): Promise<void> {
    try {
      const note = await deps.notes.readNote(source);
      // A source with no words of the person, such as an answer that only picks an option, is no note.
      if (!note) return;
      const task = note.taskId ? await findTask(db, note.companyId, note.taskId) : null;
      if (!task && !note.inboxSubject) throw new Error("The task of the note is gone.");
      const leadId = await leadOfFunction(db, note.companyId, note.businessFunctionId);
      // The work of a stage came back. The note says how the stage does its work, so the lead gets it whatever D1 answers.
      const stageId = note.sentBack && task && task.workProductId !== null ? await stageOfWork(task) : null;
      const stageWork = stageId !== null;
      // The lead already has this note: the server woke the lead with it, to change the request the lead made.
      if (note.sentBackTo && note.sentBackTo === leadId && !stageWork && task) {
        await bindFeedback(db, note, task.id);
        return;
      }
      // The lead already has this note too: a comment on a task of the lead wakes the lead on that task with the comment.
      if (isComment(note) && leadId && task?.assigneeKind === "agent" && task.assigneeId === leadId) {
        await bindFeedback(db, note, task.id);
        return;
      }
      // A lead already receiving this conversation on its assigned task can record lasting instructions there.
      if (note.inboxThreadId && leadId && note.inboxOwnerAgentId === leadId &&
        task?.assigneeKind === "agent" && task.assigneeId === leadId) {
        await bindFeedback(db, note, task.id);
        return;
      }
      // Only the conversation owner can handle feedback outside the team's shared scope.
      if ((note.inboxThreadId || task?.conversationAgentId) && !await shareableNote(db, note)) return;
      const d1 = await sort(note, task);
      const decided = d1?.outcome === "decided" ? (d1.answer as NoteSort) : null;
      // A question on a review gets the same treatment as a comment on the task.
      const needsGeneralDecision = !!task?.conversationAgentId || isBrief(note) || (note.inboxThreadId && source.inboxIntent !== "question" && source.inboxIntent !== "feedback");
      const toLead = stageWork || (needsGeneralDecision ? decided === "general" : decided !== "this-work");
      if (toLead) await openLeadTask(note, task, d1, stageId);
    } catch (err) {
      log.warn("a note of the person was not routed", { companyId: source.companyId, sourceId: source.sourceId, error: errorOf(err) });
    }
  }

  return {
    route,
    holdFixWithin,
    /** Resolves when no route runs. A route that starts while it waits is waited on too. */
    async idle(): Promise<void> {
      while (running.size > 0) await Promise.allSettled([...running]);
    },
  };
}

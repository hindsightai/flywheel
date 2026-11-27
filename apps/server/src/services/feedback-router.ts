import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { agentSkills, deliverableTypes, lessonInputs, lessons, newId, skills, tasks, teams, workProductActivity, workProducts, type Database, type Executor } from "@hindsight-os/db";
import { InteractionCreate, SYSTEM_ACTOR, type LessonAuthority } from "@hindsight-os/shared";
import type { Logger } from "../log";
import { findInteraction } from "../repos/interactions";
import { skillTeamOfAgent, skillsOfEveryAgent, type SkillCatalog } from "../repos/skill-scope";
import { leadOfFunction, skillOfTask } from "../repos/function-of-task";
import { findTask, lockTask, type TaskRow } from "../repos/tasks";
import type { DecideService } from "./decide";
import type { InteractionService } from "./interactions";
import type { LessonTarget } from "./lessons";
import { D1_INSTRUCTIONS, D1_OPTIONS, D2_INSTRUCTIONS, type NotePath } from "./decide-instructions";
import { lessonInputTags } from "./lesson-tags";
import type { MemoryService } from "./memory";
import type { NoteSource, ReadNote } from "./person-rules";
import { speakerOf } from "./speaker";
import type { LessonInputSeam } from "./skill-loop";
import type { TaskService } from "./tasks";
import type { WakeService } from "./wakes";

/**
 * Spec §6.1 and plan Task C1: each note of the person goes to one path. The decision model (D1) says which path.
 *
 * - `rule` makes a rule, as `personRules.fromNote` did for every note before.
 * - `setup` opens a task for the team lead, who changes the team's setup.
 * - `lesson` writes a lesson input for one skill, or for the agent when D2 is unsure, and retains it.
 * - `one-off` writes nothing more. The note stays on its task.
 *
 * When D1 is unsure, the server asks the person on the note's task. The server asks, so no agent can forget to ask.
 * When no backend can decide D1, every note goes to `fromNote`. A backend is the decision model or the harness.
 * When the model cannot be reached, the note goes to `fromNote`, as before.
 */

// The calibration reads the same text, so it lives in its own file.
export { D1_INSTRUCTIONS, D1_OPTIONS, D2_INSTRUCTIONS, type NotePath } from "./decide-instructions";

export const D4_INSTRUCTIONS =
  "The state gives the lessons that the team has for this work, and a new note. Choose the lesson that the note says again, in the same or in other words. Choose none when the note says a thing that no lesson says.";

/** The question card's two answers. */
export const EVERY = "every";
export const ONLY_THIS = "only";
export const NOTE_QUESTION_ID = "applies_to";

export interface FeedbackRouterDeps {
  db: Database;
  log: Logger;
  decide: Pick<DecideService, "decide" | "canDecide">;
  personRules: { readNote(source: NoteSource): Promise<ReadNote | null>; fromNote(source: NoteSource): Promise<unknown> };
  interactions: Pick<InteractionService, "askAboutNoteWithin">;
  tasks: Pick<TaskService, "createWithin">;
  wakes: Pick<WakeService, "enqueue">;
  /** What the shipped catalog holds. It says which skills are built in. */
  skillCatalog: SkillCatalog;
  memory?: Pick<MemoryService, "retainTaskEvent"> | undefined;
  /** Plan Part D: a note input counts for the skill loop. `app.ts` fills the seam once the loop is built. */
  lessonInputs?: LessonInputSeam | undefined;
}

/** What D1 reads besides the note, and who did the work. */
interface NoteContext {
  note: ReadNote;
  task: TaskRow;
  teamName: string;
  /** The name of the work product's deliverable type. Null for a task with no work product. */
  typeName: string | null;
}

const errorOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const sameTarget = (a: LessonTarget, b: LessonTarget) => ("skillId" in a && "skillId" in b ? a.skillId === b.skillId : "agentId" in a && "agentId" in b ? a.agentId === b.agentId : false);

export function createFeedbackRouter(deps: FeedbackRouterDeps) {
  const { db, log } = deps;

  /** One target of a lesson input: the skill of the task, or the own lessons of its agent. */
  async function targetOf(task: Pick<TaskRow, "id" | "companyId" | "assigneeKind" | "assigneeId">): Promise<LessonTarget | null> {
    const skill = await skillOfTask(db, task.companyId, task.id);
    return skill ? { skillId: skill.id } : task.assigneeKind === "agent" && task.assigneeId ? { agentId: task.assigneeId } : null;
  }

  async function contextOf(note: ReadNote): Promise<NoteContext | null> {
    const task = await findTask(db, note.companyId, note.taskId);
    if (!task) return null;
    const [team] = await db.select({ name: teams.name }).from(teams).where(and(eq(teams.companyId, note.companyId), eq(teams.id, note.teamId))).limit(1);
    const [type] = task.workProductId
      ? await db.select({ name: deliverableTypes.label }).from(workProducts).innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId)).where(and(eq(workProducts.companyId, note.companyId), eq(workProducts.id, task.workProductId))).limit(1)
      : [];
    return { note, task, teamName: team?.name ?? "", typeName: type?.name ?? null };
  }

  const stateOf = (c: NoteContext) => [`Team: ${c.teamName}`, `Work: ${c.typeName ?? "a task"}`, `Task: ${c.task.title}`, "The note:", c.note.sent.note].join("\n");

  /** Spec §6.1, D1 unsure: one question on the note's task. A second ask for the same note opens nothing. */
  async function ask(c: NoteContext): Promise<void> {
    const { note } = c;
    const what = c.typeName ?? "task";
    const input = InteractionCreate.parse({
      kind: "questions",
      title: cut(`Should this apply to every ${what}, or only this one?`, 200),
      payload: {
        questions: [
          {
            id: NOTE_QUESTION_ID,
            prompt: cut(`You wrote: "${note.sent.note}"\n\nShould this apply to every ${what}, or only this one?`, 4000),
            selectionMode: "single",
            required: true,
            allowOther: false,
            options: [
              { id: EVERY, label: cut(`Every ${what}`, 200) },
              { id: ONLY_THIS, label: "Only this one" },
            ],
          },
        ],
      },
    });
    await db.transaction(async (tx) => {
      // The task row is locked first, so two cards on one task at once, such as the task's brief and a comment,
      // take turns. When the lock of the task was FOR UPDATE, each card held the key-share lock of its insert and
      // waited on the other for the task lock: Postgres ended one as a deadlock. See `lockTask`.
      if (!(await lockTask(tx, note.companyId, note.taskId))) return;
      const [open] = await tx.execute<{ id: string }>(sql`select id from hindsight_os.task_interactions where company_id = ${note.companyId} and task_id = ${note.taskId} and idempotency_key = ${`note:${note.sourceId}`} limit 1`);
      if (open) return;
      await deps.interactions.askAboutNoteWithin(tx, note.companyId, note.taskId, input, note.sourceId);
    });
  }

  /** Spec §6.1, `setup`: a task for the lead of the note's function, with the person's words. */
  async function openSetupChange(c: NoteContext): Promise<boolean> {
    const { note } = c;
    const lead = await leadOfFunction(db, note.companyId, note.businessFunctionId);
    if (!lead) return false;
    const description = [
      `${note.sent.speaker} wrote on ${c.task.identifier} (${c.task.title}):`,
      "",
      ...note.sent.note.split("\n").map((line) => `> ${line}`),
      "",
      "This note asks for a change to how the team works. Make the change in the team's setup: a routine, a connector or a deliverable type.",
      "When you close this task, give a resolution that says what you changed. When no setting fits, say so in the resolution. The person can then add the line on the team's settings, under Instructions.",
    ].join("\n");
    await db.transaction(async (tx) => {
      const made = await deps.tasks.createWithin(
        tx,
        note.companyId,
        { title: cut(`Change how the team works: ${note.sent.note.replace(/\s+/g, " ")}`, 200), description, status: "todo", priority: 0, assignee: { kind: "agent", id: lead }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: note.businessFunctionId },
        null,
        { silentAssign: true, createdBy: SYSTEM_ACTOR, openedWith: "setup_change", noteSourceId: note.sourceId },
      );
      await deps.wakes.enqueue(tx, { companyId: note.companyId, agentId: lead, taskId: made.id, reason: "setup_change", detail: made.id, requestedBy: SYSTEM_ACTOR, payload: { mutation: "setup_change" } });
    });
    return true;
  }

  /**
   * Plan Task C2: the targets of an override. The note's work product went back at its last review, so the note
   * answers that review. It reaches the skill of the task that the work went back to, and the reviewer's skill.
   * Null when the last move of the work product was no send-back of an agent.
   */
  async function overrideTargets(task: TaskRow): Promise<LessonTarget[] | null> {
    if (!task.workProductId) return null;
    const [last] = await db
      .select()
      .from(workProductActivity)
      .where(and(eq(workProductActivity.workProductId, task.workProductId), inArray(workProductActivity.kind, ["moved", "sent_back", "sent_out"])))
      .orderBy(desc(workProductActivity.createdAt), desc(workProductActivity.id))
      .limit(1);
    if (!last || last.kind !== "sent_back" || last.actorKind !== "agent" || !last.taskId || !last.toStageId) return null;
    const reviewer = await findTask(db, task.companyId, last.taskId);
    const [upstream] = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, task.companyId), eq(tasks.workProductId, task.workProductId), eq(tasks.workProductStageId, last.toStageId), ne(tasks.id, last.taskId)))
      .orderBy(desc(tasks.createdAt), desc(tasks.id))
      .limit(1);
    const found = [upstream ? await targetOf(upstream) : null, reviewer ? await targetOf(reviewer) : null].filter((t): t is LessonTarget => t !== null);
    const unique = found.filter((t, i) => found.findIndex((o) => sameTarget(o, t)) === i);
    return unique.length > 0 ? unique : null;
  }

  /** Spec §5, D2: the skill of the agent that the note is about. Null: the note goes to the agent's own lessons. */
  async function skillOf(c: NoteContext, agentId: string): Promise<string | null> {
    const rows = await db
      .select({ id: skills.id, slug: skills.slug, name: skills.name, description: skills.description })
      .from(agentSkills)
      .innerJoin(skills, eq(skills.id, agentSkills.skillId))
      .where(and(eq(agentSkills.agentId, agentId), eq(skills.companyId, c.note.companyId)))
      .orderBy(asc(skills.slug), asc(skills.id));
    // The agent also reads the skills that every agent reads. A note can be about one of them.
    const every = await skillsOfEveryAgent(db, c.note.companyId, await skillTeamOfAgent(db, c.note.companyId, agentId), deps.skillCatalog, log);
    for (const skill of every) if (!rows.some((row) => row.id === skill.id)) rows.push({ id: skill.id, slug: skill.slug, name: skill.name, description: skill.description });
    rows.sort((a, b) => a.slug.localeCompare(b.slug) || a.id.localeCompare(b.id));
    if (rows.length === 0) return null;
    const options = rows.map((_, i) => `S${i + 1}`);
    const state = [stateOf(c), "", "The skills:", ...rows.map((row, i) => `${options[i]}: ${row.name}. ${row.description}`)].join("\n");
    const d2 = await deps.decide.decide({ companyId: c.note.companyId, decision: "d2", state, instructions: D2_INSTRUCTIONS, options, subjectRef: c.note.sourceId });
    if (d2.outcome !== "decided" || d2.answer === null) return null;
    return rows[options.indexOf(d2.answer)]?.id ?? null;
  }

  /**
   * Spec §5, D4: the id of the active lesson that the note says again, or null. The caller adds one to its count. It
   * runs before the transaction, because a harness can take a minute to answer.
   */
  async function repeatOf(c: NoteContext, target: LessonTarget): Promise<string | null> {
    const where = "skillId" in target ? sql`ls.skill_id = ${target.skillId}` : sql`ls.agent_id = ${target.agentId}`;
    const active = await db
      .select({ id: lessons.id, text: lessons.text, lessonKey: lessons.lessonKey })
      .from(lessons)
      .where(and(eq(lessons.companyId, c.note.companyId), sql`${lessons.setId} = (select ls.id from hindsight_os.lesson_sets ls where ls.company_id = ${c.note.companyId} and ls.status = 'active' and ${where} limit 1)`))
      .orderBy(asc(lessons.position), asc(lessons.createdAt));
    if (active.length === 0) return null;
    const options = [...active.map((_, i) => `L${i + 1}`), "none"];
    const state = [stateOf(c), "", "The lessons:", ...active.map((row, i) => `${options[i]}: ${row.text}`)].join("\n");
    const d4 = await deps.decide.decide({ companyId: c.note.companyId, decision: "d4", state, instructions: D4_INSTRUCTIONS, options, subjectRef: c.note.sourceId });
    if (d4.outcome !== "decided" || d4.answer === null || d4.answer === "none") return null;
    return active[options.indexOf(d4.answer)]?.id ?? null;
  }

  /**
   * Spec §6.1, `lesson`: one input for each target, then one retain with the tags of §6.6. The targets are the two
   * skills of an override, the task's own skill, the skill D2 names, or the agent. False when the note has no agent
   * and no skill to belong to.
   */
  async function writeLesson(c: NoteContext): Promise<boolean> {
    const { note, task } = c;
    const agentId = task.assigneeKind === "agent" ? task.assigneeId : null;
    const override = await overrideTargets(task);
    const own = override ? null : await skillOfTask(db, note.companyId, task.id);
    let targets: LessonTarget[];
    if (override) targets = override;
    else if (own) targets = [{ skillId: own.id }];
    else if (agentId) {
      const skillId = await skillOf(c, agentId);
      targets = [skillId ? { skillId } : { agentId }];
    } else return false;
    const authority: LessonAuthority = "person";
    const documentId = `note:${note.sourceId}`;
    // A note writes its inputs once. A second route of the same note, such as a repeated answer, writes nothing.
    const doneIn = async (exec: Executor) =>
      (await exec.select({ id: lessonInputs.id }).from(lessonInputs).where(and(eq(lessonInputs.companyId, note.companyId), eq(lessonInputs.sourceRef, note.sourceId), eq(lessonInputs.kind, "note"))).limit(1)).length > 0;
    if (await doneIn(db)) return true;
    const repeats: (string | null)[] = [];
    for (const target of targets) repeats.push(await repeatOf(c, target));
    const written = await db.transaction(async (tx) => {
      if (await doneIn(tx)) return false;
      for (const [i, target] of targets.entries()) {
        const repeat = repeats[i];
        if (repeat) await tx.update(lessons).set({ timesRepeated: sql`${lessons.timesRepeated} + 1` }).where(eq(lessons.id, repeat));
        await tx.insert(lessonInputs).values({
          id: newId(),
          companyId: note.companyId,
          teamId: note.teamId,
          skillId: "skillId" in target ? target.skillId : null,
          agentId: "agentId" in target ? target.agentId : null,
          kind: "note",
          authority,
          sourceRef: note.sourceId,
          memoryDocumentId: documentId,
          text: note.sent.note,
        });
      }
      return true;
    });
    if (written) for (const target of targets) deps.lessonInputs?.added(note.companyId, target);
    if (!written || !deps.memory) return true;
    const tags = lessonInputTags({ teamId: note.teamId, targets, authority, workProductId: task.workProductId });
    const speaker = await speakerOf(db, note.companyId, { kind: "user", id: note.personId });
    await deps.memory.retainTaskEvent({
      companyId: note.companyId,
      taskId: task.id,
      documentId,
      kind: "note",
      content: note.sent.note,
      context: `a note of the person on ${task.identifier} that applies to later work`,
      speaker,
      personId: note.personId,
      tags,
    });
    return true;
  }

  /** The path the note takes. A path that cannot run falls back to `fromNote`, as before the model. */
  async function take(c: NoteContext, path: NotePath, source: NoteSource): Promise<void> {
    if (path === "rule") await deps.personRules.fromNote(source);
    else if (path === "setup") {
      if (!(await openSetupChange(c))) await deps.personRules.fromNote(source);
    } else if (path === "lesson") {
      if (!(await writeLesson(c))) await deps.personRules.fromNote(source);
    }
  }

  /**
   * The person answered the server's question about a note. "Every" makes the note a lesson. "Only this one" and a
   * refusal leave it on its task. False for an answer to any other request.
   */
  async function settleAnswer(source: NoteSource): Promise<boolean> {
    const [prefix, id] = source.sourceId.split(":");
    if (prefix !== "answer" || !id) return false;
    const row = await findInteraction(db, source.companyId, id);
    const noteSourceId = row?.payload.noteSourceId;
    if (!row || typeof noteSourceId !== "string") return false;
    const answers = Array.isArray(row.result?.answers) ? (row.result.answers as Array<{ optionIds?: unknown }>) : [];
    const every = row.status === "answered" && answers.some((answer) => Array.isArray(answer.optionIds) && answer.optionIds.includes(EVERY));
    if (!every) return true;
    const note = await deps.personRules.readNote({ companyId: source.companyId, sourceId: noteSourceId });
    const c = note ? await contextOf(note) : null;
    if (c) await take(c, "lesson", { companyId: source.companyId, sourceId: noteSourceId });
    return true;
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
      if (await settleAnswer(source)) return;
      if (!deps.decide.canDecide("d1")) return void (await deps.personRules.fromNote(source));
      const note = await deps.personRules.readNote(source);
      const c = note ? await contextOf(note) : null;
      if (!c) return void (await deps.personRules.fromNote(source));
      const d1 = await deps.decide.decide({ companyId: source.companyId, decision: "d1", state: stateOf(c), instructions: D1_INSTRUCTIONS, options: [...D1_OPTIONS], subjectRef: source.sourceId });
      if (d1.outcome === "unreachable") return void (await deps.personRules.fromNote(source));
      // An unsure harness gives `asked` with no answer. The person then chooses.
      if (d1.outcome === "asked") return void (await ask(c));
      if (d1.answer === null) return void (await deps.personRules.fromNote(source));
      await take(c, d1.answer as NotePath, source);
    } catch (err) {
      log.warn("a note of the person was not routed", { companyId: source.companyId, sourceId: source.sourceId, error: errorOf(err) });
    }
  }

  return {
    route,
    /** Resolves when no route runs. A route that starts while it waits is waited on too. */
    async idle(): Promise<void> {
      while (running.size > 0) await Promise.allSettled([...running]);
    },
  };
}

export type FeedbackRouter = ReturnType<typeof createFeedbackRouter>;

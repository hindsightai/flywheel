import { and, eq, sql } from "drizzle-orm";
import { deliverableTypes, teams, workProducts, type Database } from "@hindsight-os/db";
import { InteractionCreate } from "@hindsight-os/shared";
import type { Logger } from "../log";
import { findInteraction } from "../repos/interactions";
import { leadOfFunction } from "../repos/function-of-task";
import { findTask, lockTask, type TaskRow } from "../repos/tasks";
import type { DecideService } from "./decide";
import type { InteractionService } from "./interactions";
import { D1_INSTRUCTIONS, D1_OPTIONS, type NotePath } from "./decide-instructions";
import type { NoteSource, ReadNote } from "./person-rules";
import type { TaskService } from "./tasks";

/**
 * Each note of the person goes to one path. The decision D1 says which path.
 *
 * - `rule` makes a rule, as `personRules.fromNote` does.
 * - `setup` opens a task for the team lead, who changes the team's setup.
 * - `one-off` writes nothing more. The note stays on its task.
 *
 * When D1 is unsure, the server asks the person on the note's task. The server asks, so no agent can forget to ask.
 * When no backend can decide D1, every note goes to `fromNote`. A backend is the decision model or the harness.
 * When the model cannot be reached, the note goes to `fromNote`.
 */

// The calibration reads the same text, so it lives in its own file.
export { D1_INSTRUCTIONS, type NotePath } from "./decide-instructions";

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
  tasks: Pick<TaskService, "openTriggered">;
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

export function createFeedbackRouter(deps: FeedbackRouterDeps) {
  const { db, log } = deps;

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
    await db.transaction((tx) =>
      deps.tasks.openTriggered(tx, {
        companyId: note.companyId,
        businessFunctionId: note.businessFunctionId,
        agentId: lead,
        title: cut(`Change how the team works: ${note.sent.note.replace(/\s+/g, " ")}`, 200),
        start: { wake: "setup_change" },
        facts: [
          ["From", note.sent.speaker],
          ["Written on", `${c.task.identifier} (${c.task.title})`],
          ["Note of the person", note.sent.note],
        ],
        skill: "changing-the-plan",
        links: { noteSourceId: note.sourceId },
      }),
    );
    return true;
  }

  /** The path the note takes. A setup change with no team lead to take it becomes a rule. */
  async function take(c: NoteContext, path: NotePath, source: NoteSource): Promise<void> {
    if (path === "rule") await deps.personRules.fromNote(source);
    else if (path === "setup") {
      if (!(await openSetupChange(c))) await deps.personRules.fromNote(source);
    }
  }

  /**
   * The person answered the server's question about a note. "Every" makes the note a rule. "Only this one" and a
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
    await deps.personRules.fromNote({ companyId: source.companyId, sourceId: noteSourceId });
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

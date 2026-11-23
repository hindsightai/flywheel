import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { businessFunctions, newId, taskComments, tasks, teamInstructions, users, type Database } from "@hindsight-os/db";
import type { SetupChange, TeamInstruction } from "@hindsight-os/shared";
import type { PersonRules } from "./person-rules";
import { NotFoundError } from "../errors";
import { findTeam } from "../repos/teams";
import { teamInstructionsFit } from "../runtime/memory-sections";
import { teamInstructionsOf } from "./run-reads";

/**
 * Spec §3 and plan Task B4: the lines that say how a team works. Each line keeps the person's quote, the person and
 * the date. An edit changes the text and keeps the quote and the date. A removal keeps the row with the status
 * `removed`, so the line is gone from every read and the history stays.
 *
 * Task F3 reads the newest active lines that fit into the prompt, and each line says if a run reads it. Task C5 lists the setup changes the lead made after a note of the
 * person, each with the person's words.
 */
export interface TeamInstructionDeps {
  db: Database;
  /** Plan Task C5: reads the note of the person behind a setup change. */
  notes?: Pick<PersonRules, "readNote"> | undefined;
}

/** The most setup changes the settings show. */
export const SETUP_CHANGES_SHOWN = 50;

type Row = typeof teamInstructions.$inferSelect;

export function createTeamInstructionService(deps: TeamInstructionDeps) {
  const { db } = deps;

  async function requireTeam(companyId: string, teamId: string): Promise<void> {
    if (!(await findTeam(db, companyId, teamId))) throw new NotFoundError("Team not found", { teamId });
  }

  async function requireLine(companyId: string, teamId: string, id: string): Promise<Row> {
    const [row] = await db.select().from(teamInstructions).where(and(eq(teamInstructions.companyId, companyId), eq(teamInstructions.teamId, teamId), eq(teamInstructions.id, id), eq(teamInstructions.status, "active"))).limit(1);
    if (!row) throw new NotFoundError("Instruction not found", { id });
    return row;
  }

  /**
   * Plan Task F3: the ids of the lines the run prompt holds. The prompt reads the same rows, newest first, through the
   * same fit, so the page and the prompt cannot disagree.
   */
  async function readIds(companyId: string, teamId: string): Promise<Set<string>> {
    const rows = await teamInstructionsOf(db, companyId, teamId, { withIds: true });
    const { shown } = teamInstructionsFit(rows.map((row) => row.text));
    return new Set(rows.slice(0, shown).map((row) => row.id));
  }

  /** The rows as the API gives them: the person's name, the task of the comment and if a run reads the line. */
  async function present(rows: readonly Row[]): Promise<TeamInstruction[]> {
    const read = new Set<string>();
    const teams = new Map(rows.map((row) => [`${row.companyId}/${row.teamId}`, row]));
    for (const row of teams.values()) for (const id of await readIds(row.companyId, row.teamId)) read.add(id);
    const personIds = [...new Set(rows.map((row) => row.personId).filter((id): id is string => id !== null))];
    const commentIds = [...new Set(rows.map((row) => row.sourceCommentId).filter((id): id is string => id !== null))];
    const people = personIds.length ? await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, personIds)) : [];
    const comments = commentIds.length ? await db.select({ id: taskComments.id, identifier: tasks.identifier }).from(taskComments).innerJoin(tasks, eq(tasks.id, taskComments.taskId)).where(inArray(taskComments.id, commentIds)) : [];
    const nameOf = new Map(people.map((row) => [row.id, row.name]));
    const taskOf = new Map(comments.map((row) => [row.id, row.identifier]));
    return rows.map((row) => {
      const identifier = row.sourceCommentId ? taskOf.get(row.sourceCommentId) : undefined;
      return {
        id: row.id,
        teamId: row.teamId,
        text: row.text,
        quote: row.quote,
        personName: row.personId ? (nameOf.get(row.personId) ?? null) : null,
        link: identifier ? { kind: "task" as const, identifier } : null,
        createdAt: row.createdAt.toISOString(),
        read: read.has(row.id),
      };
    });
  }

  return {
    /** The active lines of a team, oldest first. */
    async list(companyId: string, teamId: string): Promise<TeamInstruction[]> {
      await requireTeam(companyId, teamId);
      return present(await db.select().from(teamInstructions).where(and(eq(teamInstructions.companyId, companyId), eq(teamInstructions.teamId, teamId), eq(teamInstructions.status, "active"))).orderBy(asc(teamInstructions.createdAt), asc(teamInstructions.id)));
    },

    /** The text of each active line, oldest first. The run prompt reads the lines through `teamInstructionsOf`. */
    async activeTexts(companyId: string, teamId: string): Promise<string[]> {
      const rows = await db.select({ text: teamInstructions.text }).from(teamInstructions).where(and(eq(teamInstructions.companyId, companyId), eq(teamInstructions.teamId, teamId), eq(teamInstructions.status, "active"))).orderBy(asc(teamInstructions.createdAt), asc(teamInstructions.id));
      return rows.map((row) => row.text);
    },

    /** A new line. `quote` and `sourceCommentId` come from a comment of the person (Task C5). */
    async add(companyId: string, teamId: string, input: { text: string; quote?: string | null; sourceCommentId?: string | null }, personId: string | null): Promise<TeamInstruction> {
      await requireTeam(companyId, teamId);
      const [row] = await db
        .insert(teamInstructions)
        .values({ id: newId(), companyId, teamId, text: input.text, quote: input.quote ?? null, sourceCommentId: input.sourceCommentId ?? null, personId })
        .returning();
      return (await present([row!]))[0]!;
    },

    /** A new text. The quote, the person and the date stay. */
    async edit(companyId: string, teamId: string, id: string, text: string): Promise<TeamInstruction> {
      await requireLine(companyId, teamId, id);
      const [row] = await db.update(teamInstructions).set({ text }).where(eq(teamInstructions.id, id)).returning();
      return (await present([row!]))[0]!;
    },

    async remove(companyId: string, teamId: string, id: string): Promise<void> {
      await requireLine(companyId, teamId, id);
      await db.update(teamInstructions).set({ status: "removed" }).where(eq(teamInstructions.id, id));
    },

    /**
     * Plan Task C5: the setup changes the lead closed as done with a resolution, newest first, each with the person's
     * note. A task closed with no resolution gives the person nothing to read, so it is not listed. A note the server
     * can no longer read keeps the row, with no quote.
     */
    async setupChanges(companyId: string, teamId: string): Promise<SetupChange[]> {
      await requireTeam(companyId, teamId);
      const rows = await db
        .select({ id: tasks.id, identifier: tasks.identifier, title: tasks.title, resolution: tasks.resolution, noteSourceId: tasks.noteSourceId, completedAt: tasks.completedAt, updatedAt: tasks.updatedAt })
        .from(tasks)
        .innerJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
        .where(and(eq(tasks.companyId, companyId), eq(businessFunctions.teamId, teamId), eq(tasks.openedWith, "setup_change"), eq(tasks.status, "done"), sql`btrim(coalesce(${tasks.resolution}, '')) <> ''`))
        .orderBy(desc(tasks.completedAt), desc(tasks.id))
        .limit(SETUP_CHANGES_SHOWN);
      return Promise.all(
        rows.map(async (row) => {
          const note = row.noteSourceId && deps.notes ? await deps.notes.readNote({ companyId, sourceId: row.noteSourceId }).catch(() => null) : null;
          const [noted] = note ? await db.select({ identifier: tasks.identifier }).from(tasks).where(eq(tasks.id, note.taskId)).limit(1) : [];
          const [person] = note ? await db.select({ name: users.displayName }).from(users).where(eq(users.id, note.personId)).limit(1) : [];
          return {
            id: row.id,
            identifier: row.identifier,
            title: row.title,
            change: row.resolution ?? "",
            quote: note?.sent.note ?? null,
            personName: person?.name ?? null,
            link: noted ? { kind: "task" as const, identifier: noted.identifier } : null,
            saidAt: note?.at.toISOString() ?? null,
            doneAt: (row.completedAt ?? row.updatedAt).toISOString(),
          };
        }),
      );
    },
  };
}

export type TeamInstructionService = ReturnType<typeof createTeamInstructionService>;

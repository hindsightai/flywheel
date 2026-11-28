import { and, desc, eq, sql } from "drizzle-orm";
import { businessFunctions, tasks, users, type Database } from "@hindsight-os/db";
import type { SetupChange } from "@hindsight-os/shared";
import type { PersonRules } from "./person-rules";
import { NotFoundError } from "../errors";
import { findTeam } from "../repos/teams";

export interface SetupChangeDeps {
  db: Database;
  /** Reads the note of the person behind a setup change. */
  notes?: Pick<PersonRules, "readNote"> | undefined;
}

/** The most setup changes the settings show. */
export const SETUP_CHANGES_SHOWN = 50;

export function createSetupChangeService(deps: SetupChangeDeps) {
  const { db } = deps;

  return {
    /**
     * The setup changes the lead closed as done with a resolution, newest first, each with the person's
     * note. A task closed with no resolution gives the person nothing to read, so it is not listed. A note the server
     * can no longer read keeps the row, with no quote.
     */
    async list(companyId: string, teamId: string): Promise<SetupChange[]> {
      if (!(await findTeam(db, companyId, teamId))) throw new NotFoundError("Team not found", { teamId });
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

export type SetupChangeService = ReturnType<typeof createSetupChangeService>;

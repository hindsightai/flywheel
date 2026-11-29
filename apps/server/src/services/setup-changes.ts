import { and, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { businessFunctions, tasks, type Database } from "@hindsight-os/db";
import type { SetupChange } from "@hindsight-os/shared";
import { reasonInWords } from "./change-reasons";
import { REASON_WAKES } from "./lead-tasks";
import type { PersonNotes } from "./person-notes";
import { NotFoundError } from "../errors";
import { findTeam } from "../repos/teams";

export interface SetupChangeDeps {
  db: Database;
  /** Reads the note of the person behind a setup change. */
  notes: Pick<PersonNotes, "readNote">;
}

/** The most setup changes the settings show. */
export const SETUP_CHANGES_SHOWN = 50;

export function createSetupChangeService(deps: SetupChangeDeps) {
  const { db } = deps;

  return {
    /**
     * The tasks that the server opened for the lead after a note or a rule of the person: each task that is open, and
     * each task that the lead closed as done with a resolution. Newest first, by the date that the lead closed the
     * task, or the date that the task opened for an open task. Each has its kind and the words of the person. A task
     * closed with no resolution gives the person nothing to read, so it is not listed. A cancelled task is not listed.
     * A note the server can no longer read keeps the row, with no quote.
     */
    async list(companyId: string, teamId: string): Promise<SetupChange[]> {
      if (!(await findTeam(db, companyId, teamId))) throw new NotFoundError("Team not found", { teamId });
      const rows = await db
        .select({ id: tasks.id, identifier: tasks.identifier, title: tasks.title, status: tasks.status, resolution: tasks.resolution, completedAt: tasks.completedAt, updatedAt: tasks.updatedAt })
        .from(tasks)
        .innerJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
        .where(and(eq(tasks.companyId, companyId), eq(businessFunctions.teamId, teamId), inArray(tasks.openedWith, [...REASON_WAKES]), ne(tasks.status, "cancelled"), or(ne(tasks.status, "done"), sql`btrim(coalesce(${tasks.resolution}, '')) <> ''`)))
        .orderBy(desc(sql`case when ${tasks.status} = 'done' then coalesce(${tasks.completedAt}, ${tasks.updatedAt}) else ${tasks.createdAt} end`), desc(tasks.id))
        .limit(SETUP_CHANGES_SHOWN);
      return Promise.all(
        rows.map(async (row) => {
          const reason = (await reasonInWords(deps, companyId, row.id))!;
          return {
            id: row.id,
            identifier: row.identifier,
            title: row.title,
            kind: reason.kind,
            status: row.status,
            change: row.status === "done" ? row.resolution : null,
            quote: reason.text,
            personName: reason.personName,
            link: reason.writtenOn ? { kind: "task" as const, identifier: reason.writtenOn.identifier } : null,
            saidAt: reason.text === null ? null : reason.at,
            doneAt: row.status === "done" ? (row.completedAt ?? row.updatedAt).toISOString() : null,
          };
        }),
      );
    },
  };
}

export type SetupChangeService = ReturnType<typeof createSetupChangeService>;

import { and, desc, eq, inArray, sql } from "drizzle-orm";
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
     * The tasks that the server opened for the lead after a note or a rule of the person, and that the lead closed as
     * done with a resolution. Newest first, each with its kind and the words of the person. A task closed with no
     * resolution gives the person nothing to read, so it is not listed. A note the server can no longer read keeps
     * the row, with no quote.
     */
    async list(companyId: string, teamId: string): Promise<SetupChange[]> {
      if (!(await findTeam(db, companyId, teamId))) throw new NotFoundError("Team not found", { teamId });
      const rows = await db
        .select({ id: tasks.id, identifier: tasks.identifier, title: tasks.title, resolution: tasks.resolution, completedAt: tasks.completedAt, updatedAt: tasks.updatedAt })
        .from(tasks)
        .innerJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
        .where(and(eq(tasks.companyId, companyId), eq(businessFunctions.teamId, teamId), inArray(tasks.openedWith, [...REASON_WAKES]), eq(tasks.status, "done"), sql`btrim(coalesce(${tasks.resolution}, '')) <> ''`))
        .orderBy(desc(tasks.completedAt), desc(tasks.id))
        .limit(SETUP_CHANGES_SHOWN);
      return Promise.all(
        rows.map(async (row) => {
          const reason = (await reasonInWords(deps, companyId, row.id))!;
          return {
            id: row.id,
            identifier: row.identifier,
            title: row.title,
            kind: reason.kind,
            change: row.resolution ?? "",
            quote: reason.text,
            personName: reason.personName,
            link: reason.writtenOn ? { kind: "task" as const, identifier: reason.writtenOn.identifier } : null,
            saidAt: reason.text === null ? null : reason.at,
            doneAt: (row.completedAt ?? row.updatedAt).toISOString(),
          };
        }),
      );
    },
  };
}

export type SetupChangeService = ReturnType<typeof createSetupChangeService>;

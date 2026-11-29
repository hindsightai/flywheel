import { z } from "zod";
import { Id } from "../domain/slug";

/** The most notes that 1 call of `list_notes_of_the_person` gives. */
export const PERSON_NOTES_PAGE = 50;

/**
 * One note of the person, as `list_notes_of_the_person` gives it to the team lead. `task` is the task that the note
 * is on. `answer` and `confidence` are those of the sorting model, null when the model gave none. `leadTask` is the
 * task that the note opened for the lead, null when the note stayed on its task. Its `resolution` is null until it is done.
 */
export const PersonNote = z
  .object({
    at: z.iso.datetime(),
    task: z.object({ identifier: z.string(), title: z.string() }),
    text: z.string(),
    answer: z.string().nullable(),
    confidence: z.number().nullable(),
    leadTask: z.object({ identifier: z.string(), status: z.string(), resolution: z.string().nullable() }).nullable(),
  })
  .meta({ id: "PersonNote" });
export type PersonNote = z.infer<typeof PersonNote>;

/** The notes, newest first. `nextBefore` is the cursor of the next call, null when no earlier note is left. */
export const PersonNoteList = z.object({ items: z.array(PersonNote), nextBefore: Id.nullable() }).meta({ id: "PersonNoteList" });
export type PersonNoteList = z.infer<typeof PersonNoteList>;

/** `before` is the `nextBefore` of an earlier answer. The call then gives the notes before that one. */
export const PersonNotesQuery = z.object({ businessFunctionId: Id.optional(), before: Id.optional() });
export type PersonNotesQuery = z.infer<typeof PersonNotesQuery>;

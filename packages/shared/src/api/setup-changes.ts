import { z } from "zod";
import { Id } from "../domain/slug";
import { ChangeReasonKind } from "./change-reasons";
import { TaskStatus } from "./tasks";

/** The task that the person's note is on. */
export const SetupChangeLink = z.object({ kind: z.literal("task"), identifier: z.string() }).meta({ id: "SetupChangeLink" });
export type SetupChangeLink = z.infer<typeof SetupChangeLink>;

/**
 * A task that the server opened for the lead for a reason of the person. `kind` says the reason: a note, or a rule
 * that the person made, changed or removed. `title`, `identifier` and `status` are those of the lead's task. `change`
 * is the lead's resolution, and `doneAt` is the date of it. Both are null while the task is open. A task closed with
 * no resolution is not listed, and a cancelled task is not listed. `quote` is the note of the person or the text of
 * the rule, null when the note is gone. `personName` is the writer of a note, null for a rule. `link` is the task
 * that the note is on.
 */
export const SetupChange = z
  .object({
    id: Id,
    identifier: z.string(),
    title: z.string(),
    kind: ChangeReasonKind,
    status: TaskStatus,
    change: z.string().nullable(),
    quote: z.string().nullable(),
    personName: z.string().nullable(),
    link: SetupChangeLink.nullable(),
    saidAt: z.iso.datetime().nullable(),
    doneAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "SetupChange" });
export type SetupChange = z.infer<typeof SetupChange>;

export const SetupChangeList = z.object({ items: z.array(SetupChange) }).meta({ id: "SetupChangeList" });
export type SetupChangeList = z.infer<typeof SetupChangeList>;

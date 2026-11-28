import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * Plan Task C5: a change to the team's setup that the lead made after a note of the person. `title` and `identifier`
 * name the lead's task. `change` is the lead's resolution. A task closed with no resolution is not listed. `quote` is
 * the person's note, null when the note is gone. `link` names the task the note is on.
 */
/** The task that the person's note is on. */
export const SetupChangeLink = z.object({ kind: z.literal("task"), identifier: z.string() }).meta({ id: "SetupChangeLink" });
export type SetupChangeLink = z.infer<typeof SetupChangeLink>;

export const SetupChange = z
  .object({
    id: Id,
    identifier: z.string(),
    title: z.string(),
    change: z.string(),
    quote: z.string().nullable(),
    personName: z.string().nullable(),
    link: SetupChangeLink.nullable(),
    saidAt: z.iso.datetime().nullable(),
    doneAt: z.iso.datetime(),
  })
  .meta({ id: "SetupChange" });
export type SetupChange = z.infer<typeof SetupChange>;

export const SetupChangeList = z.object({ items: z.array(SetupChange) }).meta({ id: "SetupChangeList" });
export type SetupChangeList = z.infer<typeof SetupChangeList>;

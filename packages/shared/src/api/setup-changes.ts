import { z } from "zod";
import { Id } from "../domain/slug";
import { ChangeReasonKind } from "./change-reasons";

/**
 * A change to the team's setup that the lead made for a reason of the person. `kind` says the reason: a note, or a
 * rule that the person made, changed or removed. `title` and `identifier` are those of the lead's task. `change` is
 * the lead's resolution. A task closed with no resolution is not listed. `quote` is the note of the person or the
 * text of the rule, null when the note is gone. `personName` is the writer of a note, null for a rule. `link` is
 * the task that the note is on.
 */
/** The task that the person's note is on. */
export const SetupChangeLink = z.object({ kind: z.literal("task"), identifier: z.string() }).meta({ id: "SetupChangeLink" });
export type SetupChangeLink = z.infer<typeof SetupChangeLink>;

export const SetupChange = z
  .object({
    id: Id,
    identifier: z.string(),
    title: z.string(),
    kind: ChangeReasonKind,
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

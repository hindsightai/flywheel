import { z } from "zod";
import { Id } from "../domain/slug";

/** Why the server opened a task for the team lead: a note of the person, or a rule that the person made, changed or removed. */
export const CHANGE_REASON_KINDS = ["note", "rule_made", "rule_changed", "rule_removed"] as const;
export const ChangeReasonKind = z.enum(CHANGE_REASON_KINDS).meta({ id: "ChangeReasonKind" });
export type ChangeReasonKind = z.infer<typeof ChangeReasonKind>;

/**
 * The reason of a change to how a team works, in words. `taskId` and `identifier` are those of the task that the
 * server opened for the lead. Both are null for a note that stayed on its task. `text` is the note of the person, or
 * the text of the rule. It is null when the server can no longer read it. `personName` is the writer of a note, null
 * for a rule. `at` is the date of the note, or the date of the lead's task for a rule and for a note that is gone.
 * `writtenOn` is the task that the note is on.
 */
export const ChangeReason = z
  .object({
    taskId: Id.nullable(),
    identifier: z.string().nullable(),
    kind: ChangeReasonKind,
    text: z.string().nullable(),
    personName: z.string().nullable(),
    at: z.iso.datetime(),
    noteSourceId: z.string().nullable(),
    writtenOn: z.object({ identifier: z.string(), title: z.string() }).nullable(),
  })
  .meta({ id: "ChangeReason" });
export type ChangeReason = z.infer<typeof ChangeReason>;

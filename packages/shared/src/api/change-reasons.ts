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
 * `writtenOn` is the task that the note is on. `rule` is the rule of a rule reason: the row that the person made,
 * changed or removed, the key of its stage, and its text before a change. `stageKey` is null for a rule of each stage.
 * `rule` is null for a note, and for a rule whose row is gone.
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
    rule: z.object({ id: Id, stageKey: z.string().nullable(), textBefore: z.string().nullable() }).nullable(),
  })
  .meta({ id: "ChangeReason" });
export type ChangeReason = z.infer<typeof ChangeReason>;

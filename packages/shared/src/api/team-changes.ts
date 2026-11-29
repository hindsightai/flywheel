import { z } from "zod";
import { Id } from "../domain/slug";
import { ChangeReason } from "./change-reasons";
import { DocumentOwnerKind } from "./documents";
import { StageDefinition } from "./stages";
import { TaskStatus } from "./tasks";

/**
 * Who made a change to how a team works. `product` is Hindsight OS: an install or an update of a skill. `id` and
 * `name` are null for the product. `name` is also null for a person or an agent that is gone.
 */
export const ChangeWriter = z.object({ kind: z.enum(["person", "agent", "product"]), id: Id.nullable(), name: z.string().nullable() }).meta({ id: "ChangeWriter" });
export type ChangeWriter = z.infer<typeof ChangeWriter>;

/**
 * How many parts of `SKILL.md` a version adds, changes and removes against the version before. A part is a heading
 * of level 1 to 4 with the text under it. `partsBefore` is the count of parts in the version before.
 */
export const PartCounts = z.object({ added: z.number().int(), changed: z.number().int(), removed: z.number().int(), partsBefore: z.number().int() }).meta({ id: "PartCounts" });
export type PartCounts = z.infer<typeof PartCounts>;

/**
 * One part of the `SKILL.md` of 2 versions of a skill. `before` is the part in the earlier version, null for a part
 * that the newer version adds. `after` is the part in the newer version, null for a part that it removes. A changed
 * part has both texts. `heading` is null for the text before the first heading.
 */
export const SkillPartChange = z
  .object({ heading: z.string().nullable(), status: z.enum(["same", "changed", "added", "removed"]), before: z.string().nullable(), after: z.string().nullable() })
  .meta({ id: "SkillPartChange" });
export type SkillPartChange = z.infer<typeof SkillPartChange>;

/** The `SKILL.md` of version `versionNumber` of a skill against version `against`, part by part, in the order of `versionNumber`. */
export const SkillVersionCompare = z.object({ skillId: Id, versionNumber: z.number().int(), against: z.number().int(), parts: z.array(SkillPartChange) }).meta({ id: "SkillVersionCompare" });
export type SkillVersionCompare = z.infer<typeof SkillVersionCompare>;

/** A stage that uses a skill, with its pipeline and the function of the stage. */
export const StageOfSkill = z.object({ id: Id, pipelineId: Id, key: z.string(), name: z.string(), businessFunction: z.object({ id: Id, name: z.string() }).nullable() }).meta({ id: "StageOfSkill" });
export type StageOfSkill = z.infer<typeof StageOfSkill>;

/**
 * One version of a skill. `versionBefore` is null for version 1. `reasonText` is the reason that the writer gave.
 * `stages` lists each stage that uses the skill now.
 */
const SkillVersionFields = {
  at: z.iso.datetime(),
  skill: z.object({ id: Id, slug: z.string(), name: z.string() }),
  versionNumber: z.number().int(),
  versionBefore: z.number().int().nullable(),
  writer: ChangeWriter,
  reasonText: z.string().nullable(),
  parts: PartCounts,
};

/**
 * One change to a stage. `earlier` and `now` are the values in words: the text of a description, the name of an
 * owner or the name of a skill. Null means that the stage had none.
 */
const StageChangeFields = {
  at: z.iso.datetime(),
  field: z.enum(["description", "owner", "skill"]),
  earlier: z.string().nullable(),
  now: z.string().nullable(),
  writer: ChangeWriter,
};

/**
 * One change that a team made for a reason. A rule that an agent proposed is `proposed` until the person accepts or
 * drops it. A subtask is a task under the lead's task that another agent has.
 */
export const TeamChange = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("skill_version"), ...SkillVersionFields, stages: z.array(StageOfSkill) }),
    z.object({ kind: z.literal("stage_change"), ...StageChangeFields, stage: z.object({ id: Id, pipelineId: Id, key: z.string(), name: z.string() }) }),
    z.object({ kind: z.literal("document_revision"), at: z.iso.datetime(), document: z.object({ id: Id, title: z.string(), key: z.string(), ownerKind: DocumentOwnerKind, ownerId: Id }), revisionNumber: z.number().int(), note: z.string().nullable() }),
    z.object({ kind: z.literal("proposed_rule"), at: z.iso.datetime(), ruleId: Id, text: z.string(), status: z.enum(["proposed", "accepted", "dropped"]) }),
    z.object({ kind: z.literal("subtask"), at: z.iso.datetime(), task: z.object({ id: Id, identifier: z.string(), title: z.string(), status: TaskStatus }), assignee: z.object({ id: Id, name: z.string().nullable() }).nullable() }),
  ])
  .meta({ id: "TeamChange" });
export type TeamChange = z.infer<typeof TeamChange>;

/** The answer of the sorting model to a note: `this-work` or `general`, and the confidence of the answer. */
export const NoteSorting = z.object({ answer: z.string().nullable(), confidence: z.number().nullable() }).meta({ id: "NoteSorting" });
export type NoteSorting = z.infer<typeof NoteSorting>;

/**
 * What the team did for 1 reason. `sorting` is null for a rule, and for a note that the model did not sort.
 * `stayedOnItsTask` is true for a note that opened no task for the lead. Then `leadTask` is null and `changes` is
 * empty. The `resolution` of the lead's task is null until the task is done. `assignee` is the agent or the person
 * that has the lead's task. `changes` is oldest first.
 */
export const ReasonChanges = z
  .object({
    reason: ChangeReason,
    sorting: NoteSorting.nullable(),
    stayedOnItsTask: z.boolean(),
    leadTask: z
      .object({ id: Id, identifier: z.string(), title: z.string(), status: TaskStatus, resolution: z.string().nullable(), businessFunctionId: Id.nullable(), assignee: z.object({ id: Id, name: z.string().nullable() }).nullable() })
      .nullable(),
    changes: z.array(TeamChange),
  })
  .meta({ id: "ReasonChanges" });
export type ReasonChanges = z.infer<typeof ReasonChanges>;

/** The reason by the id of a task of the reason, or by the source id of a note, such as `comment:<id>`. Give 1 of the 2. */
export const ReasonChangesQuery = z
  .object({ taskId: Id.optional(), noteSourceId: z.string().min(1).max(200).optional() })
  .refine((query) => (query.taskId === undefined) !== (query.noteSourceId === undefined), { message: "Give taskId or noteSourceId, and only 1 of them." });
export type ReasonChangesQuery = z.infer<typeof ReasonChangesQuery>;

/** The most items that 1 page of the history of a stage gives. */
export const STAGE_HISTORY_PAGE = 50;

/**
 * One item of the history of a stage: a version of the skill that the stage uses now, a change to the stage, or an
 * event of a rule of the stage. `reason` is the reason of the task on which an agent made the change. It is null for
 * a change with no such task.
 *
 * A rule gives the item `made` when it becomes active on the stage, and `removed` when a person removes it there. The
 * writer of `made` is the person who made the rule, or the agent that proposed it. `reason` is then the reason of the
 * task on which the agent proposed it. A change of the text of a rule gives no item.
 */
export const StageHistoryItem = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("skill_version"), ...SkillVersionFields, reason: ChangeReason.nullable() }),
    z.object({ kind: z.literal("stage_change"), ...StageChangeFields, reason: ChangeReason.nullable() }),
    z.object({ kind: z.literal("rule"), at: z.iso.datetime(), event: z.enum(["made", "removed"]), ruleId: Id, text: z.string(), writer: ChangeWriter, reason: ChangeReason.nullable() }),
  ])
  .meta({ id: "StageHistoryItem" });
export type StageHistoryItem = z.infer<typeof StageHistoryItem>;

/**
 * One stage with its history. `stage` is the stage in full, as `list_stages` gives it. `skillText` is the current
 * `SKILL.md` of the skill of the stage, null for a stage with no skill. `items` is newest first. `nextBefore` is the
 * cursor of the next page, null when no earlier item is left.
 */
export const StageHistory = z
  .object({ businessFunctionId: Id.nullable(), stage: StageDefinition, skillText: z.string().nullable(), items: z.array(StageHistoryItem), nextBefore: z.string().nullable() })
  .meta({ id: "StageHistory" });
export type StageHistory = z.infer<typeof StageHistory>;

/** `before` is the `nextBefore` of an earlier answer. The call then gives the items before that one. */
export const StageHistoryQuery = z.object({ before: z.string().min(1).max(100).optional() });
export type StageHistoryQuery = z.infer<typeof StageHistoryQuery>;

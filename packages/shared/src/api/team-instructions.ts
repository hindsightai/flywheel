import { z } from "zod";
import { Id } from "../domain/slug";
import { LessonSourceLink, LessonText } from "./lessons";

/**
 * Spec §3: a line that says how the team works, with the person's quote and the date. `quote` is null for a line a
 * person typed on the team's settings. `link` names the task of the comment the line came from.
 */
export const TeamInstruction = z
  .object({
    id: Id,
    teamId: Id,
    text: z.string(),
    quote: z.string().nullable(),
    personName: z.string().nullable(),
    link: LessonSourceLink.nullable(),
    createdAt: z.iso.datetime(),
    /** Plan Task F3: true when the run prompt holds the line. The newest lines that fit in the cap of the section do. */
    read: z.boolean(),
  })
  .meta({ id: "TeamInstruction" });
export type TeamInstruction = z.infer<typeof TeamInstruction>;

export const TeamInstructionList = z.object({ items: z.array(TeamInstruction) }).meta({ id: "TeamInstructionList" });
export type TeamInstructionList = z.infer<typeof TeamInstructionList>;

/**
 * Plan Task C5: a change to the team's setup that the lead made after a note of the person. `title` and `identifier`
 * name the lead's task. `change` is the lead's resolution. A task closed with no resolution is not listed. `quote` is
 * the person's note, null when the note is gone. `link` names the task the note is on.
 */
export const SetupChange = z
  .object({
    id: Id,
    identifier: z.string(),
    title: z.string(),
    change: z.string(),
    quote: z.string().nullable(),
    personName: z.string().nullable(),
    link: LessonSourceLink.nullable(),
    saidAt: z.iso.datetime().nullable(),
    doneAt: z.iso.datetime(),
  })
  .meta({ id: "SetupChange" });
export type SetupChange = z.infer<typeof SetupChange>;

export const SetupChangeList = z.object({ items: z.array(SetupChange) }).meta({ id: "SetupChangeList" });
export type SetupChangeList = z.infer<typeof SetupChangeList>;

/** A person types a line on the team's settings. A line from a comment keeps the comment as its quote (Task C5). */
export const TeamInstructionWrite = z.object({ text: LessonText }).meta({ id: "TeamInstructionWrite" });
export type TeamInstructionWrite = z.infer<typeof TeamInstructionWrite>;

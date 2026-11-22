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
  })
  .meta({ id: "TeamInstruction" });
export type TeamInstruction = z.infer<typeof TeamInstruction>;

export const TeamInstructionList = z.object({ items: z.array(TeamInstruction) }).meta({ id: "TeamInstructionList" });
export type TeamInstructionList = z.infer<typeof TeamInstructionList>;

/** A person types a line on the team's settings. A line from a comment keeps the comment as its quote (Task C5). */
export const TeamInstructionWrite = z.object({ text: LessonText }).meta({ id: "TeamInstructionWrite" });
export type TeamInstructionWrite = z.infer<typeof TeamInstructionWrite>;

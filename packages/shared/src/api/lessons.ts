import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * Spec §3: a lesson is one line that says how to do the work of one skill, or of one agent, well. Its authority is
 * the highest authority of its sources. The lessons of a skill or an agent have versions.
 */

/** Spec §4: from highest to lowest. */
export const LESSON_AUTHORITY_ORDER = ["evidence", "person", "agent", "self"] as const;
export const LessonAuthority = z.enum(LESSON_AUTHORITY_ORDER);
export type LessonAuthority = z.infer<typeof LessonAuthority>;

/** Where a source came from: the task of a comment, or the run of an agent. Null when HOS has no page for it. */
export const LessonSourceLink = z
  .discriminatedUnion("kind", [z.object({ kind: z.literal("task"), identifier: z.string() }), z.object({ kind: z.literal("run"), agentId: Id, runId: Id })])
  .meta({ id: "LessonSourceLink" });
export type LessonSourceLink = z.infer<typeof LessonSourceLink>;

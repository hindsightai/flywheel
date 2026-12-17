import { z } from "zod";
import { Id } from "../domain/slug";

export const LEARNING_KINDS = ["system_action", "decision_answered", "task_transition", "deliverable_done"] as const;
export const LearningKind = z.enum(LEARNING_KINDS);
export type LearningKind = z.infer<typeof LearningKind>;
/** One thing the company learned, rendered by kind; `text` is the words where there are words (a finding, a decision's answer). */
export const LearningEvent = z
  .object({ id: Id, at: z.iso.datetime(), kind: LearningKind, params: z.record(z.string(), z.union([z.string(), z.number()])), text: z.string().nullable(), taskId: Id.nullable(), agentId: Id.nullable(), href: z.string().nullable() })
  .meta({ id: "LearningEvent" });
export type LearningEvent = z.infer<typeof LearningEvent>;
export const LearningEventList = z.object({ items: z.array(LearningEvent), nextBefore: z.iso.datetime().nullable() }).meta({ id: "LearningEventList" });
export type LearningEventList = z.infer<typeof LearningEventList>;

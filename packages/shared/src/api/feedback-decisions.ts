import { z } from "zod";
import { Id } from "../domain/slug";

const words = z.string().trim().min(1).max(2000);
export const FeedbackSourceId = z.string().regex(/^(?:(?:comment|brief|answer|inbox):[0-9a-f-]{36}|verdict:[0-9a-f-]{36}:r[1-9]\d*)$/i);
const effect = z.strictObject({ kind: z.enum(["skill_version", "revision", "rule", "held_skill"]), id: Id });
export const FeedbackChange = z.strictObject({
  entryId: Id,
  scope: z.enum(["local", "ongoing"]),
  stageIds: z.array(Id).max(32),
  decidedBy: z.enum(["boss", "lead"]),
  decisionQuote: words,
  change: words,
  reason: words,
  effect,
  supersedes: z.strictObject({ decisionId: Id, entryId: Id }).optional(),
});
export const RecordFeedbackDecision = z.strictObject({
  sourceId: FeedbackSourceId,
  expectedRevision: z.number().int().nonnegative(),
  changes: z.array(FeedbackChange).max(30),
});
export type RecordFeedbackDecision = z.infer<typeof RecordFeedbackDecision>;
export interface FeedbackDecisionReport {
  sourceId: string;
  taskId: string | null;
  workProductId: string | null;
  reviewedRevision: number | null;
  speaker: string;
  personId: string;
  quote: string;
  at: string;
  entries: Array<
    z.infer<typeof FeedbackChange> & {
      decidingId: string;
      appliedBy: string | null;
      status: "pending" | "applied" | "refused";
      evidence: string;
    }
  >;
}

import { z } from "zod";
import { Id } from "../domain/slug";

const words = z.string().trim().min(1).max(2000);
export const FeedbackSourceId = z.string().regex(/^(?:(?:comment|brief|answer|inbox):[0-9a-f-]{36}|verdict:[0-9a-f-]{36}:r[1-9]\d*)$/i);
export const FeedbackEffectKind = z.enum(["skill_version", "revision", "rule", "held_skill", "routine_revision"]);
const effectRef = z.strictObject({ kind: FeedbackEffectKind, id: Id });
const effect = effectRef.extend({ citationId: z.string().min(1).max(160).optional() });
export const FeedbackCitationQuery = z.strictObject({
  sourceId: FeedbackSourceId,
  effect: effectRef,
  cursor: z.string().min(1).max(160).optional(),
});
export type FeedbackCitationQuery = z.infer<typeof FeedbackCitationQuery>;
export interface FeedbackEditCitation {
  id: string;
  path: string;
  operation: "add" | "remove" | "replace";
  before: string | null;
  after: string | null;
}
export const FeedbackChange = z.strictObject({
  entryId: Id,
  scope: z.enum(["local", "ongoing"]),
  stageIds: z.array(Id).max(32),
  decidedBy: z.enum(["boss", "lead"]),
  decisionQuote: words,
  change: words,
  operation: z.enum(["add", "remove", "replace"]).optional(),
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
  reviewedRevisionId?: string | null;
  threadId?: string | null;
  speaker: string;
  personId: string;
  quote: string;
  at: string;
  decidedAt?: string;
  entries: Array<
    z.infer<typeof FeedbackChange> & {
      decidingId: string;
      appliedBy: string | null;
      status: "pending" | "applied" | "refused" | "unapplied";
      evidence: string;
      verifiedCitation?: FeedbackEditCitation;
    }
  >;
}

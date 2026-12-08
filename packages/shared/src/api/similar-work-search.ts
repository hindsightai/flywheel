import { z } from "zod";
import { Id } from "../domain/slug";

const filterKey = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);
export const FindSimilarWorkInput = z.strictObject({
  description: z.string().trim().min(1).max(4000),
  workType: filterKey.optional(),
  outcomes: z.array(filterKey).min(1).max(12).optional(),
});
export type FindSimilarWorkInput = z.infer<typeof FindSimilarWorkInput>;

export const WorkMemoryCoverage = z.object({
  eligible: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  lastUpdatedAt: z.iso.datetime().nullable(),
});
export type WorkMemoryCoverage = z.infer<typeof WorkMemoryCoverage>;

const match = z.object({
  workProductId: Id,
  workType: z.string(),
  title: z.string(),
  outcome: z.string(),
  date: z.iso.datetime(),
  passage: z.string(),
  sourceUrl: z.string(),
});
export const FindSimilarWorkResult = z.object({
  state: z.enum(["matches", "no_match", "disabled", "incomplete_coverage", "provider_unavailable"]),
  coverage: WorkMemoryCoverage,
  matches: z.array(match).max(5),
});
export type FindSimilarWorkResult = z.infer<typeof FindSimilarWorkResult>;

export const SimilarWorkSource = match.extend({
  sourceRevisionId: Id.nullable(),
  dispositionSources: z.array(
    z.object({ kind: z.enum(["document_revision", "approval", "release", "closure", "observation", "fact"]), id: Id, at: z.iso.datetime() }),
  ),
  original: z.object({ documentId: Id.nullable(), revisionNumber: z.number().int().positive().nullable(), revisionUrl: z.string() }),
  canonicalUrl: z.string().nullable(),
  content: z.string(),
});
export type SimilarWorkSource = z.infer<typeof SimilarWorkSource>;

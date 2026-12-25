import { z } from "zod";

export const SPEC = "assignment-delivery-v1";
export const REVIEW = "assignment-review-v1";

// One shape for the record the delivery service writes and the worker reads.
export const ReviewRecord = z.object({
  status: z.enum(["reviewing", "accepted", "changes", "unresolved"]),
  generation: z.number().int().positive(),
  ownerRun: z.string().min(1),
  reviewerRun: z.string().optional(),
  assessment: z.string().optional(),
  correction: z.object({ assessment: z.string(), changedKeys: z.array(z.string()) }).optional(),
  remainingProductIds: z.array(z.string()).optional(),
  corrections: z.number().int().nonnegative(),
  direction: z.string().min(1),
  snapshot: z.string().min(1),
  specRevisionId: z.string().min(1),
  inventory: z.array(z.object({
    reference: z.boolean().optional(),
    key: z.string().min(1),
    workProductId: z.string().min(1),
    revisionId: z.string().nullable(),
    sha256: z.string().nullable(),
  })),
  reads: z.record(z.string(), z.string()),
});
export type ReviewRecord = z.infer<typeof ReviewRecord>;

import { ConflictError } from "../errors";
import type { ReviewRecord } from "../repos/assignment-review";

type Snapshot = Pick<ReviewRecord, "direction" | "snapshot" | "specRevisionId" | "inventory">;

export function beginReview(info: Snapshot, previous: ReviewRecord | null, ownerRun: string): ReviewRecord {
  const prior = previous?.direction === info.direction ? previous : null;
  if (prior?.status === "unresolved") throw new ConflictError("Unresolved delivery. Record the gap and wait for guidance.");
  const before = new Map(prior?.inventory.map(i => [i.workProductId, i.revisionId]));
  const changedKeys = info.inventory.filter(i => before.get(i.workProductId) !== i.revisionId).map(i => i.key);
  return {
    ...info, ownerRun, status: "reviewing", generation: (previous?.generation ?? 0) + 1,
    corrections: prior?.corrections ?? 0, reads: {},
    ...(prior?.status === "changes" && prior.assessment && { correction: { assessment: prior.assessment, changedKeys } }),
    ...(prior?.corrections && { remainingProductIds: prior.snapshot === info.snapshot ? [] : prior.remainingProductIds ?? [] }),
  };
}

// A correction consumes all named products together. Only the original
// inventory can fund another return. Rewording a finding or adding new items
// cannot keep the assignment alive indefinitely.
export function requestCorrections(review: ReviewRecord, reviewerRun: string, assessment: string, keys?: string[]): ReviewRecord {
  const products = new Map(review.inventory.map(i => [i.key, i.workProductId]));
  const affected = new Set(keys?.map(key => {
    const id = products.get(key);
    if (!id) throw new ConflictError("Unknown review key: " + key);
    return id;
  }));
  const remaining = review.corrections ? review.remainingProductIds ?? [] : [...products.values()];
  const canReturn = !review.corrections || remaining.some(id => affected.has(id));
  return {
    ...review, reviewerRun, assessment, corrections: review.corrections + 1,
    status: canReturn ? "changes" : "unresolved",
    remainingProductIds: affected.size ? remaining.filter(id => !affected.has(id)) : [],
  };
}

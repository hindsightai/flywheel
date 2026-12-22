import type { WorkProductDetail } from "@hindsightai/shared";

export function documentReviewHref(slug: string, review: NonNullable<WorkProductDetail["pendingDocumentReview"]>) {
  const params = new URLSearchParams({ view: "all", item: review.threadId });
  if (review.attemptId) {
    params.set("attempt", review.attemptId);
    params.set("revision", review.revisionId);
  }
  return `/c/${slug}/inbox?${params}`;
}

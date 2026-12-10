import type { DocumentReviewSubmit } from "@hindsight-os/shared";

export type InlineReviewSubmission = Omit<DocumentReviewSubmit, "revisionId" | "attemptId">;
type SubmittedComment = DocumentReviewSubmit["comments"][number];
/** Keep the first selection on the submitted original as the reviewer edits around it. */
export type ReviewComment = SubmittedComment & { original?: ReturnType<typeof anchorPassage> };

export function anchorPassage(text: string, start: number, end: number, source: SubmittedComment["source"]) {
  return {
    quote: text.slice(start, end), start, end, source,
    prefix: text.slice(Math.max(0, start - 48), start), suffix: text.slice(end, end + 48),
  };
}

/** A browser text edit ends at the new caret. Measuring from it disambiguates edits between repeated words. */
export function rebaseComments(comments: ReviewComment[], before: string, after: string, caret: number): ReviewComment[] {
  let suffix = 0;
  while (suffix < after.length - caret && suffix < before.length && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
  let prefix = 0;
  while (prefix < Math.min(before.length, after.length) - suffix && before[prefix] === after[prefix]) prefix++;
  const delta = after.length - before.length;
  return comments.map((comment) => {
    if (comment.detached) return comment;
    const shift = comment.end <= prefix ? 0 : comment.start >= before.length - suffix ? delta : null;
    if (shift === null) return { ...comment, detached: true };
    const original = comment.original ?? (comment.source === "original" ? anchorPassage(before, comment.start, comment.end, "original") : undefined);
    return { ...comment, ...(original ? { original } : {}), ...anchorPassage(after, comment.start + shift, comment.end + shift, "draft") };
  });
}

export function submittedComment({ original, ...comment }: ReviewComment): SubmittedComment {
  return original ? { ...comment, ...original } : comment;
}

export interface ReviewDraft {
  revision: number;
  snapshotKey: string;
  body: string;
  comments: ReviewComment[];
  composer: ReviewComment | null;
  note: string;
  acceptedAnnotationIds: string[];
  submissionId: string;
}

function isComment(value: unknown): value is ReviewComment {
  if (!value || typeof value !== "object") return false;
  const c = value as Partial<ReviewComment>;
  return typeof c.quote === "string" && typeof c.body === "string" && typeof c.prefix === "string" &&
    typeof c.suffix === "string" && Number.isInteger(c.start) && Number.isInteger(c.end) &&
    (c.source === "original" || c.source === "draft");
}

export function readDraft(key: string): ReviewDraft | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  const d: Partial<ReviewDraft> = JSON.parse(raw);
  if (!d || !Number.isInteger(d.revision) || typeof d.snapshotKey !== "string" || typeof d.body !== "string" || typeof d.note !== "string" ||
    typeof d.submissionId !== "string" || !Array.isArray(d.comments) || !d.comments.every(isComment) ||
    (d.composer !== null && !isComment(d.composer)) ||
    !Array.isArray(d.acceptedAnnotationIds) || !d.acceptedAnnotationIds.every(id => typeof id === "string")) return null;
  return d as ReviewDraft;
}

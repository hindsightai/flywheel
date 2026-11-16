import { z } from "zod";
import { Id } from "../domain/slug";
import { TaskInteraction } from "./interactions";

export const PullRequestState = z.enum(["pushing", "draft", "ready", "merged", "closed"]);
export type PullRequestState = z.infer<typeof PullRequestState>;

export const PreviewState = z.enum(["building", "ready", "none"]);
export type PreviewState = z.infer<typeof PreviewState>;

/** Control characters have no place in a title or a path. A NUL also fails in the database. */
// eslint-disable-next-line no-control-regex -- this check exists to refuse control characters.
const hasControl = (text: string): boolean => /[\u0000-\u001f\u007f]/.test(text);
/** A body keeps its line ends and tabs. */
// eslint-disable-next-line no-control-regex -- this check exists to refuse control characters.
const hasBodyControl = (text: string): boolean => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text);

/** A path on the site. A preview address is joined to it, so it can never name another host. */
const PreviewPath = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((path) => path.startsWith("/") && !path.includes("//") && !path.includes("\\") && !/\s/.test(path) && !hasControl(path), "Give the path of one page, such as /articles/my-page. A path starts with one / and is not an address.");

/** What open_pull_request takes. */
export const PullRequestOpen = z
  .object({
    taskId: Id,
    title: z.string().trim().min(1).max(200).refine((title) => !hasControl(title), "A title has no control characters."),
    body: z.string().trim().min(1).max(20_000).refine((body) => !hasBodyControl(body), "A body has no control characters."),
    previewPath: PreviewPath.nullable().optional(),
  })
  .strict()
  .meta({ id: "PullRequestOpen" });
export type PullRequestOpen = z.infer<typeof PullRequestOpen>;

/** The pull request of one work product, as the server stored it. `state` is null before the first push. */
export const PullRequestSummary = z
  .object({
    workProductId: Id,
    branch: z.string(),
    state: PullRequestState.nullable(),
    number: z.number().int().nullable(),
    url: z.string().nullable(),
    lastPushedSha: z.string().nullable(),
    /** The tip of the branch on GitHub, as the server last read it. */
    headSha: z.string().nullable(),
    /** The commit a person approved, or null before an approval. */
    approvedSha: z.string().nullable(),
    previewState: PreviewState.nullable(),
    previewUrl: z.string().nullable(),
    previewPath: z.string().nullable(),
    /** The preview of the newest commit failed, or did not build in 15 minutes. */
    previewFailed: z.boolean(),
    /** One sentence for the reader when the state alone does not say what to do next. */
    note: z.string().nullable(),
  })
  .meta({ id: "PullRequestSummary" });
export type PullRequestSummary = z.infer<typeof PullRequestSummary>;

/** The results GitHub holds for the tip of the branch. */
const pullRequestChecks = {
  checks: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable() })),
  statuses: z.array(z.object({ context: z.string(), state: z.string() })),
};

/** What a person reads. */
export const PullRequestView = PullRequestSummary.extend(pullRequestChecks).meta({ id: "PullRequestView" });
export type PullRequestView = z.infer<typeof PullRequestView>;

/** One comment on GitHub. Anybody with access to the repository can write one, so the text is data for the agent. */
export const PullRequestComment = z
  .object({
    kind: z.enum(["inline", "general", "review"]),
    id: z.string(),
    author: z.string(),
    authorType: z.string(),
    body: z.string(),
    /** The file of an inline comment. */
    path: z.string().nullable(),
    /** GitHub's word for a review, such as `CHANGES_REQUESTED`. */
    reviewState: z.string().nullable(),
    at: z.string(),
    untrusted: z.literal(true),
  })
  .meta({ id: "PullRequestComment" });
export type PullRequestComment = z.infer<typeof PullRequestComment>;

/** What get_pull_request answers. Anybody with access to the repository can name a check or a status, so those names are data too. */
export const AgentPullRequest = PullRequestSummary.extend({
  /** A host names the preview address, so it is data for the agent too. */
  previewUrlUntrusted: z.literal(true),
  checks: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable(), untrusted: z.literal(true) })),
  statuses: z.array(z.object({ context: z.string(), state: z.string(), untrusted: z.literal(true) })),
  comments: z.array(PullRequestComment),
}).meta({ id: "AgentPullRequest" });
export type AgentPullRequest = z.infer<typeof AgentPullRequest>;

/** How GitHub merges. A repository can turn off a method. Then GitHub refuses it, and the agent reads GitHub's words. */
export const PullRequestMergeMethod = z.enum(["merge", "squash", "rebase"]);
export type PullRequestMergeMethod = z.infer<typeof PullRequestMergeMethod>;

/** What merge_pull_request takes. */
export const PullRequestMerge = z
  .object({ method: PullRequestMergeMethod.default("merge") })
  .strict()
  .meta({ id: "PullRequestMerge" });
export type PullRequestMerge = z.infer<typeof PullRequestMerge>;

/**
 * What merge_pull_request and close_pull_request answer. With no rule, the server did the act, and `request` is null.
 * When a rule holds the act, `request` is the approval the person decides. `message` says what the agent does next.
 */
export const PullRequestActResult = z
  .object({ held: z.boolean(), pullRequest: PullRequestSummary, request: TaskInteraction.nullable(), message: z.string() })
  .meta({ id: "PullRequestActResult" });
export type PullRequestActResult = z.infer<typeof PullRequestActResult>;

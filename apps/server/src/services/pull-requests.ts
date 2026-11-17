import { and, asc, eq, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { agents, chatEndpoints, newId, pipelineStages, pullRequests, repositories, taskInteractions, tasks, workProducts, type Database, type Executor } from "@hindsight-os/db";
import { SYSTEM_ACTOR, type Actor, type AgentPullRequest, type ApprovePayload, type PullRequestActResult, type PullRequestComment, type PullRequestMerge, type PullRequestOpen, type PullRequestState, type PullRequestSummary, type PullRequestView, type SourceTrust, type TaskInteraction } from "@hindsight-os/shared";
import { DomainError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { mergeMarks } from "../repos/runs";
import { listHoldingRules, type RuleRow } from "../repos/rules";
import type { InteractionService } from "./interactions";
import { pullActHold, strictestOf } from "./rule-holds";
import { findOpenApproveForTaskEffect, toTaskInteraction } from "../repos/interactions";
import { findTask, type TaskRow } from "../repos/tasks";
import { findWorkProduct } from "../repos/work-products";
import { PULL_REQUEST_WAIT, type WorkProductService } from "./work-products";
import { githubPersonOf, isGithubBot } from "./chat-inbound";
import { NothingToPublish, PublishConflict, PushRejected, WorkflowChangeRefused, publishBranch } from "./code-publish";
import { branchOf, CloneOfOtherRepository, MirrorMismatch, readyClone, removeClone, type RepositoryRef } from "./code-workspaces";
import { runGit } from "./git-run";
import type { EnvironmentService } from "./environments";
import { GithubApiError, githubCredentialRejected, type GithubAppIdentity, type GithubCheckRun, type GithubClient, type GithubCommitStatus, type GithubPullRequest } from "./github";
import type { SecretsService } from "./secrets";
import type { TaskService } from "./tasks";
import { EXTERNAL_BODY_NOTE } from "./trust";
import type { WakeService } from "./wakes";

type RepositoryRow = typeof repositories.$inferSelect;
type PullRequestRow = typeof pullRequests.$inferSelect;
/** The open task that holds a work product's clone. */
type EngineerTask = TaskRow & { assigneeId: string };
/** What the poll needs of the App's channel. */
type EndpointFilter = { id: string; companyId: string; botExternalId: string | null };
/** Part C3: the act a held merge carries on its request. */
export type HeldMerge = Extract<NonNullable<ApprovePayload["effect"]>, { kind: "merge_pull_request" }>;
/** Part C3: the act a held close carries on its request. */
export type HeldClose = Extract<NonNullable<ApprovePayload["effect"]>, { kind: "close_pull_request" }>;

/** How long a tool call waits for a push. After this the tool answers "pushing", and the work goes on. */
const OPEN_WAIT_MS = 30_000;
const READ_CACHE_MS = 30_000;
const MINUTE_MS = 60_000;
/** A little under the minute, because a tick does not fall on the exact second. */
const BUILDING_POLL_MS = MINUTE_MS - 5_000;
const SETTLED_POLL_MS = 5 * MINUTE_MS - 5_000;
const PREVIEW_LIMIT_MS = 15 * MINUTE_MS;
/** A phase runs inside the scheduler's tick, so one tick reads few pull requests. The next tick takes the rest. */
const POLL_BATCH = 20;
/** A tick stops starting new reads after this. Each GitHub call has its own limit of 15 seconds. */
const POLL_BUDGET_MS = 30_000;
const FAILED_CHECK_WAKES = 3;
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure", "action_required"]);
const FAILED_STATUSES = new Set(["failure", "error"]);
const FAILED_DEPLOYMENTS = new Set(["failure", "error"]);
const COMMENT_MAX = 20_000;
const PREVIEW_ADDRESS_MAX = 2_000;
/** A closed pull request can open again or merge. The poll reads it this often, and stops 30 days after the close. */
const CLOSED_POLL_MS = 30 * MINUTE_MS;
const CLOSED_READ_DAYS_MS = 30 * 24 * 60 * MINUTE_MS;
/** A row in `pushing` this old has no live push on any server. A push has a git timeout of 5 minutes for each step. */
const PUSH_LEASE_MS = 15 * MINUTE_MS;
/** After this many 404 answers in a row, the task says so once. */
const MISSING_READS_TOLD = 3;
const COMMENTS_FOR_AGENT = 100;
/** A host can name any environment for a commit. A production address is the live site, so a person must not approve on it. */
const PRODUCTION = /\bprod(uction)?\b/i;

export interface PullRequestServiceDeps {
  db: Database;
  log: Logger;
  github: GithubClient;
  secrets: Pick<SecretsService, "readValue">;
  environments: Pick<EnvironmentService, "resolveEnvironment">;
  wakes: Pick<WakeService, "enqueue">;
  /** Puts a failed push on the task, for an agent that left before it failed. */
  comments?: Pick<TaskService, "addComment" | "addCommentInTx">;
  /** The poll moves a work product on a merge and on a close. */
  workProducts?: Pick<WorkProductService, "moveByServer" | "sendBackFromPullRequest" | "sitsInServerStage" | "leadsToServerStage" | "backToPreview">;
  /** Part C3: a rule that holds a merge or a close opens an approval through this. */
  requests?: Pick<InteractionService, "requestApprovalWithin" | "refreshApprovalWithin">;
  instanceDir: string | undefined;
  repositoryUrl?: (repository: { owner: string; name: string }) => string;
  openWaitMs?: number;
  /** How long an agent's read of GitHub stays good. Each read costs about six tokens, so a loop must not reach GitHub each time. */
  readCacheMs?: number;
}

/** What one read of GitHub holds. */
interface LiveRead {
  checks: GithubCheckRun[];
  statuses: GithubCommitStatus[];
  comments: PullRequestComment[];
  state: PullRequestState | null;
  note: string | null;
}

/** The sentences an agent can act on. Each one says what to do next. */
const say = {
  noRepository: "This task has no repository.",
  noWorkProduct: "This task has no work product. Ask the lead to put it on one.",
  notAssigned: "Only the agent assigned to this task can open its pull request.",
  noCodeAccess: "You cannot change code, so you cannot open a pull request. Hand this task to the agent that can change code.",
  otherTask: "Your run works on another task. Open the pull request from that task.",
  notLocal: "Coding work runs on the local environment for now.",
  noClone: "This task has no clone. An agent that can change code gets one when its run starts.",
  merged: "This pull request is merged. Ask the lead for a new work product to change more.",
  closedAsIs: "This pull request is closed. A new commit opens a new one, so make one only when the work asks for it.",
  taskClosed: "This task is closed. Work on the task that is open now.",
  otherRepository: "This work product's pull request is on another repository, and this task names a different one. Block the task and ask a person to check it.",
  otherClone: "This work product's clone holds another repository, and this task names a different one. Block the task and ask a person to check it.",
  callAgain: "Another push of this work product is still running. Call again when this push ends.",
  notYourTask: "Only the agent assigned to this task, or a run on this task, can read its pull request.",
  nothing: "Commit your change first.",
  conflict: "Someone changed this branch. Fetch it, put your commits on top and try again.",
  workflow: "GitHub refuses a change under .github/workflows/ from this App. Take that change out of your commits, or ask a person to make it.",
  rejected: "GitHub refused the push. A rule on the repository may stop this branch. Block the task and ask a person to read the rule.",
  noApp: "The GitHub App for this repository has no access. Block the task and ask a person to check the App on GitHub.",
  unreachable: "The server could not read the clone or reach the repository. Try again in a few minutes. If it fails again, block the task and say so.",
  notOpened: "Your commits are on the branch, and GitHub did not open the pull request. Call open_pull_request again in a few minutes.",
  pushing: "The push is still running. Read the result with get_pull_request.",
  stopped: "The last push did not finish. Call open_pull_request again.",
  none: "This task has no pull request yet.",
  stale: "GitHub did not answer, so the checks and comments are empty. Read again in a few minutes.",
  previewReady: "The preview of your newest commit is ready. Mark your task done. When a rule holds the preview, the person gets the approval.",
  previewNone: "This repository records no preview. Mark your task done. When a rule holds the preview, the person reads the pull request.",
  previewFailed: "The preview of your newest commit did not build. Read the checks with get_pull_request, then fix it or block the task. The work cannot move on until it builds.",
  previewOtherHost: "The host of the newest preview is not the host of the earlier previews, so the server does not show it. Block the task and ask a person to check the repository's deployments.",
  goneOnGithub: "GitHub answers that this pull request does not exist. Block the task and ask a person to check the repository and the App on GitHub.",
  otherBase: "A person merged this pull request into another branch, so the work product did not publish. A person decides what comes next.",
  mergedResolution: "A person merged the pull request.",
  closedNote: "A person closed the pull request with no merge.",
  notAssignedToMerge: "Only the agent assigned to this task can merge or close its pull request.",
  noPullRequest: "This work has no pull request. Commit your change and call open_pull_request first.",
  closedAlready: "This pull request is closed. Nothing is left to merge.",
  previewFirst: (rule: string) => `The merge waits for the approval of the preview. The rule says: ${rule} Mark your task done to ask the person. Merge after the approval.`,
  mergeHeld: (rule: string) => `The merge waits for a person. The rule says: ${rule} You are woken when the person decides. Do not block the task for it. Go on with your other work.`,
  closeHeld: (rule: string) => `The close waits for a person. The rule says: ${rule} You are woken when the person decides. Do not block the task for it. Go on with your other work.`,
  closedNow: "GitHub closed the pull request with no merge, and the server sent the work product back. End your run.",
  mergedNow: "GitHub merged the pull request, and the server moved the work product on. End your run.",
  engineerMerged: "The engineer merged the pull request.",
  engineerClosed: "The engineer closed the pull request with no merge.",
  personApprovedMerge: "A person approved the merge. The engineer merged the pull request.",
  personApprovedClose: "A person approved the close. The engineer closed the pull request with no merge.",
  ruleReleasedMerge: "A rule change released the merge. The engineer merged the pull request.",
  ruleReleasedClose: "A rule change released the close. The engineer closed the pull request with no merge.",
  commitAfterApproval: "A commit came after the person approved the preview. Open a new preview.",
  otherPullMerge: "This work has another pull request now, so the merge did not happen. The engineer asks again.",
  otherPullClose: "This work has another pull request now, so the close did not happen. The engineer asks again.",
  githubRefused: (act: string, words: string | null) => `GitHub refused the ${act}.${words ? ` GitHub says: ${words}` : ""} The work product stays where it is. Fix what GitHub names, or block the task and ask a person.`,
  checksFailed: (names: string) => `A check failed on the newest commit: ${names}. Read the checks with get_pull_request, then commit a fix and call open_pull_request.`,
};

/** Text from GitHub. A NUL fails in the database, and GitHub puts no limit on the length that suits a task comment. */
const fromGithub = (text: string): string => text.replaceAll("\u0000", "").slice(0, COMMENT_MAX);

/**
 * A preview becomes a link in a person's browser, and any person with access to the repository can post its address. So it must
 * be a plain web address: no sign-in part, which can show one host and open another, and no space or control character, which
 * can carry words. What goes on is the parsed form.
 */
export const webAddress = (url: string | null): string | null => {
  // eslint-disable-next-line no-control-regex -- this check exists to refuse control characters.
  if (!url || url.length > PREVIEW_ADDRESS_MAX || /[\u0000-\u0020\u007f]/.test(url)) return null;
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) return null;
    return parsed.href.length > PREVIEW_ADDRESS_MAX ? null : parsed.href;
  } catch {
    return null;
  }
};

/**
 * The domain of a preview host. A host makes a new name for each commit on one domain, so one exact name cannot be the rule.
 * The first accepted domain is stored on the repository, and the settings page shows it. A numeric address counts whole.
 */
export const previewDomainOf = (href: string): string => {
  const { hostname } = new URL(href);
  return /^[\d.]+$/.test(hostname) || hostname.startsWith("[") ? hostname : hostname.split(".").slice(-2).join(".");
};

/** The stamp on text from GitHub. `bodyForAgent` puts a sentence before it that says it is data. */
const externalTo = (agentId: string): SourceTrust => ({ state: "external", sourceAgentId: agentId, sourceRunId: null, promotedBy: null, promotedAt: null });

/** GitHub's ids are numbers that outgrow a double, and text sorts 100 before 99. */
const isNewer = (id: string, seen: string | undefined): boolean => seen === undefined || BigInt(id) > BigInt(seen);

/** A comment from GitHub, in one shape. */
interface GithubText {
  kind: "inline" | "general" | "review";
  id: string;
  login: string;
  authorId: string;
  authorType: string;
  body: string;
  /** The words a person sees at the top of the task comment. */
  heading: string;
  /** A request for changes needs an answer, also with no words. */
  counts: boolean;
}

const refusal = (sentence: string): DomainError => new DomainError("validation_failed", 422, sentence);
const unavailable = (sentence: string): DomainError => new DomainError("github_unavailable", 502, sentence);

/** Turns a failure into its sentence. The message of a git error can echo a URL, so no original text goes through. */
function refusalOf(err: unknown, pushed: boolean): DomainError {
  if (err instanceof DomainError) return err;
  if (err instanceof NothingToPublish) return refusal(say.nothing);
  if (err instanceof PublishConflict) return new ConflictError(say.conflict);
  if (err instanceof WorkflowChangeRefused) return refusal(say.workflow);
  if (err instanceof PushRejected) return refusal(say.rejected);
  if (githubCredentialRejected(err)) return refusal(say.noApp);
  return unavailable(pushed ? say.notOpened : say.unreachable);
}

/** Why a clone could not be prepared, for the run's record. No original text goes through, for the same reason. */
export function prepareFailure(err: unknown): string {
  if (err instanceof CloneOfOtherRepository) return say.otherClone;
  if (err instanceof MirrorMismatch) return "The mirror of the repository moved during the prepare. The run tries again.";
  if (err instanceof DomainError && err.message === say.noApp) return "The GitHub App for this repository has no access. A person must check the App on GitHub.";
  if (githubCredentialRejected(err)) return "GitHub refused the App for this repository. A person must check the App on GitHub.";
  return "The server could not reach the repository or prepare its clone.";
}

const stateOf = (pull: GithubPullRequest): PullRequestState => (pull.merged ? "merged" : pull.state === "closed" ? "closed" : pull.draft ? "draft" : "ready");

const summaryOf = (workProductId: string, row: PullRequestRow | null, note: string | null): PullRequestSummary => ({
  workProductId,
  branch: branchOf(workProductId),
  state: (row?.state as PullRequestState | undefined) ?? null,
  number: row?.number ?? null,
  url: row?.url ?? null,
  lastPushedSha: row?.lastPushedSha ?? null,
  headSha: row?.headSha ?? null,
  approvedSha: row?.approvedSha ?? null,
  previewState: (row?.previewState as PullRequestSummary["previewState"] | undefined) ?? null,
  previewUrl: row?.previewUrl ?? null,
  previewPath: row?.previewPath ?? null,
  previewFailed: row !== null && row.previewNoticeSha !== null && row.previewNoticeSha === row.headSha,
  note,
});

/**
 * A work product's pull request. The server pushes and calls GitHub for the agent, so the agent never holds a token.
 *
 * The token lives in one call's local variables. It goes to `publishBranch` and to nothing else. Nothing here logs an
 * error's text, because the text of a git error can hold a URL.
 */
export function createPullRequestService(deps: PullRequestServiceDeps) {
  const { db, log, github } = deps;
  const repositoryUrl = deps.repositoryUrl ?? ((repository) => `https://github.com/${repository.owner}/${repository.name}.git`);
  const openWaitMs = deps.openWaitMs ?? OPEN_WAIT_MS;
  /** The push of each work product that runs now. One server runs one push of a work product at a time. */
  const running = new Map<string, Promise<PullRequestSummary>>();
  /** The last good read of GitHub for each work product. A push or a wake drops it. */
  const liveReads = new Map<string, { at: number; live: LiveRead }>();
  const readCacheMs = deps.readCacheMs ?? READ_CACHE_MS;
  /** When GitHub lets this server read a repository again, after a rate limit. */
  const pausedUntil = new Map<string, number>();

  const findRow = async (companyId: string, workProductId: string): Promise<PullRequestRow | null> => {
    const [row] = await db
      .select()
      .from(pullRequests)
      .where(and(eq(pullRequests.companyId, companyId), eq(pullRequests.workProductId, workProductId)));
    return row ?? null;
  };

  const write = async (id: string, changes: Partial<typeof pullRequests.$inferInsert>): Promise<void> => {
    await db
      .update(pullRequests)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(pullRequests.id, id));
  };

  async function repositoryOf(companyId: string, repositoryId: string): Promise<RepositoryRow> {
    const [row] = await db
      .select()
      .from(repositories)
      .where(and(eq(repositories.companyId, companyId), eq(repositories.id, repositoryId)));
    if (!row) throw refusal(say.noRepository);
    return row;
  }

  /** The endpoint holds the App's key. The key never leaves this service. */
  async function appOf(repository: RepositoryRow): Promise<GithubAppIdentity> {
    const [endpoint] = await db
      .select()
      .from(chatEndpoints)
      .where(and(eq(chatEndpoints.companyId, repository.companyId), eq(chatEndpoints.id, repository.endpointId)));
    const privateKey = endpoint?.appPrivateKeySecretKey ? await deps.secrets.readValue(repository.companyId, endpoint.appPrivateKeySecretKey) : null;
    if (!endpoint?.providerAppId || !privateKey) throw refusal(say.noApp);
    return { appId: endpoint.providerAppId, privateKey };
  }

  const refOf = (repository: RepositoryRow): RepositoryRef => ({ owner: repository.owner, name: repository.name, defaultBranch: repository.defaultBranch, url: repositoryUrl(repository) });

  const callOf = (repository: RepositoryRow, app: GithubAppIdentity) => ({ app, installationId: repository.installationId, owner: repository.owner, repo: repository.name });

  async function createOrFind(repository: RepositoryRow, app: GithubAppIdentity, branch: string, input: Pick<PullRequestOpen, "title" | "body">): Promise<GithubPullRequest> {
    const call = callOf(repository, app);
    try {
      return await github.createPullRequest({ ...call, head: branch, base: repository.defaultBranch, title: input.title, body: input.body });
    } catch (err) {
      // GitHub answers 422 when this branch already has an open pull request. An earlier create may have lost its answer.
      if (!(err instanceof GithubApiError) || err.status !== 422) throw err;
      const found = await github.findOpenPullRequest({ ...call, head: branch });
      if (!found) throw err;
      return github.updatePullRequest({ ...call, pullNumber: found.number, title: input.title, body: input.body });
    }
  }

  async function pushAndOpen(row: PullRequestRow, prior: PullRequestState, repository: RepositoryRow, clone: string, input: PullRequestOpen, caller: { left: boolean }): Promise<PullRequestSummary> {
    const { companyId, workProductId } = row;
    let pushed = false;
    let restore = prior;
    try {
      const app = await appOf(repository);
      const call = callOf(repository, app);
      // The stored row can be old, because a person works on GitHub. A merged pull request takes no more commits, and a person's close holds.
      if (row.number !== null) {
        const live = await github.getPullRequest({ ...call, pullNumber: row.number });
        if (live.merged) {
          restore = "merged";
          throw new ConflictError(say.merged);
        }
        if (live.state === "closed" || prior === "closed") {
          const head = (await runGit(["rev-parse", "HEAD"], { cwd: clone })).stdout.trim();
          if (head === row.lastPushedSha) throw new ConflictError(say.closedAsIs);
        }
      }
      const token = await github.mintRepositoryToken({ app, installationId: repository.installationId, repo: repository.name });
      const { sha, branch, foreignTipSha } = await publishBranch({ instanceDir: deps.instanceDir, companyId, workProductId, repo: clone, repository: refOf(repository), lastPushedSha: row.lastPushedSha, foreignTipSha: row.foreignTipSha, token });
      pushed = true;
      // Before GitHub is called again, so a failed call does not lose the commit. A new commit also ends the old preview, so a person never sees the old page.
      await write(row.id, { lastPushedSha: sha, headSha: sha, foreignTipSha, ...(input.previewPath ? { previewPath: input.previewPath } : {}), ...(sha === row.lastPushedSha ? {} : { previewState: "building" as const, previewUrl: null, previewBuildingSince: new Date(), previewNoticeSha: null, failedCheckWakes: 0, failedCheckKey: null }) });
      // A function can go during a long push. Its row goes with it, and a new pull request would then have no owner.
      if (!(await findRow(companyId, workProductId))) throw refusal(say.noWorkProduct);
      let pull = row.number !== null && prior !== "closed" ? await github.updatePullRequest({ ...call, pullNumber: row.number, title: input.title, body: input.body }) : null;
      // A pull request a person closed stays closed. The new push gets a new pull request, and the old comments no longer count.
      const fresh = !pull || (pull.state === "closed" && !pull.merged);
      if (fresh) pull = await createOrFind(repository, app, branch, input);
      await write(row.id, { state: stateOf(pull!), number: pull!.number, url: pull!.url, lastFailure: null, ...(fresh ? { lastCommentIds: {}, failedCheckWakes: 0, failedCheckKey: null } : {}) });
      liveReads.delete(workProductId);
      log.info("a pull request was opened or updated", { companyId, workProductId, number: pull!.number });
      return summaryOf(workProductId, await findRow(companyId, workProductId), null);
    } catch (err) {
      const answer = refusalOf(err, pushed);
      log.warn("a pull request call failed", { companyId, workProductId, code: answer.code, kind: err instanceof Error ? err.constructor.name : "unknown", ...(err instanceof GithubApiError ? { status: err.status } : {}) });
      const now = await findRow(companyId, workProductId);
      // A row with no commit and no number holds nothing, so a failed first try leaves none. An agent that left must still read the failure, so that row stays.
      if (now && now.number === null && now.lastPushedSha === null && !caller.left) await db.delete(pullRequests).where(eq(pullRequests.id, now.id));
      else if (now) await write(now.id, { state: restore, lastFailure: answer.message });
      throw answer;
    }
  }

  /** The note for a reader. A push that runs now, a failed push, and a push a restart stopped each say so. */
  function noteOf(workProductId: string, row: PullRequestRow | null): string | null {
    if (running.has(workProductId)) return say.pushing;
    if (!row) return say.none;
    if (row.lastFailure) return row.lastFailure;
    if (row.state !== "pushing") return null;
    return row.lastPushedSha && row.number === null ? say.notOpened : say.stopped;
  }

  /** Reads GitHub. A failed call leaves the stored row and empty lists, with a note that says so. */
  async function liveOf(row: PullRequestRow | null, withComments: boolean): Promise<LiveRead> {
    const fresh = row && withComments ? liveReads.get(row.workProductId) : undefined;
    if (fresh && Date.now() - fresh.at < readCacheMs) return fresh.live;
    const live = await readLive(row, withComments);
    if (row && withComments && live.note === null && row.number !== null) liveReads.set(row.workProductId, { at: Date.now(), live });
    return live;
  }

  async function readLive(row: PullRequestRow | null, withComments: boolean): Promise<LiveRead> {
    const empty: LiveRead = { checks: [], statuses: [], comments: [], state: (row?.state as PullRequestState | undefined) ?? null, note: null };
    if (!row || row.number === null) return empty;
    try {
      const repository = await repositoryOf(row.companyId, row.repositoryId);
      const call = callOf(repository, await appOf(repository));
      const pullNumber = row.number;
      const pull = await github.getPullRequest({ ...call, pullNumber });
      const [checks, statuses] = await Promise.all([github.listCheckRuns({ ...call, sha: pull.headSha }), github.listCommitStatuses({ ...call, sha: pull.headSha })]);
      const comments: PullRequestComment[] = [];
      if (withComments) {
        const [endpoint] = await db.select({ id: chatEndpoints.id, companyId: chatEndpoints.companyId, botExternalId: chatEndpoints.botExternalId }).from(chatEndpoints).where(eq(chatEndpoints.id, repository.endpointId));
        const [inline, general, reviews] = await Promise.all([github.listReviewComments({ ...call, pullNumber }), github.listIssueComments({ ...call, pullNumber }), github.listPullRequestReviews({ ...call, pullNumber })]);
        const all: Omit<PullRequestComment, "untrusted">[] = [
          ...inline.map((c) => ({ kind: "inline" as const, id: c.id, author: c.authorLogin, authorId: c.authorId, authorType: c.authorType, body: c.body, path: c.path, reviewState: null, at: c.createdAt })),
          ...general.map((c) => ({ kind: "general" as const, id: c.id, author: c.authorLogin, authorId: c.authorId, authorType: c.authorType, body: c.body, path: null, reviewState: null, at: c.createdAt })),
          ...reviews.map((c) => ({ kind: "review" as const, id: c.id, author: c.authorLogin, authorId: c.authorId, authorType: c.authorType, body: c.body, path: null, reviewState: c.state, at: c.submittedAt })),
        ].sort((x, y) => (x.at < y.at ? 1 : -1));
        // The same filter as a wake: a bot's or a stranger's words do not reach this agent through a read.
        const linked = new Map<string, boolean>();
        for (const comment of all) {
          if (comments.length >= COMMENTS_FOR_AGENT) break;
          const { authorId, ...shown } = comment as typeof comment & { authorId: string };
          if (!endpoint || isGithubBot(endpoint, { login: comment.author, type: comment.authorType })) continue;
          if (!linked.has(authorId)) linked.set(authorId, Boolean((await db.transaction((tx) => githubPersonOf(tx, endpoint, { providerAccountId: repository.installationId, externalId: authorId, login: comment.author }))).userId));
          if (linked.get(authorId)) comments.push({ ...shown, body: fromGithub(`${EXTERNAL_BODY_NOTE}\n\n${comment.body}`), untrusted: true });
        }
      }
      return { checks, statuses, comments, state: row.state === "pushing" ? ("pushing" as const) : stateOf(pull), note: null };
    } catch (err) {
      log.warn("a pull request read failed", { companyId: row.companyId, workProductId: row.workProductId, kind: err instanceof Error ? err.constructor.name : "unknown", ...(err instanceof GithubApiError ? { status: err.status } : {}) });
      return { ...empty, note: say.stale };
    }
  }

  /** A push failed with nobody on the call. The sentence goes on the task, and a wake brings that comment to the agent. */
  async function tellOfFailure(companyId: string, taskId: string, agentId: string, sentence: string): Promise<void> {
    try {
      const comment = deps.comments ? await deps.comments.addComment(companyId, taskId, { body: sentence }, SYSTEM_ACTOR, { silent: true }) : null;
      await deps.wakes.enqueue(null, { companyId, agentId, taskId, reason: "commented", detail: `push_failed:${newId()}`, requestedBy: null, payload: comment ? { commentIds: [comment.id] } : {} });
    } catch (err) {
      log.warn("a failed push reached nobody", { companyId, taskId, kind: err instanceof Error ? err.constructor.name : "unknown" });
    }
  }

  /**
   * The open task that holds this work product's clone. A task that waits on the pull request is one, and a task that
   * waits on a person's approval is one too: a comment there can start a new commit.
   */
  async function engineerTaskOf(executor: Executor, companyId: string, workProductId: string): Promise<EngineerTask | null> {
    const open = await executor
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId), isNotNull(tasks.repositoryId), notInArray(tasks.status, ["done", "cancelled"])));
    const held = open.filter((candidate) => candidate.assigneeKind === "agent" && candidate.assigneeId) as EngineerTask[];
    return held.find((candidate) => candidate.waitingOn) ?? held[0] ?? null;
  }

  /**
   * Wakes the agent whose task waits on the pull request, or on a person's answer on that pull request. Answers whether a wake
   * went in. `commentIds` puts a comment in the prompt, and `detail` names the event, so the same event wakes the agent once.
   */
  async function wakeWaitingTask(companyId: string, workProductId: string, event: { detail: string; commentIds?: string[] }): Promise<boolean> {
    // The event changed what GitHub holds, so the agent's next read must reach GitHub.
    liveReads.delete(workProductId);
    const task = await engineerTaskOf(db, companyId, workProductId);
    if (!task || (!task.waitingOn && task.status !== "in_review")) return false;
    const outcome = await deps.wakes.enqueue(null, { companyId, agentId: task.assigneeId, taskId: task.id, reason: "commented", detail: event.detail, requestedBy: null, payload: event.commentIds ? { commentIds: event.commentIds } : {} });
    return outcome.kind !== "refused" && outcome.kind !== "duplicate";
  }

  /**
   * The poll tells the engineer about an event, on the caller's transaction. The caller's write is on the same transaction, so
   * a failure repeats the write and the sentence together on the next poll. `detail` names the event, so it wakes the agent once.
   */
  async function tellWithin(tx: Executor, row: PullRequestRow, task: EngineerTask | null, sentence: string, detail: string, options: { outsideText?: boolean } = {}): Promise<void> {
    if (!task || !deps.comments) return;
    const comment = await deps.comments.addCommentInTx(tx, row.companyId, task.id, { body: sentence }, SYSTEM_ACTOR, options.outsideText ? { sourceTrust: externalTo(task.assigneeId) } : { silent: true });
    if (task.waitingOn || task.status === "in_review") await deps.wakes.enqueue(tx, { companyId: row.companyId, agentId: task.assigneeId, taskId: task.id, reason: "commented", detail, requestedBy: null, payload: { commentIds: [comment.id] } });
  }

  /** Each comment on GitHub in one shape. All of it is text from outside, so it reaches a task only through `takeInComments`. */
  async function readComments(call: ReturnType<typeof callOf>, pullNumber: number): Promise<GithubText[]> {
    const [inline, general, reviews] = await Promise.all([github.listReviewComments({ ...call, pullNumber }), github.listIssueComments({ ...call, pullNumber }), github.listPullRequestReviews({ ...call, pullNumber })]);
    const shape = (kind: GithubText["kind"], c: { id: string; authorLogin: string; authorId: string; authorType: string; body: string }, heading: string, counts: boolean): GithubText => ({ kind, id: c.id, login: c.authorLogin, authorId: c.authorId, authorType: c.authorType, body: c.body, heading, counts });
    return [
      ...inline.map((c) => shape("inline", c, `${c.authorLogin} commented on ${c.path} on GitHub:`, true)),
      ...general.map((c) => shape("general", c, `${c.authorLogin} commented on the pull request on GitHub:`, true)),
      ...reviews.map((c) => shape("review", c, `${c.authorLogin} reviewed the pull request on GitHub (${c.state}):`, c.body.trim() !== "" || c.state === "CHANGES_REQUESTED")),
    ];
  }

  /**
   * Puts new comments of linked people on the engineer's task, and wakes the engineer once for all of them.
   *
   * This agent has a shell with network, so a comment is an input to it. So no bot and no person without a link wakes it, also
   * on a channel that lets unlinked people in. The comments, the record of what the poll read and the wake are one
   * transaction, so a failure repeats all three on the next poll and never one twice.
   */
  async function takeInComments(row: PullRequestRow, endpoint: EndpointFilter, providerAccountId: string, all: GithubText[]): Promise<void> {
    const seen = row.lastCommentIds;
    const fresh = all.filter((comment) => isNewer(comment.id, seen[comment.kind]));
    if (fresh.length === 0) return;
    const newest = { ...seen };
    for (const comment of fresh) if (isNewer(comment.id, newest[comment.kind])) newest[comment.kind] = comment.id;
    const wokenBy = await db.transaction(async (tx) => {
      const task = await engineerTaskOf(tx, row.companyId, row.workProductId);
      // With no task to hold them, the comments stay unread. The next engineer task on this work product gets them.
      if (!task || !deps.comments) return 0;
      const written: string[] = [];
      // Oldest first, so the task reads in the order people wrote.
      for (const comment of fresh.sort((x, y) => (BigInt(x.id) < BigInt(y.id) ? -1 : 1))) {
        if (!comment.counts || isGithubBot(endpoint, { login: comment.login, type: comment.authorType })) continue;
        const { userId } = await githubPersonOf(tx, endpoint, { providerAccountId, externalId: comment.authorId, login: comment.login });
        if (!userId) continue;
        const body = fromGithub(`${comment.heading}\n\n${comment.body}`);
        const made = await deps.comments.addCommentInTx(tx, row.companyId, task.id, { body }, { kind: "user", id: userId }, { sourceTrust: externalTo(task.assigneeId) });
        written.push(made.id);
      }
      await tx.update(pullRequests).set({ lastCommentIds: newest, updatedAt: new Date() }).where(eq(pullRequests.id, row.id));
      if (written.length > 0) await deps.wakes.enqueue(tx, { companyId: row.companyId, agentId: task.assigneeId, taskId: task.id, reason: "commented", detail: `pull_comment:${row.id}:${written.at(-1)}`, requestedBy: null, payload: { commentIds: written } });
      return written.length;
    });
    if (wokenBy > 0) liveReads.delete(row.workProductId);
  }

  /** The newest words of a linked person, for a close. A close with no such words has only the server's sentence. */
  async function lastPersonWords(endpoint: EndpointFilter, providerAccountId: string, all: GithubText[]): Promise<{ body: string; userId: string } | null> {
    const newestFirst = all.filter((comment) => comment.body.trim() !== "" && !isGithubBot(endpoint, { login: comment.login, type: comment.authorType })).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? 1 : -1));
    for (const comment of newestFirst) {
      const { userId } = await db.transaction((tx) => githubPersonOf(tx, endpoint, { providerAccountId, externalId: comment.authorId, login: comment.login }));
      if (userId) return { body: fromGithub(`${comment.heading}\n\n${comment.body}`), userId };
    }
    return null;
  }

  async function dropClone(companyId: string, workProductId: string): Promise<void> {
    await removeClone({ instanceDir: deps.instanceDir, companyId, workProductId });
  }

  /**
   * The task an agent acts on through a pull request tool. The agent holds the task, can change code, and its run is on it.
   * The same check guards open_pull_request, merge_pull_request and close_pull_request.
   */
  async function ownTaskOf(agent: { companyId: string; agentId: string; taskId: string | null }, taskId: string, notAssigned: string): Promise<TaskRow & { workProductId: string; repositoryId: string }> {
    const task = await findTask(db, agent.companyId, taskId);
    if (!task) throw new NotFoundError("Task not found", { taskId });
    if (task.status === "done" || task.status === "cancelled") throw refusal(say.taskClosed);
    if (task.assigneeKind !== "agent" || task.assigneeId !== agent.agentId) throw new ForbiddenError(notAssigned);
    const [holder] = await db
      .select({ harness: agents.harness })
      .from(agents)
      .where(and(eq(agents.companyId, agent.companyId), eq(agents.id, agent.agentId)));
    // A draft can carry an instruction, so an agent with no code access must not reach the push through this tool.
    if (holder?.harness?.config.codeAccess !== true) throw new ForbiddenError(say.noCodeAccess);
    if (agent.taskId !== task.id) throw new ForbiddenError(say.otherTask);
    if (!task.repositoryId) throw refusal(say.noRepository);
    if (!task.workProductId) throw refusal(say.noWorkProduct);
    return task as TaskRow & { workProductId: string; repositoryId: string };
  }

  /** A pull request that can still merge or close. A merged or closed one says so. */
  async function openRowOf(companyId: string, workProductId: string): Promise<PullRequestRow & { number: number }> {
    const row = await findRow(companyId, workProductId);
    if (!row || row.number === null) throw refusal(say.noPullRequest);
    if (row.state === "merged") throw new ConflictError(say.merged);
    if (row.state === "closed") throw refusal(say.closedAlready);
    if (running.has(workProductId)) throw refusal(say.callAgain);
    return row as PullRequestRow & { number: number };
  }

  /**
   * GitHub's refusal of a merge or a close, with GitHub's words. A GitHub that does not answer is not a refusal. A 401, 403 or
   * 404 means the App cannot reach the pull request, so it gets the App sentence.
   */
  function refusalFromGithub(err: unknown, act: string): unknown {
    if (!(err instanceof GithubApiError)) return err;
    if (err.status >= 500 || err.retryAfterMs !== null) return unavailable(say.unreachable);
    if (githubCredentialRejected(err)) return refusal(say.noApp);
    return refusal(fromGithub(say.githubRefused(act, err.githubMessage)));
  }

  /** The active `approve_preview` rule of this task's function, while the work product has not passed its preview. */
  async function previewWaits(companyId: string, task: Pick<TaskRow, "businessFunctionId">, workProductId: string): Promise<{ text: string } | null> {
    const rule = strictestOf(await listHoldingRules(db, companyId, task.businessFunctionId, "approve_preview"));
    if (!rule) return null;
    // A work product in the stage the merge leaves has passed its preview: a person approved it, or a sample let it through.
    const passed = deps.workProducts ? await deps.workProducts.sitsInServerStage(db, companyId, workProductId) : false;
    return passed ? null : rule;
  }

  /** What a merge or a close did. `after` moves the work product, and runs after the request records the decision. */
  interface PullActOutcome {
    error: DomainError | null;
    after: () => Promise<void>;
  }
  const nothingAfter = async (): Promise<void> => {};

  /** The live pull request. A failed read is GitHub's refusal of the act. */
  async function livePullOf(row: PullRequestRow & { number: number }, act: string): Promise<{ live: GithubPullRequest; call: ReturnType<typeof callOf>; repository: RepositoryRow }> {
    const repository = await repositoryOf(row.companyId, row.repositoryId);
    const call = callOf(repository, await appOf(repository));
    try {
      return { live: await github.getPullRequest({ ...call, pullNumber: row.number }), call, repository };
    } catch (err) {
      throw refusalFromGithub(err, act);
    }
  }

  /**
   * A refusal of the merge before GitHub is asked: the preview waits, or a commit came after the person approved the preview.
   * In the second case the work product goes back to Preview, so the preview rule holds the new commit.
   */
  async function mergeRefusalOf(companyId: string, task: Pick<TaskRow, "businessFunctionId">, row: PullRequestRow, live: GithubPullRequest): Promise<PullActOutcome | null> {
    const waits = await previewWaits(companyId, task, row.workProductId);
    if (waits) return { error: new ConflictError(say.previewFirst(waits.text)), after: nothingAfter };
    const previewRule = strictestOf(await listHoldingRules(db, companyId, task.businessFunctionId, "approve_preview"));
    if (previewRule && row.approvedSha && live.headSha !== row.approvedSha) {
      return {
        error: new ConflictError(say.commitAfterApproval),
        after: async () => {
          if (deps.workProducts) await deps.workProducts.backToPreview(companyId, row.workProductId, say.commitAfterApproval);
        },
      };
    }
    return null;
  }

  /** After the server's merge: the same path as a merge the poll reads, with words that name who merged. A failure is logged. */
  function finishMerge(row: PullRequestRow, pull: Pick<GithubPullRequest, "headSha" | "baseRef">, repository: RepositoryRow, resolution: string): () => Promise<void> {
    return () =>
      settleMerged(row, pull, repository, resolution).catch((err: unknown) => {
        log.warn("a merge by the server did not move the work product", { companyId: row.companyId, workProductId: row.workProductId, kind: err instanceof Error ? err.constructor.name : "unknown" });
      });
  }

  /** After the server's close: the same path as a close the poll reads, with words that name who closed. A failure is logged. */
  function finishClose(row: PullRequestRow, headSha: string, note: string): () => Promise<void> {
    return () =>
      settleClosed(row, headSha, note, null, new Date()).catch((err: unknown) => {
        log.warn("a close by the server did not move the work product", { companyId: row.companyId, workProductId: row.workProductId, kind: err instanceof Error ? err.constructor.name : "unknown" });
      });
  }

  /** The stored pull request the act names. A held act names its pull request, and another one refuses it. */
  async function rowForAct(companyId: string, act: HeldMerge | HeldClose): Promise<{ row: PullRequestRow & { number: number } } | { error: DomainError }> {
    const row = await findRow(companyId, act.workProductId);
    if (!row || row.number === null) return { error: refusal(say.noPullRequest) };
    if (act.pullNumber !== undefined && row.number !== act.pullNumber) return { error: new ConflictError(act.kind === "merge_pull_request" ? say.otherPullMerge : say.otherPullClose) };
    return { row: row as PullRequestRow & { number: number } };
  }

  /**
   * Merges on GitHub. Branch protection applies there. The merge names the commit of the hold, or the live head, so a later
   * commit cannot merge. A pull request already merged by hand counts as done.
   */
  async function performMerge(companyId: string, task: Pick<TaskRow, "businessFunctionId">, act: HeldMerge, resolution: string): Promise<PullActOutcome> {
    const found = await rowForAct(companyId, act);
    if ("error" in found) return { error: found.error, after: nothingAfter };
    const { row } = found;
    if (running.has(act.workProductId)) return { error: refusal(say.callAgain), after: nothingAfter };
    try {
      const { live, call, repository } = await livePullOf(row, "merge");
      if (live.merged) return { error: null, after: finishMerge(row, live, repository, say.mergedResolution) };
      if (live.state === "closed") return { error: refusal(say.closedAlready), after: nothingAfter };
      const refused = await mergeRefusalOf(companyId, task, row, live);
      if (refused) return refused;
      // GitHub does not merge a draft. With no preview rule, the work can merge from its preview, where it is still a draft.
      if (live.draft) await github.markReadyForReview({ ...call, pullNumber: row.number });
      const sha = act.headSha ?? live.headSha;
      await github.mergePullRequest({ ...call, pullNumber: row.number, method: act.method, sha });
      liveReads.delete(act.workProductId);
      log.info("the server merged a pull request", { companyId, workProductId: act.workProductId, number: row.number });
      return { error: null, after: finishMerge(row, { headSha: sha, baseRef: live.baseRef }, repository, resolution) };
    } catch (err) {
      log.warn("a merge failed", { companyId, workProductId: act.workProductId, ...(err instanceof GithubApiError ? { status: err.status } : {}) });
      const answer = refusalFromGithub(err, "merge");
      if (answer instanceof DomainError) return { error: answer, after: nothingAfter };
      throw answer;
    }
  }

  /** Closes on GitHub with no merge. A pull request already closed by hand counts as done. */
  async function performClose(companyId: string, act: HeldClose, note: string): Promise<PullActOutcome> {
    const found = await rowForAct(companyId, act);
    if ("error" in found) return { error: found.error, after: nothingAfter };
    const { row } = found;
    if (running.has(act.workProductId)) return { error: refusal(say.callAgain), after: nothingAfter };
    try {
      const { live, call } = await livePullOf(row, "close");
      if (live.merged) return { error: new ConflictError(say.merged), after: nothingAfter };
      if (live.state === "closed") return { error: null, after: finishClose(row, live.headSha, say.closedNote) };
      await github.updatePullRequest({ ...call, pullNumber: row.number, state: "closed" });
      liveReads.delete(act.workProductId);
      log.info("the server closed a pull request with no merge", { companyId, workProductId: act.workProductId, number: row.number });
      return { error: null, after: finishClose(row, live.headSha, note) };
    } catch (err) {
      log.warn("a close failed", { companyId, workProductId: act.workProductId, ...(err instanceof GithubApiError ? { status: err.status } : {}) });
      const answer = refusalFromGithub(err, "close");
      if (answer instanceof DomainError) return { error: answer, after: nothingAfter };
      throw answer;
    }
  }

  /** The agent's own act: it runs, the work product moves, and a refusal reaches the agent. */
  async function actNow(outcome: PullActOutcome): Promise<void> {
    await outcome.after();
    if (outcome.error) throw outcome.error;
  }

  /** True when a rule holds this act: a request already waits, or the rule's sample picks this work product. */
  async function holds(companyId: string, task: TaskRow, kind: "merge_pull_request" | "close_pull_request"): Promise<RuleRow | null> {
    // A request that waits is read before the sample, because later acts move the count.
    if (await findOpenApproveForTaskEffect(db, companyId, kind, task.id)) return strictestOf(await listHoldingRules(db, companyId, task.businessFunctionId, kind));
    return pullActHold(db, companyId, task, kind);
  }

  /**
   * Opens the approval for a held merge or close on the agent's task, or writes the request that already waits. Answers
   * the request.
   */
  async function holdAct(agent: { companyId: string; agentId: string; runId?: string | null }, task: TaskRow, act: HeldMerge | HeldClose, rule: { id: string; text: string }, action: string, detail: string): Promise<TaskInteraction | null> {
    const requests = deps.requests;
    // A rule holds the act, so it must not go through when nothing can ask the person.
    if (!requests) throw new ConflictError("A rule holds this act, and this server cannot ask the person.");
    const { companyId } = agent;
    const payload: ApprovePayload = {
      title: `${action}: ${task.identifier}`,
      detail: `${detail} The rule says: ${rule.text}`,
      effect: act,
      ruleId: rule.id,
      subject: { kind: "task_action", action, taskIdentifier: task.identifier, taskTitle: task.title, taskId: task.id },
    };
    const requestId = await db.transaction(async (tx) => {
      const open = await findOpenApproveForTaskEffect(tx, companyId, act.kind, task.id);
      if (open) {
        await requests.refreshApprovalWithin(tx, companyId, open.id, payload);
        return open.id;
      }
      return (await requests.requestApprovalWithin(tx, companyId, task.id, payload, { kind: "agent", id: agent.agentId }, agent.runId ?? null)).id;
    });
    log.info("a rule held an act on a pull request", { companyId, taskId: task.id, act: act.kind, ruleId: rule.id, requestId });
    const [stored] = await db.select().from(taskInteractions).where(eq(taskInteractions.id, requestId));
    return stored ? toTaskInteraction(stored) : null;
  }

  /**
   * Merged. A merge into the default branch publishes. A merge into another branch publishes nothing, and the sentence shows
   * on the pull request card. The poll and the server's own merge both come here.
   *
   * The row is claimed first: one conditional update from the state this read started from to `merged`. Only the caller whose
   * claim returns the row moves the work product, so a poll during the server's move does not move it twice. A failed move
   * gives the row back, so the next poll tries again.
   */
  async function settleMerged(row: PullRequestRow, pull: Pick<GithubPullRequest, "headSha" | "baseRef">, repository: RepositoryRow, resolution: string): Promise<void> {
    const otherBase = Boolean(pull.baseRef && pull.baseRef !== repository.defaultBranch);
    const claimed = await db.transaction(async (tx) => {
      const [hit] = await tx
        .update(pullRequests)
        .set({ state: "merged", headSha: pull.headSha, ...(otherBase ? { lastFailure: say.otherBase } : {}), updatedAt: new Date() })
        // A row already merged is claimed by nobody, so a second yes or a late poll never moves the work product again.
        .where(and(eq(pullRequests.id, row.id), eq(pullRequests.state, row.state), ne(pullRequests.state, "merged")))
        .returning({ id: pullRequests.id });
      if (!hit) return false;
      if (otherBase) await tellWithin(tx, row, await engineerTaskOf(tx, row.companyId, row.workProductId), say.otherBase, `merged_elsewhere:${row.id}`);
      return true;
    });
    if (!claimed) return;
    if (otherBase) {
      log.warn("a pull request merged into another branch", { companyId: row.companyId, workProductId: row.workProductId, number: row.number });
      return;
    }
    try {
      if (deps.workProducts) {
        const [workProduct] = await db.select().from(workProducts).where(eq(workProducts.id, row.workProductId));
        if (workProduct && !workProduct.sentOutAt && !workProduct.closedAt) await deps.workProducts.moveByServer(row.companyId, row.workProductId, { resolution, fromAnyStage: true });
      }
    } catch (err) {
      await giveBack(row, "merged");
      throw err;
    }
    await dropClone(row.companyId, row.workProductId);
    log.info("a pull request was merged", { companyId: row.companyId, workProductId: row.workProductId, number: row.number });
  }

  /** A move failed after a claim. The row goes back to the state it had, so the next poll reads it again. */
  async function giveBack(row: PullRequestRow, claimedAs: "merged" | "closed"): Promise<void> {
    await db
      .update(pullRequests)
      .set({ state: row.state, headSha: row.headSha, lastFailure: row.lastFailure, closedSeenAt: row.closedSeenAt, lastPolledAt: null, updatedAt: new Date() })
      .where(and(eq(pullRequests.id, row.id), eq(pullRequests.state, claimedAs)));
  }

  async function onMerged(row: PullRequestRow, pull: GithubPullRequest, repository: RepositoryRow): Promise<void> {
    return settleMerged(row, pull, repository, say.mergedResolution);
  }

  /** Closed with no merge. The same claim as a merge. The work product goes back, and the person's last words go with it. */
  async function settleClosed(row: PullRequestRow, headSha: string, note: string, words: { body: string; userId: string } | null, now: Date): Promise<void> {
    const [hit] = await db
      .update(pullRequests)
      .set({ state: "closed", headSha, closedSeenAt: now, updatedAt: new Date() })
      .where(and(eq(pullRequests.id, row.id), eq(pullRequests.state, row.state), notInArray(pullRequests.state, ["closed", "merged"])))
      .returning({ id: pullRequests.id });
    if (!hit) return;
    let moved: Awaited<ReturnType<NonNullable<typeof deps.workProducts>["sendBackFromPullRequest"]>> = null;
    try {
      moved = deps.workProducts ? await deps.workProducts.sendBackFromPullRequest(row.companyId, row.workProductId, note) : null;
    } catch (err) {
      await giveBack(row, "closed");
      throw err;
    }
    const taskId = moved?.openedTask?.id;
    if (taskId && words && deps.comments) {
      const task = moved?.openedTask;
      const reader = task?.assignee?.kind === "agent" ? task.assignee.id : null;
      if (reader) await db.transaction((tx) => deps.comments!.addCommentInTx(tx, row.companyId, taskId, { body: words.body }, { kind: "user", id: words.userId }, { sourceTrust: externalTo(reader) }));
    }
    await dropClone(row.companyId, row.workProductId);
    log.info("a pull request was closed with no merge", { companyId: row.companyId, workProductId: row.workProductId, number: row.number });
  }

  /** The poll read a close. A failed read of the comments costs only the person's last words. */
  async function onClosedAsIs(row: PullRequestRow, headSha: string, endpoint: EndpointFilter, repository: RepositoryRow, call: ReturnType<typeof callOf>, now: Date): Promise<void> {
    const words = await readComments(call, row.number!)
      .then((all) => lastPersonWords(endpoint, repository.installationId, all))
      .catch(() => null);
    return settleClosed(row, headSha, say.closedNote, words, now);
  }

  /**
   * Reads the preview of the head commit, and only of that commit, so an older page is never stored. Answers what to write.
   *
   * A head with no deployment counts as building. After 15 minutes, a repository that never had a deployment counts as having no
   * preview. A repository that had one stays building, and the task says so once. A production address is no preview.
   */
  async function readPreview(row: PullRequestRow, repository: RepositoryRow, call: ReturnType<typeof callOf>, head: string, previewState: string, buildingSince: Date, now: Date): Promise<{ changes: Partial<typeof pullRequests.$inferInsert>; repository: Partial<typeof repositories.$inferInsert>; tell: { sentence: string; detail: string } | null }> {
    const nothing = { changes: {}, repository: {}, tell: null };
    if (previewState === "ready") return nothing;
    const found = await github.latestDeployment({ ...call, sha: head });
    const deployment = found && !PRODUCTION.test(found.environment) ? found : null;
    const seen = deployment && !repository.previewSeenAt ? { previewSeenAt: now } : {};
    const url = deployment?.state === "success" ? webAddress(deployment.url) : null;
    if (url) {
      const domain = previewDomainOf(url);
      if (repository.previewHost && repository.previewHost !== domain) {
        return row.previewNoticeSha === head ? { ...nothing, repository: seen } : { changes: { previewNoticeSha: head }, repository: seen, tell: { sentence: say.previewOtherHost, detail: `preview_host:${row.id}:${head}` } };
      }
      return { changes: { previewState: "ready", previewUrl: url, previewNoticeSha: null }, repository: { ...seen, ...(repository.previewHost ? {} : { previewHost: domain }) }, tell: { sentence: say.previewReady, detail: `preview_ready:${row.id}:${head}` } };
    }
    if (previewState === "none") return { ...nothing, repository: seen };
    const late = now.getTime() - buildingSince.getTime() >= PREVIEW_LIMIT_MS;
    if (!deployment && late && !repository.previewSeenAt) return { changes: { previewState: "none", previewUrl: null }, repository: {}, tell: { sentence: say.previewNone, detail: `preview_none:${row.id}:${head}` } };
    const failed = deployment?.state ? FAILED_DEPLOYMENTS.has(deployment.state) : false;
    if ((failed || late) && row.previewNoticeSha !== head) return { changes: { previewNoticeSha: head }, repository: seen, tell: { sentence: say.previewFailed, detail: `preview_failed:${row.id}:${head}` } };
    return { ...nothing, repository: seen };
  }

  /** A failed check wakes the engineer. The same names on the same commit wake it once, and the third wake on one commit is the last. */
  async function readChecks(row: PullRequestRow, call: ReturnType<typeof callOf>, head: string, wakesSoFar: number, keySoFar: string | null): Promise<{ changes: Partial<typeof pullRequests.$inferInsert>; tell: { sentence: string; detail: string } | null }> {
    const [checks, statuses] = await Promise.all([github.listCheckRuns({ ...call, sha: head }), github.listCommitStatuses({ ...call, sha: head })]);
    const names = [...checks.filter((check) => check.conclusion !== null && FAILED_CONCLUSIONS.has(check.conclusion)).map((check) => check.name), ...statuses.filter((status) => FAILED_STATUSES.has(status.state)).map((status) => status.context)].sort();
    const key = names.length > 0 ? JSON.stringify(names) : null;
    if (key === keySoFar) return { changes: {}, tell: null };
    if (key === null || wakesSoFar >= FAILED_CHECK_WAKES) return { changes: { failedCheckKey: key }, tell: null };
    return { changes: { failedCheckKey: key, failedCheckWakes: wakesSoFar + 1 }, tell: { sentence: fromGithub(say.checksFailed(names.join(", "))), detail: `failed_check:${row.id}:${head}:${wakesSoFar + 1}` } };
  }

  /** GitHub asks the server to wait. The poll then skips this repository until that time. */
  function pauseOnRateLimit(row: PullRequestRow, err: unknown, now: Date): void {
    if (err instanceof GithubApiError && err.retryAfterMs !== null) pausedUntil.set(row.repositoryId, now.getTime() + err.retryAfterMs);
  }

  /** The App's channel and how to call GitHub for one row. */
  async function reachOf(row: PullRequestRow) {
    const repository = await repositoryOf(row.companyId, row.repositoryId);
    const call = callOf(repository, await appOf(repository));
    const [endpoint] = await db.select({ id: chatEndpoints.id, companyId: chatEndpoints.companyId, botExternalId: chatEndpoints.botExternalId }).from(chatEndpoints).where(eq(chatEndpoints.id, repository.endpointId));
    if (!endpoint) throw refusal(say.noApp);
    return { repository, call, endpoint };
  }

  /** Reads the pull request, and counts a 404. The task says so at the third in a row, and not again. A good read starts the count again. */
  async function readPull(row: PullRequestRow, call: ReturnType<typeof callOf>): Promise<GithubPullRequest> {
    try {
      const pull = await github.getPullRequest({ ...call, pullNumber: row.number! });
      if (row.missingReads > 0) await db.update(pullRequests).set({ missingReads: 0 }).where(eq(pullRequests.id, row.id));
      return pull;
    } catch (err) {
      if (err instanceof GithubApiError && err.status === 404) {
        const count = row.missingReads + 1;
        await db.transaction(async (tx) => {
          await tx.update(pullRequests).set({ missingReads: count }).where(eq(pullRequests.id, row.id));
          if (count === MISSING_READS_TOLD) await tellWithin(tx, row, await engineerTaskOf(tx, row.companyId, row.workProductId), say.goneOnGithub, `pull_gone:${row.id}`);
        });
      }
      throw err;
    }
  }

  /**
   * One open pull request. Merge, close, preview and checks come first. Comments come last, in their own try, because anybody who
   * can comment can make that read fail.
   *
   * A push can land while this reads GitHub. So the write holds only if the row still has what this read started from. If not,
   * this read describes an older commit, so nothing from it is written and nobody hears of it.
   */
  async function pollOne(row: PullRequestRow, now: Date): Promise<void> {
    const { repository, call, endpoint } = await reachOf(row);
    const pullNumber = row.number!;
    const pull = await readPull(row, call);
    if (pull.merged) return onMerged(row, pull, repository);
    if (pull.state === "closed") return onClosedAsIs(row, pull.headSha, endpoint, repository, call, now);
    const head = pull.headSha;
    const known = row.headSha ?? row.lastPushedSha;
    // A commit from anybody ends the old preview. `lastPushedSha` stays, because only the server's own push writes it.
    const moved = known !== head;
    const base = moved ? { previewState: "building" as const, previewUrl: null, previewBuildingSince: now, previewNoticeSha: null, failedCheckWakes: 0, failedCheckKey: null } : {};
    const previewState = moved ? "building" : row.previewState;
    const buildingSince = moved ? now : (row.previewBuildingSince ?? now);
    const inServerStage = deps.workProducts ? await deps.workProducts.sitsInServerStage(db, row.companyId, row.workProductId) : false;
    const preview = await readPreview({ ...row, previewNoticeSha: moved ? null : row.previewNoticeSha }, repository, call, head, previewState, buildingSince, now);
    const checks = await readChecks(row, call, head, moved ? 0 : row.failedCheckWakes, moved ? null : row.failedCheckKey);
    let state = stateOf(pull);
    // The approval moved the work product here. A failed call retries on the next poll, because the pull request is still a draft.
    if (inServerStage && pull.draft) {
      try {
        await github.markReadyForReview({ ...call, pullNumber });
        state = "ready";
      } catch (err) {
        log.warn("a pull request stayed in draft", { companyId: row.companyId, workProductId: row.workProductId, status: err instanceof GithubApiError ? err.status : null });
      }
    }
    const applied = await db.transaction(async (tx) => {
      const [hit] = await tx
        .update(pullRequests)
        .set({ state, headSha: head, previewBuildingSince: buildingSince, ...base, ...preview.changes, ...checks.changes, updatedAt: new Date() })
        .where(and(eq(pullRequests.id, row.id), eq(pullRequests.state, row.state), row.lastPushedSha === null ? isNull(pullRequests.lastPushedSha) : eq(pullRequests.lastPushedSha, row.lastPushedSha), row.headSha === null ? isNull(pullRequests.headSha) : eq(pullRequests.headSha, row.headSha)))
        .returning({ id: pullRequests.id });
      if (!hit) return false;
      if (Object.keys(preview.repository).length > 0) await tx.update(repositories).set(preview.repository).where(eq(repositories.id, repository.id));
      const task = await engineerTaskOf(tx, row.companyId, row.workProductId);
      // Nobody acts on a preview once the person has approved, so that stage wakes nobody for it.
      if (preview.tell && !inServerStage) await tellWithin(tx, row, task, preview.tell.sentence, preview.tell.detail);
      // Anybody with access to the repository can name a check, so this sentence holds text from outside.
      if (checks.tell) await tellWithin(tx, row, task, checks.tell.sentence, checks.tell.detail, { outsideText: true });
      return true;
    });
    if (!applied) {
      log.info("a push landed during a poll, so the poll wrote nothing", { companyId: row.companyId, workProductId: row.workProductId });
      return;
    }
    liveReads.delete(row.workProductId);
    await removeCloneOfClosedWork(row);
    try {
      await takeInComments(row, endpoint, repository.installationId, await readComments(call, pullNumber));
    } catch (err) {
      pauseOnRateLimit(row, err, now);
      log.warn("the comments of a pull request were not read", { companyId: row.companyId, workProductId: row.workProductId, kind: err instanceof Error ? err.constructor.name : "unknown", ...(err instanceof GithubApiError ? { status: err.status } : {}) });
    }
  }

  /** A closed pull request can open again, or can merge after that. Reopened, the next poll reads it as an open one. */
  async function pollClosed(row: PullRequestRow): Promise<void> {
    const { repository, call } = await reachOf(row);
    const pull = await readPull(row, call);
    if (pull.merged) return onMerged(row, pull, repository);
    if (pull.state === "open") await write(row.id, { state: stateOf(pull), closedSeenAt: null, lastPolledAt: null });
  }

  /** A closed work product needs no clone. A cancelled task leaves it, because a person can open that task again. */
  async function removeCloneOfClosedWork(row: PullRequestRow): Promise<void> {
    const [workProduct] = await db.select({ closedAt: workProducts.closedAt }).from(workProducts).where(eq(workProducts.id, row.workProductId));
    if (workProduct?.closedAt) await dropClone(row.companyId, row.workProductId);
  }

  /** No push of this row can still run on any server. A row with a number returns to `draft`, and the next poll reads its true state. */
  async function markPushStopped(row: PullRequestRow): Promise<PullRequestRow> {
    const sentence = row.lastPushedSha && row.number === null ? say.notOpened : say.stopped;
    const state = row.number !== null ? ("draft" as const) : row.state;
    await db.transaction(async (tx) => {
      await tx.update(pullRequests).set({ state, lastFailure: sentence, updatedAt: new Date() }).where(eq(pullRequests.id, row.id));
      await tellWithin(tx, row, await engineerTaskOf(tx, row.companyId, row.workProductId), sentence, `push_stopped:${row.id}:${row.lastPushedSha ?? "none"}:${newId()}`);
    });
    return { ...row, state, lastFailure: sentence };
  }

  /**
   * A row in `pushing` with no number. GitHub may hold the pull request: an earlier create may have lost its answer. With none
   * there, only the agent has the title and the body, so the agent hears of it once.
   */
  async function pollStopped(row: PullRequestRow): Promise<void> {
    if (!row.lastPushedSha) return;
    const repository = await repositoryOf(row.companyId, row.repositoryId);
    const found = await github.findOpenPullRequest({ ...callOf(repository, await appOf(repository)), head: branchOf(row.workProductId) });
    if (found) await write(row.id, { state: stateOf(found), number: found.number, url: found.url, lastFailure: null });
  }

  return {
    /**
     * Reads GitHub for the open pull requests that are due: each minute while a preview builds or a draft waits to leave
     * draft, each 5 minutes otherwise. A phase runs inside the scheduler's tick, so one tick reads a bounded number,
     * and the oldest read goes first. A failure on one pull request stops only that one.
     */
    async poll(now: Date): Promise<number> {
      const started = Date.now();
      const due = (limitMs: number) => or(isNull(pullRequests.lastPolledAt), lt(pullRequests.lastPolledAt, new Date(now.getTime() - limitMs + 1)));
      const closedRecently = sql`coalesce(${pullRequests.closedSeenAt}, ${pullRequests.updatedAt}) >= ${new Date(now.getTime() - CLOSED_READ_DAYS_MS).toISOString()}::timestamptz`;
      const rows = await db
        .select({ pull: pullRequests })
        .from(pullRequests)
        .innerJoin(workProducts, eq(workProducts.id, pullRequests.workProductId))
        .leftJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
        .where(
          or(
            and(eq(pullRequests.state, "closed"), isNotNull(pullRequests.number), closedRecently, due(CLOSED_POLL_MS)),
            and(
              inArray(pullRequests.state, ["draft", "ready", "pushing"]),
              or(
                and(or(eq(pullRequests.previewState, "building"), and(eq(pullRequests.state, "draft"), eq(pipelineStages.advancedByServer, true))), due(BUILDING_POLL_MS)),
                due(SETTLED_POLL_MS),
              ),
            ),
          ),
        )
        .orderBy(sql`${pullRequests.lastPolledAt} asc nulls first`, asc(pullRequests.id))
        .limit(POLL_BATCH);
      let read = 0;
      for (const { pull: row } of rows) {
        if (running.has(row.workProductId)) continue;
        if (Date.now() - started > POLL_BUDGET_MS) break;
        const repositoryPause = pausedUntil.get(row.repositoryId) ?? 0;
        if (repositoryPause > now.getTime()) continue;
        // Another server can hold a live push of this row. Past the lease, no push can still run.
        if (row.state === "pushing" && !row.lastFailure && now.getTime() - row.updatedAt.getTime() < PUSH_LEASE_MS) continue;
        // Only one server reads a row each time. A row a poll starts to read counts as read, so a pull request that keeps failing cannot hold the head of the queue.
        const [claimed] = await db
          .update(pullRequests)
          .set({ lastPolledAt: now })
          .where(and(eq(pullRequests.id, row.id), row.lastPolledAt === null ? isNull(pullRequests.lastPolledAt) : eq(pullRequests.lastPolledAt, row.lastPolledAt)))
          .returning({ id: pullRequests.id });
        if (!claimed) continue;
        read += 1;
        try {
          if (row.state === "closed") await pollClosed(row);
          else if (row.state === "pushing") {
            const stopped = row.lastFailure ? row : await markPushStopped(row);
            if (stopped.number === null) await pollStopped(stopped);
          } else await pollOne(row, now);
        } catch (err) {
          pauseOnRateLimit(row, err, now);
          log.warn("a pull request poll failed", { companyId: row.companyId, workProductId: row.workProductId, kind: err instanceof Error ? err.constructor.name : "unknown", ...(err instanceof GithubApiError ? { status: err.status, retryAfterMs: err.retryAfterMs } : {}) });
        }
      }
      return read;
    },

    /**
     * A function goes away, and its rows go with it. So this closes each open pull request on GitHub first, or nothing here
     * would ever name it again. The branch stays on GitHub. A person who wants the work can reopen it there. A failed close stops nothing.
     */
    async closeForFunctions(companyId: string, functionIds: string[]): Promise<void> {
      if (functionIds.length === 0) return;
      const rows = await db
        .select({ pull: pullRequests })
        .from(pullRequests)
        .innerJoin(workProducts, eq(workProducts.id, pullRequests.workProductId))
        .where(and(eq(pullRequests.companyId, companyId), inArray(workProducts.businessFunctionId, functionIds)));
      for (const { pull: stored } of rows) {
        // A push that runs now can open the pull request, so this waits and reads the row again. A later push checks that its row still exists first.
        const push = running.get(stored.workProductId);
        if (push) await Promise.race([push.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, OPEN_WAIT_MS))]);
        const row = (await findRow(companyId, stored.workProductId)) ?? stored;
        try {
          if (row.number !== null && (row.state === "draft" || row.state === "ready" || row.state === "pushing")) {
            const repository = await repositoryOf(companyId, row.repositoryId);
            await github.updatePullRequest({ ...callOf(repository, await appOf(repository)), pullNumber: row.number, state: "closed" });
          }
        } catch (err) {
          log.warn("a pull request stayed open after its function went", { companyId, workProductId: row.workProductId, number: row.number, kind: err instanceof Error ? err.constructor.name : "unknown", ...(err instanceof GithubApiError ? { status: err.status } : {}) });
        }
        await dropClone(companyId, row.workProductId);
      }
    },

    /** The repository and a new token, for the executor's prepare. The token goes to `prepareClone` and nowhere else. */
    async repositoryForRun(companyId: string, repositoryId: string): Promise<{ repository: RepositoryRef; token: string }> {
      const repository = await repositoryOf(companyId, repositoryId);
      const token = await github.mintRepositoryToken({ app: await appOf(repository), installationId: repository.installationId, repo: repository.name });
      return { repository: refOf(repository), token };
    },

    /**
     * open_pull_request. The branch and the clone come from the task's work product, and the caller names neither. So
     * an agent reaches only the work product of the task its run is on.
     *
     * Returns `pushing: true` when the push outlasts the call. The push goes on, and `read` gives the outcome.
     */
    async open(agent: { companyId: string; agentId: string; taskId: string | null; runId?: string | null }, input: PullRequestOpen): Promise<{ pushing: boolean; pullRequest: PullRequestSummary }> {
      const { companyId } = agent;
      const task = await ownTaskOf(agent, input.taskId, say.notAssigned);
      const workProductId = task.workProductId;
      const environment = await deps.environments.resolveEnvironment(companyId, agent.agentId);
      if (environment.driver !== "local") throw refusal(say.notLocal);
      const repository = await repositoryOf(companyId, task.repositoryId);
      let clone: string | null;
      try {
        clone = readyClone({ instanceDir: deps.instanceDir, companyId, workProductId, repository });
      } catch (err) {
        if (err instanceof CloneOfOtherRepository) throw refusal(say.otherClone);
        throw err;
      }
      if (!clone) throw refusal(say.noClone);
      const cloneDir = clone;
      /*
       * The mark tells the executor that this run made progress. It reads `runs.marks` when the run ends.
       *
       * The server also writes the wait, because an agent cannot set `waitingOn`. The next event comes from GitHub, so
       * the task does not ask the person anything. The agent still marks the task done when the work allows it.
       */
      const madeProgress = async (): Promise<void> => {
        if (agent.runId) await mergeMarks(db, agent.runId, { pullRequestOpened: true });
        await db
          .update(tasks)
          .set({ waitingOn: PULL_REQUEST_WAIT, waitingSince: new Date() })
          .where(and(eq(tasks.companyId, companyId), eq(tasks.id, task.id), isNull(tasks.waitingOn), notInArray(tasks.status, ["done", "cancelled"])));
      };
      /** The agent left on the "pushing" answer, so no refusal reached it. A sentence on the task and a wake tell it. */
      const caller = { left: false };
      const pushingAnswer = async () => {
        caller.left = true;
        await madeProgress();
        return { pushing: true, pullRequest: { ...summaryOf(workProductId, await findRow(companyId, workProductId), say.pushing), state: "pushing" as const, previewUrl: null } };
      };
      // This call pushed nothing, so it is no progress and it writes no wait. The first call's agent holds those.
      if (running.has(workProductId)) return { pushing: true, pullRequest: { ...summaryOf(workProductId, await findRow(companyId, workProductId), say.callAgain), state: "pushing" as const, previewUrl: null } };
      // No await lies between the check above and `running.set` below, so a second call always sees this push.
      const work = (async () => {
        await db.insert(pullRequests).values({ id: newId(), companyId, repositoryId: repository.id, workProductId, state: "pushing" }).onConflictDoNothing({ target: pullRequests.workProductId });
        const row = await findRow(companyId, workProductId);
        if (!row) throw unavailable(say.unreachable);
        // This row's commits and number belong to its repository. A push from another clone would edit an unrelated pull request.
        if (row.repositoryId !== repository.id) throw refusal(say.otherRepository);
        if (row.state === "merged") throw new ConflictError(say.merged);
        const prior = row.state as PullRequestState;
        await write(row.id, { state: "pushing", lastFailure: null });
        return pushAndOpen(row, prior, repository, cloneDir, input, caller);
      })();
      const tracked = work.finally(() => running.delete(workProductId));
      running.set(workProductId, tracked);
      // The caller may leave before the push ends. The row holds the failure, and the agent hears of it here.
      tracked.catch(async (err: unknown) => {
        if (caller.left) await tellOfFailure(companyId, task.id, agent.agentId, err instanceof DomainError ? err.message : say.unreachable);
      });
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), openWaitMs);
      });
      try {
        const done = await Promise.race([tracked, timeout]);
        if (done) {
          await madeProgress();
          // A host names the preview address. Only `get_pull_request` gives it, with its mark.
          return { pushing: false, pullRequest: { ...done, previewUrl: null } };
        }
        return await pushingAnswer();
      } finally {
        clearTimeout(timer);
      }
    },

    /**
     * Part C3: merge_pull_request. Only the agent that holds the task and can change code merges. With no rule the server
     * merges at once and moves the work product. An active rule with the act `merge_pull_request` opens an approval that
     * names the pull request and its head, and the yes merges that commit. A second call writes the current head on the
     * same request.
     */
    async merge(agent: { companyId: string; agentId: string; taskId: string | null; runId?: string | null }, taskId: string, input: PullRequestMerge): Promise<PullRequestActResult> {
      const { companyId } = agent;
      const task = await ownTaskOf(agent, taskId, say.notAssignedToMerge);
      const waits = await previewWaits(companyId, task, task.workProductId);
      if (waits) throw new ConflictError(say.previewFirst(waits.text));
      const row = await openRowOf(companyId, task.workProductId);
      const { live } = await livePullOf(row, "merge");
      const refused = await mergeRefusalOf(companyId, task, row, live);
      if (refused) await actNow(refused);
      const act: HeldMerge = { kind: "merge_pull_request", taskId: task.id, workProductId: task.workProductId, method: input.method, pullNumber: row.number, headSha: live.headSha };
      const rule = await holds(companyId, task, "merge_pull_request");
      if (!rule) {
        await actNow(await performMerge(companyId, task, act, say.engineerMerged));
        return { held: false, pullRequest: summaryOf(task.workProductId, await findRow(companyId, task.workProductId), null), request: null, message: say.mergedNow };
      }
      const detail = `The engineer asks to merge pull request #${row.number} at commit ${live.headSha.slice(0, 7)}, with the method ${input.method}.`;
      const request = await holdAct(agent, task, act, rule, "Merge the pull request", detail);
      return { held: true, pullRequest: summaryOf(task.workProductId, await findRow(companyId, task.workProductId), null), request, message: say.mergeHeld(rule.text) };
    },

    /**
     * Part C3: close_pull_request. The agent that holds the task closes its pull request with no merge. With no rule the
     * server closes at once and sends the work product back. An active rule with the act `close_pull_request` opens an
     * approval, and the yes closes.
     */
    async close(agent: { companyId: string; agentId: string; taskId: string | null; runId?: string | null }, taskId: string): Promise<PullRequestActResult> {
      const { companyId } = agent;
      const task = await ownTaskOf(agent, taskId, say.notAssignedToMerge);
      const row = await openRowOf(companyId, task.workProductId);
      const { live } = await livePullOf(row, "close");
      const act: HeldClose = { kind: "close_pull_request", taskId: task.id, workProductId: task.workProductId, pullNumber: row.number, headSha: live.headSha };
      const rule = await holds(companyId, task, "close_pull_request");
      if (!rule) {
        await actNow(await performClose(companyId, act, say.engineerClosed));
        return { held: false, pullRequest: summaryOf(task.workProductId, await findRow(companyId, task.workProductId), null), request: null, message: say.closedNow };
      }
      const detail = `The engineer asks to close pull request #${row.number} at commit ${live.headSha.slice(0, 7)} with no merge.`;
      const request = await holdAct(agent, task, act, rule, "Close the pull request with no merge", detail);
      return { held: true, pullRequest: summaryOf(task.workProductId, await findRow(companyId, task.workProductId), null), request, message: say.closeHeld(rule.text) };
    },

    /**
     * Part C3: a person said yes to a held merge or close. This acts on GitHub, outside the request's lock. It answers where
     * the act got to, and `after` moves the work product once the request records the decision. A yes from the system
     * comes from a rule change that released the act, and the words say so.
     */
    async actHeld(companyId: string, act: HeldMerge | HeldClose, by?: Actor): Promise<{ effectState: "done" | "failed"; effectError: string | null; after: () => Promise<void> }> {
      const released = by?.kind === "system";
      let outcome: PullActOutcome;
      try {
        if (act.kind === "close_pull_request") outcome = await performClose(companyId, act, released ? say.ruleReleasedClose : say.personApprovedClose);
        else {
          const task = await findTask(db, companyId, act.taskId);
          outcome = task ? await performMerge(companyId, task, act, released ? say.ruleReleasedMerge : say.personApprovedMerge) : { error: new NotFoundError("Task not found", { taskId: act.taskId }), after: nothingAfter };
        }
      } catch (err) {
        return { effectState: "failed", effectError: err instanceof Error && err.message ? err.message : say.unreachable, after: nothingAfter };
      }
      return { effectState: outcome.error ? "failed" : "done", effectError: outcome.error?.message ?? null, after: outcome.after };
    },

    /**
     * Boot, before the scheduler starts. A row in `pushing` past the lease is a push that a restart stopped. A younger row can be
     * the live push of another server, so the poll takes it when the lease ends. A row with a number returns to `draft`, and the
     * poll reads its true state. A row with no number stays in `pushing` with its sentence, and the poll looks on GitHub for a
     * pull request that lost its answer.
     */
    async resetStoppedPushes(now: Date = new Date()): Promise<number> {
      const rows = await db.select().from(pullRequests).where(and(eq(pullRequests.state, "pushing"), isNull(pullRequests.lastFailure), lt(pullRequests.updatedAt, new Date(now.getTime() - PUSH_LEASE_MS))));
      for (const row of rows) if (!running.has(row.workProductId)) await markPushStopped(row);
      if (rows.length > 0) log.warn("a restart stopped pushes", { count: rows.length });
      return rows.length;
    },

    /** get_pull_request. Comment text, check names, status contexts and authors come from GitHub, so all of them are marked untrusted. */
    async read(agent: { companyId: string; agentId: string; taskId: string | null }, taskId: string): Promise<AgentPullRequest> {
      const { companyId } = agent;
      const task = await findTask(db, companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      if (agent.taskId !== task.id && !(task.assigneeKind === "agent" && task.assigneeId === agent.agentId)) throw new ForbiddenError(say.notYourTask);
      if (!task.workProductId) throw refusal(say.noWorkProduct);
      const row = await findRow(companyId, task.workProductId);
      const live = await liveOf(row, true);
      const { state: _state, note: _note, ...lists } = live;
      return {
        ...summaryOf(task.workProductId, row, noteOf(task.workProductId, row) ?? live.note),
        previewUrlUntrusted: true as const,
        state: running.has(task.workProductId) ? "pushing" : live.state,
        comments: lists.comments,
        checks: lists.checks.map((check) => ({ ...check, untrusted: true as const })),
        statuses: lists.statuses.map((status) => ({ ...status, untrusted: true as const })),
      };
    },

    wakeWaitingTask,

    /** GitHub's own head, read now, for an approval. A failed read throws, and the approval is refused. */
    async liveHeadOf(companyId: string, workProductId: string): Promise<{ headSha: string; open: boolean }> {
      const row = await findRow(companyId, workProductId);
      if (!row || row.number === null) return { headSha: "", open: false };
      const repository = await repositoryOf(companyId, row.repositoryId);
      const pull = await github.getPullRequest({ ...callOf(repository, await appOf(repository)), pullNumber: row.number });
      return { headSha: pull.headSha, open: pull.state === "open" && !pull.merged };
    },

    /**
     * True when this task's next step is to ask the person, and nothing has asked yet: the preview can be read, and no request
     * waits on the person. A run that leaves the task like this did not finish, so it must not count as a run that waits on GitHub.
     */
    async approvalOwed(companyId: string, task: TaskRow): Promise<boolean> {
      if (!task.repositoryId || !task.workProductId || !deps.workProducts) return false;
      if (!(await deps.workProducts.leadsToServerStage(db, task))) return false;
      const row = await findRow(companyId, task.workProductId);
      if (!row || row.number === null || row.previewState === "building" || (row.state !== "draft" && row.state !== "ready")) return false;
      const open = await findOpenApproveForTaskEffect(db, companyId, "send_out", task.id);
      return open?.status !== "pending";
    },

    /** What a person reads on the work product's page. */
    async ofWorkProduct(companyId: string, workProductId: string): Promise<PullRequestView> {
      if (!(await findWorkProduct(db, companyId, workProductId))) throw new NotFoundError("Work product not found", { workProductId });
      const row = await findRow(companyId, workProductId);
      if (!row) throw new NotFoundError("This work product has no pull request", { workProductId });
      const live = await liveOf(row, false);
      return { ...summaryOf(workProductId, row, noteOf(workProductId, row) ?? live.note), state: running.has(workProductId) ? "pushing" : live.state, checks: live.checks, statuses: live.statuses };
    },
  };
}

export type PullRequestService = ReturnType<typeof createPullRequestService>;

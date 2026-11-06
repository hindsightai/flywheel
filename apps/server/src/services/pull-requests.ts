import { and, asc, eq, inArray, isNotNull, isNull, notInArray, or, sql } from "drizzle-orm";
import { agents, chatEndpoints, newId, pipelineStages, pullRequests, repositories, tasks, workProducts, type Database, type Executor } from "@hindsight-os/db";
import { SYSTEM_ACTOR, type AgentPullRequest, type PullRequestComment, type PullRequestOpen, type PullRequestState, type PullRequestSummary, type PullRequestView, type SourceTrust } from "@hindsight-os/shared";
import { DomainError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { mergeMarks } from "../repos/runs";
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
import type { WakeService } from "./wakes";

type RepositoryRow = typeof repositories.$inferSelect;
type PullRequestRow = typeof pullRequests.$inferSelect;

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
  workProducts?: Pick<WorkProductService, "moveByServer" | "sendBackFromPullRequest" | "sitsInServerStage">;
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
  closedAsIs: "A person closed this pull request. A new commit opens a new one, so make one only if a person asks for it.",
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
  previewReady: "The preview of your newest commit is ready. Mark your task done, and the person gets the approval.",
  previewNone: "This repository records no preview. Mark your task done, and the person reads the pull request.",
  previewFailed: "The preview of your newest commit did not build. Read the checks with get_pull_request, then fix it or block the task. A person cannot approve the work until it builds.",
  mergedResolution: "A person merged the pull request.",
  closedNote: "A person closed the pull request with no merge.",
  checksFailed: (names: string) => `A check failed on the newest commit: ${names}. Read the checks with get_pull_request, then commit a fix and call open_pull_request.`,
};

/** Text from GitHub. A NUL fails in the database, and GitHub puts no limit on the length that suits a task comment. */
const fromGithub = (text: string): string => text.replaceAll("\u0000", "").slice(0, COMMENT_MAX);

/** A preview becomes a link in a person's browser, so only a web address may be stored. */
const webAddress = (url: string | null): string | null => {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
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
        const [inline, general, reviews] = await Promise.all([github.listReviewComments({ ...call, pullNumber }), github.listIssueComments({ ...call, pullNumber }), github.listPullRequestReviews({ ...call, pullNumber })]);
        for (const c of inline) comments.push({ kind: "inline", id: c.id, author: c.authorLogin, authorType: c.authorType, body: c.body, path: c.path, reviewState: null, at: c.createdAt, untrusted: true });
        for (const c of general) comments.push({ kind: "general", id: c.id, author: c.authorLogin, authorType: c.authorType, body: c.body, path: null, reviewState: null, at: c.createdAt, untrusted: true });
        for (const c of reviews) comments.push({ kind: "review", id: c.id, author: c.authorLogin, authorType: c.authorType, body: c.body, path: null, reviewState: c.state, at: c.submittedAt, untrusted: true });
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
  async function engineerTaskOf(executor: Executor, companyId: string, workProductId: string): Promise<(TaskRow & { assigneeId: string }) | null> {
    const open = await executor
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId), or(isNotNull(tasks.repositoryId), isNotNull(tasks.waitingOn)), notInArray(tasks.status, ["done", "cancelled"])));
    return (open.find((candidate) => candidate.assigneeKind === "agent" && candidate.assigneeId) as (TaskRow & { assigneeId: string }) | undefined) ?? null;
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

  /** The poll tells the engineer about an event. The sentence goes on the task first, and the wake puts it in the prompt. */
  async function tellEngineer(row: PullRequestRow, sentence: string, detail: string, options: { outsideText?: boolean } = {}): Promise<void> {
    const task = await engineerTaskOf(db, row.companyId, row.workProductId);
    if (!task) return;
    try {
      const comment = deps.comments ? await deps.comments.addComment(row.companyId, task.id, { body: sentence }, SYSTEM_ACTOR, options.outsideText ? { sourceTrust: externalTo(task.assigneeId) } : { silent: true }) : null;
      await wakeWaitingTask(row.companyId, row.workProductId, { detail, ...(comment ? { commentIds: [comment.id] } : {}) });
    } catch (err) {
      log.warn("an event on a pull request reached nobody", { companyId: row.companyId, workProductId: row.workProductId, kind: err instanceof Error ? err.constructor.name : "unknown" });
    }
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
  async function takeInComments(row: PullRequestRow, endpoint: { id: string; companyId: string; botExternalId: string | null }, providerAccountId: string, all: GithubText[]): Promise<void> {
    const seen = row.lastCommentIds;
    const fresh = all.filter((comment) => isNewer(comment.id, seen[comment.kind]));
    if (fresh.length === 0) return;
    const newest = { ...seen };
    for (const comment of fresh) if (isNewer(comment.id, newest[comment.kind])) newest[comment.kind] = comment.id;
    const wokenBy = await db.transaction(async (tx) => {
      const task = await engineerTaskOf(tx, row.companyId, row.workProductId);
      const written: string[] = [];
      // Oldest first, so the task reads in the order people wrote.
      for (const comment of fresh.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))) {
        if (!comment.counts || isGithubBot(endpoint, { login: comment.login, type: comment.authorType })) continue;
        const { userId } = await githubPersonOf(tx, endpoint, { providerAccountId, externalId: comment.authorId, login: comment.login });
        if (!userId || !task || !deps.comments) continue;
        const body = fromGithub(`${comment.heading}\n\n${comment.body}`);
        const made = await deps.comments.addCommentInTx(tx, row.companyId, task.id, { body }, { kind: "user", id: userId }, { sourceTrust: externalTo(task.assigneeId) });
        written.push(made.id);
      }
      await tx.update(pullRequests).set({ lastCommentIds: newest, updatedAt: new Date() }).where(eq(pullRequests.id, row.id));
      if (task && written.length > 0) await deps.wakes.enqueue(tx, { companyId: row.companyId, agentId: task.assigneeId, taskId: task.id, reason: "commented", detail: `pull_comment:${row.id}:${written.at(-1)}`, requestedBy: null, payload: { commentIds: written } });
      return written.length;
    });
    if (wokenBy > 0) liveReads.delete(row.workProductId);
  }

  /** The newest words of a linked person, for a close. A close with no such words has only the server's sentence. */
  async function lastPersonWords(row: PullRequestRow, endpoint: { id: string; companyId: string; botExternalId: string | null }, providerAccountId: string, all: GithubText[]): Promise<{ body: string; userId: string } | null> {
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

  /** Merged. The move comes first: a failed move leaves the row open, so the next poll tries again. */
  async function onMerged(row: PullRequestRow, headSha: string): Promise<void> {
    if (deps.workProducts) {
      const [workProduct] = await db.select().from(workProducts).where(eq(workProducts.id, row.workProductId));
      if (workProduct && !workProduct.sentOutAt && !workProduct.closedAt) await deps.workProducts.moveByServer(row.companyId, row.workProductId, { resolution: say.mergedResolution, fromAnyStage: true });
    }
    await write(row.id, { state: "merged", headSha, lastPolledAt: new Date() });
    await dropClone(row.companyId, row.workProductId);
    log.info("a pull request was merged", { companyId: row.companyId, workProductId: row.workProductId, number: row.number });
  }

  /** Closed with no merge. The same order as a merge. */
  async function onClosedAsIs(row: PullRequestRow, headSha: string, endpoint: { id: string; companyId: string; botExternalId: string | null }, providerAccountId: string, all: GithubText[]): Promise<void> {
    const words = await lastPersonWords(row, endpoint, providerAccountId, all);
    const moved = deps.workProducts ? await deps.workProducts.sendBackFromPullRequest(row.companyId, row.workProductId, say.closedNote) : null;
    const taskId = moved?.openedTask?.id;
    if (taskId && words && deps.comments) {
      const task = moved?.openedTask;
      const reader = task?.assignee?.kind === "agent" ? task.assignee.id : null;
      if (reader) await db.transaction((tx) => deps.comments!.addCommentInTx(tx, row.companyId, taskId, { body: words.body }, { kind: "user", id: words.userId }, { sourceTrust: externalTo(reader) }));
    }
    await write(row.id, { state: "closed", headSha, lastPolledAt: new Date() });
    await dropClone(row.companyId, row.workProductId);
    log.info("a pull request was closed with no merge", { companyId: row.companyId, workProductId: row.workProductId, number: row.number });
  }

  /**
   * Reads the preview of the head commit, and only of that commit, so an older page is never stored. Answers what to write.
   *
   * A head with no deployment counts as building. After 15 minutes, a repository that never had a deployment counts as having no
   * preview. A repository that had one stays building, and the task says so once.
   */
  async function readPreview(row: PullRequestRow, repository: RepositoryRow, call: ReturnType<typeof callOf>, head: string, previewState: string, buildingSince: Date, now: Date): Promise<{ changes: Partial<typeof pullRequests.$inferInsert>; tell: { sentence: string; detail: string } | null }> {
    if (previewState === "ready") return { changes: {}, tell: null };
    const deployment = await github.latestDeployment({ ...call, sha: head });
    if (deployment && !repository.previewSeenAt) await db.update(repositories).set({ previewSeenAt: now }).where(eq(repositories.id, repository.id));
    const url = deployment?.state === "success" ? webAddress(deployment.url) : null;
    if (url) return { changes: { previewState: "ready", previewUrl: url }, tell: { sentence: say.previewReady, detail: `preview_ready:${row.id}:${head}` } };
    if (previewState === "none") return { changes: {}, tell: null };
    const late = now.getTime() - buildingSince.getTime() >= PREVIEW_LIMIT_MS;
    if (!deployment && late && !repository.previewSeenAt) return { changes: { previewState: "none", previewUrl: null }, tell: { sentence: say.previewNone, detail: `preview_none:${row.id}:${head}` } };
    const failed = deployment?.state ? FAILED_DEPLOYMENTS.has(deployment.state) : false;
    if ((failed || late) && row.previewNoticeSha !== head) return { changes: { previewNoticeSha: head }, tell: { sentence: say.previewFailed, detail: `preview_failed:${row.id}:${head}` } };
    return { changes: {}, tell: null };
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

  /** One pull request with a number. Each write says what GitHub holds now, so a failed poll loses nothing that the next poll cannot read. */
  async function pollOne(row: PullRequestRow, now: Date): Promise<void> {
    const repository = await repositoryOf(row.companyId, row.repositoryId);
    const call = callOf(repository, await appOf(repository));
    const pullNumber = row.number!;
    const [endpointRow] = await db.select({ id: chatEndpoints.id, companyId: chatEndpoints.companyId, botExternalId: chatEndpoints.botExternalId }).from(chatEndpoints).where(eq(chatEndpoints.id, repository.endpointId));
    if (!endpointRow) throw refusal(say.noApp);
    const pull = await github.getPullRequest({ ...call, pullNumber });
    if (pull.merged) return onMerged(row, pull.headSha);
    const comments = await readComments(call, pullNumber);
    if (pull.state === "closed") return onClosedAsIs(row, pull.headSha, endpointRow, repository.installationId, comments);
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
    await write(row.id, { state, headSha: head, previewBuildingSince: buildingSince, ...base, ...preview.changes, ...checks.changes, lastPolledAt: now });
    await takeInComments(row, endpointRow, repository.installationId, comments);
    // Nobody acts on a preview once the person has approved, so that stage wakes nobody for it.
    if (preview.tell && !inServerStage) await tellEngineer(row, preview.tell.sentence, preview.tell.detail);
    // Anybody with access to the repository can name a check, so this sentence holds text from outside.
    if (checks.tell) await tellEngineer(row, checks.tell.sentence, checks.tell.detail, { outsideText: true });
    liveReads.delete(row.workProductId);
    await removeCloneOfIdleWork(row);
  }

  /**
   * A work product can close, or a person can cancel its last task. Nothing works on the clone then. A send-back cancels one
   * task and opens another in one transaction, so a later task always shows here, and the clone stays for it. A later prepare
   * rebuilds a removed clone from the branch on GitHub.
   */
  async function removeCloneOfIdleWork(row: PullRequestRow): Promise<void> {
    const [workProduct] = await db.select({ closedAt: workProducts.closedAt, sentOutAt: workProducts.sentOutAt }).from(workProducts).where(eq(workProducts.id, row.workProductId));
    const all = await db.select({ status: tasks.status, createdAt: tasks.createdAt }).from(tasks).where(and(eq(tasks.companyId, row.companyId), eq(tasks.workProductId, row.workProductId)));
    const open = all.some((task) => task.status !== "done" && task.status !== "cancelled");
    const newest = [...all].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (workProduct?.closedAt || (!open && newest?.status === "cancelled")) await dropClone(row.companyId, row.workProductId);
  }

  /**
   * A row in `pushing` with no number. GitHub may hold the pull request: an earlier create may have lost its answer. With none
   * there, only the agent has the title and the body, so the agent hears of it once.
   */
  async function pollStopped(row: PullRequestRow, now: Date): Promise<void> {
    await write(row.id, { lastPolledAt: now });
    if (!row.lastPushedSha) return;
    const repository = await repositoryOf(row.companyId, row.repositoryId);
    const found = await github.findOpenPullRequest({ ...callOf(repository, await appOf(repository)), head: branchOf(row.workProductId) });
    if (found) {
      await write(row.id, { state: stateOf(found), number: found.number, url: found.url, lastFailure: null, lastPolledAt: now });
      return;
    }
    if (row.lastFailure) return;
    await write(row.id, { lastFailure: say.notOpened });
    await tellEngineer(row, say.notOpened, `not_opened:${row.id}:${row.lastPushedSha}`);
  }

  return {
    /**
     * Reads GitHub for the open pull requests that are due: each minute while a preview builds or a draft waits to leave
     * draft, each 5 minutes otherwise. A phase runs inside the scheduler's tick, so one tick reads a bounded number,
     * and the oldest read goes first. A failure on one pull request stops only that one.
     */
    async poll(now: Date): Promise<number> {
      const started = Date.now();
      const due = (limitMs: number) => or(isNull(pullRequests.lastPolledAt), sql`${pullRequests.lastPolledAt} <= ${new Date(now.getTime() - limitMs).toISOString()}::timestamptz`);
      const rows = await db
        .select({ pull: pullRequests })
        .from(pullRequests)
        .innerJoin(workProducts, eq(workProducts.id, pullRequests.workProductId))
        .leftJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
        .where(
          and(
            inArray(pullRequests.state, ["draft", "ready", "pushing"]),
            or(
              and(or(eq(pullRequests.previewState, "building"), and(eq(pullRequests.state, "draft"), eq(pipelineStages.advancedByServer, true))), due(BUILDING_POLL_MS)),
              due(SETTLED_POLL_MS),
            ),
          ),
        )
        .orderBy(sql`${pullRequests.lastPolledAt} asc nulls first`, asc(pullRequests.id))
        .limit(POLL_BATCH);
      let read = 0;
      for (const { pull: row } of rows) {
        if (running.has(row.workProductId)) continue;
        if (Date.now() - started > POLL_BUDGET_MS) break;
        // A row that a poll starts to read counts as read, so a pull request that keeps failing cannot hold the head of the queue.
        await write(row.id, { lastPolledAt: now });
        read += 1;
        try {
          if (row.number === null) await pollStopped(row, now);
          else await pollOne(row, now);
        } catch (err) {
          log.warn("a pull request poll failed", { companyId: row.companyId, workProductId: row.workProductId, kind: err instanceof Error ? err.constructor.name : "unknown", ...(err instanceof GithubApiError ? { status: err.status } : {}) });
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
      for (const { pull: row } of rows) {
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
      const task = await findTask(db, companyId, input.taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId: input.taskId });
      if (task.status === "done" || task.status === "cancelled") throw refusal(say.taskClosed);
      if (task.assigneeKind !== "agent" || task.assigneeId !== agent.agentId) throw new ForbiddenError(say.notAssigned);
      const [holder] = await db
        .select({ harness: agents.harness })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), eq(agents.id, agent.agentId)));
      // A draft can carry an instruction, so an agent with no code access must not reach the push through this tool.
      if (holder?.harness?.config.codeAccess !== true) throw new ForbiddenError(say.noCodeAccess);
      if (agent.taskId !== task.id) throw new ForbiddenError(say.otherTask);
      if (!task.repositoryId) throw refusal(say.noRepository);
      if (!task.workProductId) throw refusal(say.noWorkProduct);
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
        return { pushing: true, pullRequest: { ...summaryOf(workProductId, await findRow(companyId, workProductId), say.pushing), state: "pushing" as const } };
      };
      // This call pushed nothing, so it is no progress and it writes no wait. The first call's agent holds those.
      if (running.has(workProductId)) return { pushing: true, pullRequest: { ...summaryOf(workProductId, await findRow(companyId, workProductId), say.callAgain), state: "pushing" as const } };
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
          return { pushing: false, pullRequest: done };
        }
        return await pushingAnswer();
      } finally {
        clearTimeout(timer);
      }
    },

    /**
     * Boot, before the scheduler starts. No push outlives the process, so a row in `pushing` is a push that a restart
     * stopped. A row with a number returns to `draft`, and the poll reads its true state. A row with no number stays in
     * `pushing` with its sentence, and the poll looks on GitHub for a pull request that lost its answer.
     */
    async resetStoppedPushes(): Promise<number> {
      const rows = await db.select().from(pullRequests).where(and(eq(pullRequests.state, "pushing"), isNull(pullRequests.lastFailure)));
      for (const row of rows) {
        const sentence = row.lastPushedSha && row.number === null ? say.notOpened : say.stopped;
        await write(row.id, { ...(row.number !== null ? { state: "draft" as const } : {}), lastFailure: sentence });
        const open = await db
          .select()
          .from(tasks)
          .where(and(eq(tasks.companyId, row.companyId), eq(tasks.workProductId, row.workProductId), isNotNull(tasks.waitingOn), notInArray(tasks.status, ["done", "cancelled"])));
        const task = open.find((candidate) => candidate.assigneeKind === "agent" && candidate.assigneeId);
        if (task?.assigneeId) await tellOfFailure(row.companyId, task.id, task.assigneeId, sentence);
      }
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
        state: running.has(task.workProductId) ? "pushing" : live.state,
        comments: lists.comments,
        checks: lists.checks.map((check) => ({ ...check, untrusted: true as const })),
        statuses: lists.statuses.map((status) => ({ ...status, untrusted: true as const })),
      };
    },

    wakeWaitingTask,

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

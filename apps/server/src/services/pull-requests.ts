import { and, eq, isNotNull, isNull, notInArray } from "drizzle-orm";
import { agents, chatEndpoints, newId, pullRequests, repositories, tasks, type Database } from "@hindsight-os/db";
import { SYSTEM_ACTOR, type AgentPullRequest, type PullRequestComment, type PullRequestOpen, type PullRequestState, type PullRequestSummary, type PullRequestView } from "@hindsight-os/shared";
import { DomainError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { mergeMarks } from "../repos/runs";
import { findTask, type TaskRow } from "../repos/tasks";
import { findWorkProduct } from "../repos/work-products";
import { PULL_REQUEST_WAIT } from "./work-products";
import { NothingToPublish, PublishConflict, PushRejected, WorkflowChangeRefused, publishBranch } from "./code-publish";
import { branchOf, CloneOfOtherRepository, MirrorMismatch, readyClone, type RepositoryRef } from "./code-workspaces";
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

export interface PullRequestServiceDeps {
  db: Database;
  log: Logger;
  github: GithubClient;
  secrets: Pick<SecretsService, "readValue">;
  environments: Pick<EnvironmentService, "resolveEnvironment">;
  wakes: Pick<WakeService, "enqueue">;
  /** Puts a failed push on the task, for an agent that left before it failed. */
  comments?: Pick<TaskService, "addComment">;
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
};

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
  previewState: (row?.previewState as PullRequestSummary["previewState"] | undefined) ?? null,
  previewUrl: row?.previewUrl ?? null,
  previewPath: row?.previewPath ?? null,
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
      await write(row.id, { lastPushedSha: sha, headSha: sha, foreignTipSha, ...(input.previewPath ? { previewPath: input.previewPath } : {}), ...(sha === row.lastPushedSha ? {} : { previewState: "building" as const, previewUrl: null }) });
      let pull = row.number !== null && prior !== "closed" ? await github.updatePullRequest({ ...call, pullNumber: row.number, title: input.title, body: input.body }) : null;
      // A pull request a person closed stays closed. The new push gets a new pull request, and the old comments no longer count.
      const fresh = !pull || (pull.state === "closed" && !pull.merged);
      if (fresh) pull = await createOrFind(repository, app, branch, input);
      await write(row.id, { state: stateOf(pull!), number: pull!.number, url: pull!.url, lastFailure: null, ...(fresh ? { lastCommentId: null, failedCheckWakes: 0 } : {}) });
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

  return {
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
     * stopped. A row with a number returns to `draft`, and the poll of Task F1 reads its true state. A row with no number
     * stays in `pushing` with its sentence. Task F1 must look for such a row, because GitHub knows nothing of it.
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

    /**
     * Wakes the agent whose task waits on this work product's pull request. Answers whether a wake went in.
     *
     * The poll calls this when it finds a comment or a failed check. It writes the comment first, and `commentIds` puts that
     * comment in the prompt. `detail` names the event, so the same event wakes the agent once.
     */
    async wakeWaitingTask(companyId: string, workProductId: string, event: { detail: string; commentIds?: string[] }): Promise<boolean> {
      // The event changed what GitHub holds, so the agent's next read must reach GitHub.
      liveReads.delete(workProductId);
      const open = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId), isNotNull(tasks.waitingOn), notInArray(tasks.status, ["done", "cancelled"])));
      const task: TaskRow | undefined = open.find((candidate) => candidate.assigneeKind === "agent" && candidate.assigneeId);
      if (!task?.assigneeId) return false;
      const outcome = await deps.wakes.enqueue(null, { companyId, agentId: task.assigneeId, taskId: task.id, reason: "commented", detail: event.detail, requestedBy: null, payload: event.commentIds ? { commentIds: event.commentIds } : {} });
      return outcome.kind !== "refused" && outcome.kind !== "duplicate";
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

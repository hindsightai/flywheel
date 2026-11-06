import { and, eq, isNotNull, isNull, notInArray } from "drizzle-orm";
import { agents, chatEndpoints, newId, pullRequests, repositories, tasks, type Database } from "@hindsight-os/db";
import type { AgentPullRequest, PullRequestComment, PullRequestOpen, PullRequestState, PullRequestSummary, PullRequestView } from "@hindsight-os/shared";
import { DomainError, ConflictError, ForbiddenError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import { mergeMarks } from "../repos/runs";
import { findTask, type TaskRow } from "../repos/tasks";
import { findWorkProduct } from "../repos/work-products";
import { PULL_REQUEST_WAIT } from "./work-products";
import { NothingToPublish, PublishConflict, PushRejected, WorkflowChangeRefused, publishBranch } from "./code-publish";
import { branchOf, MirrorMismatch, readyClone, type RepositoryRef } from "./code-workspaces";
import type { EnvironmentService } from "./environments";
import { GithubApiError, githubCredentialRejected, type GithubAppIdentity, type GithubClient, type GithubPullRequest } from "./github";
import type { SecretsService } from "./secrets";
import type { WakeService } from "./wakes";

type RepositoryRow = typeof repositories.$inferSelect;
type PullRequestRow = typeof pullRequests.$inferSelect;

/** How long a tool call waits for a push. After this the tool answers "pushing", and the work goes on. */
const OPEN_WAIT_MS = 30_000;

export interface PullRequestServiceDeps {
  db: Database;
  log: Logger;
  github: GithubClient;
  secrets: Pick<SecretsService, "readValue">;
  environments: Pick<EnvironmentService, "resolveEnvironment">;
  wakes: Pick<WakeService, "enqueue">;
  instanceDir: string | undefined;
  repositoryUrl?: (repository: { owner: string; name: string }) => string;
  openWaitMs?: number;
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
  /** The sentence of the last failed push, for an agent that got the "pushing" answer. A restart loses it, and the row then says the push did not finish. */
  const lastFailure = new Map<string, string>();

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

  async function pushAndOpen(row: PullRequestRow, prior: PullRequestState, repository: RepositoryRow, clone: string, input: PullRequestOpen): Promise<PullRequestSummary> {
    const { companyId, workProductId } = row;
    let pushed = false;
    try {
      const app = await appOf(repository);
      const token = await github.mintRepositoryToken({ app, installationId: repository.installationId, repo: repository.name });
      const { sha, branch } = await publishBranch({ instanceDir: deps.instanceDir, companyId, workProductId, repo: clone, repository: refOf(repository), lastPushedSha: row.lastPushedSha, token });
      pushed = true;
      // Before GitHub is called again, so a failed call does not lose the commit. A new commit also ends the old preview, so a person never sees the old page.
      await write(row.id, { lastPushedSha: sha, headSha: sha, ...(sha === row.lastPushedSha ? {} : { previewState: "building" as const, previewUrl: null }) });
      const call = callOf(repository, app);
      let pull = row.number !== null && prior !== "closed" ? await github.updatePullRequest({ ...call, pullNumber: row.number, title: input.title, body: input.body }) : null;
      // A pull request a person closed stays closed. The new push gets a new pull request, and the old comments no longer count.
      const fresh = !pull || (pull.state === "closed" && !pull.merged);
      if (fresh) pull = await createOrFind(repository, app, branch, input);
      await write(row.id, { state: stateOf(pull!), number: pull!.number, url: pull!.url, ...(fresh ? { lastCommentId: null, failedCheckWakes: 0 } : {}) });
      lastFailure.delete(workProductId);
      log.info("a pull request was opened or updated", { companyId, workProductId, number: pull!.number });
      return summaryOf(workProductId, await findRow(companyId, workProductId), null);
    } catch (err) {
      const answer = refusalOf(err, pushed);
      log.warn("a pull request call failed", { companyId, workProductId, code: answer.code, kind: err instanceof Error ? err.constructor.name : "unknown", ...(err instanceof GithubApiError ? { status: err.status } : {}) });
      const now = await findRow(companyId, workProductId);
      // A row with no commit and no number holds nothing, so a failed first try leaves none.
      if (now && now.number === null && now.lastPushedSha === null) await db.delete(pullRequests).where(eq(pullRequests.id, now.id));
      else if (now) await write(now.id, { state: prior });
      lastFailure.set(workProductId, answer.message);
      throw answer;
    }
  }

  /** The note for a reader. A push that runs now, a failed push, and a push a restart stopped each say so. */
  function noteOf(workProductId: string, row: PullRequestRow | null): string | null {
    if (running.has(workProductId)) return say.pushing;
    const failure = lastFailure.get(workProductId);
    if (failure) return failure;
    if (!row) return say.none;
    if (row.state !== "pushing") return null;
    return row.lastPushedSha && row.number === null ? say.notOpened : say.stopped;
  }

  /** Reads GitHub. A failed call leaves the stored row and empty lists, with a note that says so. */
  async function liveOf(row: PullRequestRow | null, withComments: boolean) {
    const empty = { checks: [], statuses: [], comments: [] as PullRequestComment[], state: (row?.state as PullRequestState | undefined) ?? null, note: null as string | null };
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
      if (task.assigneeKind !== "agent" || task.assigneeId !== agent.agentId) throw new ForbiddenError(say.notAssigned);
      const [caller] = await db
        .select({ harness: agents.harness })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), eq(agents.id, agent.agentId)));
      // A draft can carry an instruction, so an agent with no code access must not reach the push through this tool.
      if (caller?.harness?.config.codeAccess !== true) throw new ForbiddenError(say.noCodeAccess);
      if (agent.taskId !== task.id) throw new ForbiddenError(say.otherTask);
      if (!task.repositoryId) throw refusal(say.noRepository);
      if (!task.workProductId) throw refusal(say.noWorkProduct);
      const workProductId = task.workProductId;
      const environment = await deps.environments.resolveEnvironment(companyId, agent.agentId);
      if (environment.driver !== "local") throw refusal(say.notLocal);
      const clone = readyClone({ instanceDir: deps.instanceDir, companyId, workProductId });
      if (!clone) throw refusal(say.noClone);
      const repository = await repositoryOf(companyId, task.repositoryId);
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
      /** The agent left on the "pushing" answer, so no refusal reached it. A wake tells it to read the outcome. */
      let answeredPushing = false;
      const pushingAnswer = async () => {
        answeredPushing = true;
        await madeProgress();
        return { pushing: true, pullRequest: { ...summaryOf(workProductId, await findRow(companyId, workProductId), say.pushing), state: "pushing" as const } };
      };
      if (running.has(workProductId)) return pushingAnswer();
      // No await lies between the check above and `running.set` below, so a second call always sees this push.
      const work = (async () => {
        await db.insert(pullRequests).values({ id: newId(), companyId, repositoryId: repository.id, workProductId, state: "pushing" }).onConflictDoNothing({ target: pullRequests.workProductId });
        const row = await findRow(companyId, workProductId);
        if (!row) throw unavailable(say.unreachable);
        if (row.state === "merged") throw new ConflictError(say.merged);
        const prior = row.state as PullRequestState;
        await write(row.id, { state: "pushing", ...(input.previewPath ? { previewPath: input.previewPath } : {}) });
        return pushAndOpen(row, prior, repository, clone, input);
      })();
      lastFailure.delete(workProductId);
      const tracked = work.finally(() => running.delete(workProductId));
      running.set(workProductId, tracked);
      // The caller may leave before the push ends. The failure is already in `lastFailure`, and get_pull_request reads it.
      tracked.catch(async () => {
        if (!answeredPushing) return;
        await deps.wakes.enqueue(null, { companyId, agentId: agent.agentId, taskId: task.id, reason: "commented", detail: `push_failed:${newId()}`, requestedBy: null, payload: {} }).catch((err: unknown) => {
          log.warn("a failed push woke nobody", { companyId, workProductId, kind: err instanceof Error ? err.constructor.name : "unknown" });
        });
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

    /** get_pull_request. Comment text comes from GitHub, so each comment is marked untrusted. */
    async read(companyId: string, taskId: string): Promise<AgentPullRequest> {
      const task = await findTask(db, companyId, taskId);
      if (!task) throw new NotFoundError("Task not found", { taskId });
      if (!task.workProductId) throw refusal(say.noWorkProduct);
      const row = await findRow(companyId, task.workProductId);
      const live = await liveOf(row, true);
      const { state: _state, note: _note, ...lists } = live;
      return { ...summaryOf(task.workProductId, row, noteOf(task.workProductId, row) ?? live.note), state: running.has(task.workProductId) ? "pushing" : live.state, ...lists };
    },

    /**
     * Wakes the agent whose task waits on this work product's pull request. Answers whether a wake went in.
     *
     * The poll calls this when it finds a comment or a failed check. It writes the comment first, and `commentIds` puts that
     * comment in the prompt. `detail` names the event, so the same event wakes the agent once.
     */
    async wakeWaitingTask(companyId: string, workProductId: string, event: { detail: string; commentIds?: string[] }): Promise<boolean> {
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
      return { ...summaryOf(workProductId, row, live.note), state: live.state, checks: live.checks, statuses: live.statuses };
    },
  };
}

export type PullRequestService = ReturnType<typeof createPullRequestService>;

import { createHmac, createSign, timingSafeEqual } from "node:crypto";

/**
 * GitHub, as a seam.
 *
 * The same two halves as the Slack seam, in the same order and for the same reason: `verifyGithubSignature`
 * comes first because everything below it is a decision made about a payload, and a payload from the open
 * internet is not worth a decision until the bytes have been checked. The client half is an interface so a test
 * can answer for GitHub without one being reachable.
 *
 * What makes GitHub different from Slack, and it is the only difference that matters here: there is no standing
 * token. A GitHub App holds a private key, signs a short assertion with it, and trades that assertion for an
 * installation token that lasts an hour. So the credential in the vault is a PEM, not a bearer string, and every
 * call below mints its own token rather than being handed one.
 */

const GITHUB_API = "https://api.github.com";
const GITHUB_WEB = "https://github.com";

/** The longest one GitHub call may take. A poll runs inside the scheduler tick, so a call cannot wait without limit. */
const GITHUB_CALL_TIMEOUT_MS = 15_000;

/** The most pages one sorted list call reads. 100 rows a page, so a list stops at 1,000 rows. These lists are newest first, so the rows dropped are the oldest. */
const GITHUB_MAX_PAGES = 10;

/** The most pages a list that GitHub cannot sort may use. Past it the call throws, because the rows dropped would be the newest. */
const GITHUB_MAX_UNSORTED_PAGES = 30;

/** What GitHub's REST API wants on every request, and the version it should be read as. */
const API_HEADERS = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "hindsight-os" } as const;

/** Why a request was not believed. A code, because none of this is ever shown to anybody. */
export type GithubSignatureFailure = "missing_header" | "signature_mismatch";
export type GithubSignatureResult = { ok: true } | { ok: false; reason: GithubSignatureFailure };

/**
 * Is this request from GitHub?
 *
 * Takes the raw body as text and never an object, which is the whole point: GitHub signs the bytes it sent, so a
 * body that has been through `JSON.parse` and back cannot be checked against the signature, and a caller holding
 * a parsed object has already done the thing this function exists to gate.
 *
 * Unlike Slack, GitHub signs the body alone — there is no timestamp in the signed string and therefore no replay
 * window to enforce here. The guard against a replay is `X-GitHub-Delivery` and the unique index on
 * `chat_deliveries`, not the clock; pretending otherwise by inventing a tolerance would be theatre.
 *
 * The comparison is `timingSafeEqual` over equal-length buffers. A `===` here would leak the expected digest one
 * byte at a time to anyone willing to time the responses, and the expected digest is enough to forge a request.
 */
export function verifyGithubSignature(input: { rawBody: string; signature: string | undefined; webhookSecret: string }): GithubSignatureResult {
  const { rawBody, signature, webhookSecret } = input;
  if (!signature) return { ok: false, reason: "missing_header" };
  const expected = `sha256=${createHmac("sha256", webhookSecret).update(rawBody, "utf8").digest("hex")}`;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  // timingSafeEqual throws on a length mismatch, which would itself be a side channel; a wrong length is simply wrong.
  if (a.length !== b.length) return { ok: false, reason: "signature_mismatch" };
  return timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: "signature_mismatch" };
}

/**
 * What GitHub hands back when it has created an App for us.
 *
 * Told to us exactly once, in the answer to a single call, and three of the five fields are credentials. This is
 * the one moment in the GitHub flow where a secret crosses this process, which is why the conversion call and
 * the vault write are adjacent in `chat-channels.ts` with nothing between them.
 */
export interface GithubAppRegistration {
  appId: string;
  /** The App's URL name. The bot that speaks as this App is `<slug>[bot]`, which is how it recognises itself. */
  slug: string;
  privateKey: string;
  webhookSecret: string;
  clientId: string;
  clientSecret: string;
}

/** The App's own identity, as every call below needs it: an id to issue the assertion by, and the key to sign it. */
export interface GithubAppIdentity {
  appId: string;
  privateKey: string;
}

/**
 * One installation of the App, as GitHub describes it.
 *
 * `accountLogin` is the organization or person the App was installed *on*, which is not in general the person who
 * installed it — see `installerLogin`.
 */
export interface GithubInstallation {
  installationId: string;
  accountLogin: string;
  accountExternalId: string;
  targetType: "User" | "Organization";
  repositorySelection: "all" | "selected";
  /** What the installation may do, as GitHub reports it: a permission name to `read` or `write`. */
  permissions?: Record<string, string>;
  /**
   * The person who installed, on the only evidence GitHub gives us that is worth acting on.
   *
   * Non-null only when the App went onto somebody's own account, because then the account *is* the installer and
   * this answer came back over an authenticated App-to-GitHub call. An organization install names the
   * organization and no human at all, so it is null. GitHub does name a person in the `installation` webhook's
   * sender, and that is deliberately not read: a webhook body is a claim arriving at an unauthenticated door, and
   * nothing in this product turns a claim like that into an identity.
   */
  installerLogin: string | null;
  installerExternalId: string | null;
}

export interface GithubRepository {
  fullName: string;
  private: boolean;
}

/** Who the call is made as: the App, one installation, and the repository the call is about. */
interface GithubRepositoryCall {
  app: GithubAppIdentity;
  installationId: string;
  owner: string;
  repo: string;
}

/** A pull request as the server needs it. `nodeId` is GitHub's GraphQL id, which only the ready-for-review call uses. */
export interface GithubPullRequest {
  number: number;
  url: string;
  nodeId: string;
  state: "open" | "closed";
  merged: boolean;
  draft: boolean;
  /** The tip of the pull request's branch. */
  headSha: string;
  /** The branch it merges into. */
  baseRef: string;
}

/** Who wrote a comment. `authorType` is GitHub's own word: `User`, `Bot` or `Organization`. A poll uses it to skip bots. */
interface GithubAuthored {
  id: string;
  body: string;
  authorLogin: string;
  authorId: string;
  authorType: string;
}

/** A general comment on the pull request's conversation. */
export interface GithubIssueComment extends GithubAuthored {
  createdAt: string;
}

/** The summary a person leaves when they submit a review. `state` is GitHub's word, such as `APPROVED` or `CHANGES_REQUESTED`. */
export interface GithubPullRequestReview extends GithubAuthored {
  state: string;
  submittedAt: string;
}

/** An inline comment on the diff. */
export interface GithubReviewComment extends GithubAuthored {
  /** The root comment of the thread this comment is in. Null when this comment starts a thread. */
  inReplyToId: string | null;
  path: string;
  createdAt: string;
}

export interface GithubCheckRun {
  name: string;
  /** GitHub's own word: `queued`, `in_progress` or `completed`. */
  status: string;
  /** Null until the run completes. */
  conclusion: string | null;
}

export interface GithubCommitStatus {
  context: string;
  /** GitHub's own word: `pending`, `success`, `failure` or `error`. */
  state: string;
}

/** The newest deployment for a commit, with its newest status. */
export interface GithubDeployment {
  id: string;
  environment: string;
  /** The newest status's state, such as `in_progress` or `success`. Null when the deployment has no status yet. */
  state: string | null;
  url: string | null;
}

/** The review comment this channel just wrote, so the pair can be recorded. */
export interface GithubPostedComment {
  commentId: string;
}

/**
 * The calls this slice makes against GitHub, and no others.
 *
 * Narrow on purpose, exactly as the Slack seam is: a connector interface wide enough to be convenient is one
 * nobody can read to find out what a channel is able to do to somebody's repositories. Four calls — finish a
 * registration, read an installation, list what it reaches, and say one thing in a review thread.
 */
export interface GithubClient {
  /** Trade the temporary code GitHub's browser redirect carried for the App it just created. */
  convertAppManifest(input: { code: string }): Promise<GithubAppRegistration>;
  /**
   * Every live installation of this App, asked as the App itself.
   *
   * This is how an install is discovered rather than believed. GitHub sends the browser back to the App's setup
   * URL carrying an installation id, and that id is a number in a query string on a request nobody signed — so
   * it is ignored, and the installation is read from GitHub directly instead. A suspended installation is not
   * returned: it is an install an account owner has switched off, and treating it as live would reopen a door
   * they closed.
   */
  listInstallations(input: { app: GithubAppIdentity }): Promise<GithubInstallation[]>;
  /**
   * A token for one named repository, as the raw string.
   *
   * The token has no `Bearer ` prefix. Git takes the bare token as a password, and a header prefix makes the push fail.
   * The caller must not log it or store it.
   */
  mintRepositoryToken(input: { app: GithubAppIdentity; installationId: string; repo: string }): Promise<string>;
  /** Open a draft pull request. */
  createPullRequest(input: GithubRepositoryCall & { head: string; base: string; title: string; body: string }): Promise<GithubPullRequest>;
  updatePullRequest(input: GithubRepositoryCall & { pullNumber: number; title?: string; body?: string; state?: "open" | "closed" }): Promise<GithubPullRequest>;
  /**
   * Merge a pull request. With `sha`, GitHub merges only when the head is that commit. Branch protection applies, and a
   * refusal throws a `GithubApiError` with GitHub's message.
   */
  mergePullRequest(input: GithubRepositoryCall & { pullNumber: number; method: "merge" | "squash" | "rebase"; sha?: string }): Promise<{ sha: string | null }>;
  /** The open pull request from a branch of this repository, or null. A create that lost its answer finds its result here. */
  findOpenPullRequest(input: GithubRepositoryCall & { head: string }): Promise<GithubPullRequest | null>;
  /** Take a pull request out of draft. REST has no call for it, so this sends the GraphQL mutation `markPullRequestReadyForReview`. */
  markReadyForReview(input: GithubRepositoryCall & { pullNumber: number }): Promise<void>;
  getPullRequest(input: GithubRepositoryCall & { pullNumber: number }): Promise<GithubPullRequest>;
  /**
   * Inline comments on the diff, newest first.
   *
   * The three comment calls all return the newest first. Only this one asks GitHub to sort that way. The other two
   * cannot sort, so see their notes.
   */
  listReviewComments(input: GithubRepositoryCall & { pullNumber: number }): Promise<GithubReviewComment[]>;
  /**
   * General comments on the conversation, newest first.
   *
   * GitHub cannot sort this list and always sends the oldest first. The client reads every page and reverses the
   * result. Past 30 pages (3,000 comments) it throws `too_many_pages`, so a poll fails loudly and never drops the newest.
   */
  listIssueComments(input: GithubRepositoryCall & { pullNumber: number }): Promise<GithubIssueComment[]>;
  /** Review summaries, newest first. Same limit and same behavior as `listIssueComments`: no sort from GitHub, reversed here. */
  listPullRequestReviews(input: GithubRepositoryCall & { pullNumber: number }): Promise<GithubPullRequestReview[]>;
  listCheckRuns(input: GithubRepositoryCall & { sha: string }): Promise<GithubCheckRun[]>;
  /** The newest status for each context. */
  listCommitStatuses(input: GithubRepositoryCall & { sha: string }): Promise<GithubCommitStatus[]>;
  /** The newest deployment for the commit, then its newest status. Null when the host recorded no deployment. */
  latestDeployment(input: GithubRepositoryCall & { sha: string }): Promise<GithubDeployment | null>;
  /** The repositories the installation covers, read live. Nothing about this list is stored. */
  listRepositories(input: { app: GithubAppIdentity; installationId: string }): Promise<{ selection: "all" | "selected"; items: GithubRepository[] }>;
  /** The repository's default branch, and whether GitHub protects that branch. */
  readRepository(input: GithubRepositoryCall): Promise<{ defaultBranch: string; protected: boolean }>;
  /**
   * Reply inside an existing review-comment thread.
   *
   * The only way this channel writes to a pull request, and deliberately the narrowest one: a reply needs the
   * thread's root comment and nothing else, where opening a *new* review comment would need a commit sha, a file
   * path and a line — three chances to write a remark onto the wrong line of somebody's diff.
   */
  replyToReviewComment(input: { app: GithubAppIdentity; installationId: string; owner: string; repo: string; pullNumber: number; commentId: string; body: string }): Promise<GithubPostedComment>;
}

/**
 * GitHub refused the call. The status is carried. GitHub's own sentence is not copy this product wrote, so no log line
 * writes `githubMessage`. Only a refused merge or close gives it to the agent, because it names the rule that refused.
 */
export class GithubApiError extends Error {
  constructor(
    readonly status: number,
    readonly githubCode: string,
    /** Set on a rate limit: how long GitHub asked us to wait. */
    readonly retryAfterMs: number | null = null,
    /** The `message` of GitHub's answer, with no control characters and at most 500 characters. Null when it had none. */
    readonly githubMessage: string | null = null,
  ) {
    super("github refused the call");
    this.name = "GithubApiError";
  }
}

/** The `message` field of a GitHub error body, made safe to show. Null when the body has none. */
function messageOf(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { message?: unknown };
    if (typeof parsed.message !== "string") return null;
    // eslint-disable-next-line no-control-regex -- this removes control characters.
    const clean = parsed.message.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
    return clean === "" ? null : clean;
  } catch {
    return null;
  }
}

/** 401 and 403 are the two an operator has something to do about: the key was rejected, or the App was removed. */
export const githubCredentialRejected = (err: unknown): boolean => err instanceof GithubApiError && err.retryAfterMs === null && (err.status === 401 || err.status === 403 || err.status === 404);

/** How long a refused call asks us to wait, or null when it is no rate limit. A rate limit answers 429, or 403 with these headers. */
function rateLimitOf(response: { status: number; headers?: Headers }, now: Date): number | null {
  if (response.status !== 429 && response.status !== 403) return null;
  const headers = response.headers;
  const seconds = Number(headers?.get("retry-after"));
  if (headers?.get("retry-after") && Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const reset = Number(headers?.get("x-ratelimit-reset"));
  if (headers?.get("x-ratelimit-remaining") === "0" && Number.isFinite(reset)) return Math.max(0, reset * 1000 - now.getTime());
  return response.status === 429 ? 60_000 : null;
}

/**
 * The App's assertion: a JWT, signed with the private key, that says only "I am this App, for the next few
 * minutes". RS256 because that is the only algorithm GitHub accepts here, and nine minutes because ten is the
 * documented ceiling and a clock a minute fast would push an exact ten over it.
 */
function appAssertion(app: GithubAppIdentity, now: Date): string {
  const issued = Math.floor(now.getTime() / 1000) - 60;
  const header = { alg: "RS256", typ: "JWT" };
  const payload = { iat: issued, exp: issued + 540, iss: app.appId };
  const encode = (value: unknown): string => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
  const signingInput = `${encode(header)}.${encode(payload)}`;
  const signature = createSign("RSA-SHA256").update(signingInput).sign(app.privateKey).toString("base64url");
  return `${signingInput}.${signature}`;
}

/**
 * The real client.
 *
 * Every call that touches a repository goes through `asInstallation`, which mints a fresh token. No cache: a
 * token lives an hour, a cache of them is a cache of credentials, and this product makes a handful of GitHub
 * calls a day.
 */
export function createGithubClient(deps: { fetch?: typeof fetch; now?: () => Date } = {}): GithubClient {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? ((): Date => new Date());

  async function call<T>(path: string, init: { method: "GET" | "POST" | "PATCH" | "PUT"; authorization: string | null; body?: unknown }): Promise<T> {
    try {
      const response = await doFetch(`${GITHUB_API}${path}`, {
        method: init.method,
        headers: {
          ...API_HEADERS,
          ...(init.authorization ? { authorization: init.authorization } : {}),
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        },
        // A redirect is followed by re-sending the Authorization header somewhere we did not choose. Never.
        redirect: "error",
        // A slow GitHub must not hold a scheduler tick. The abort becomes a 504 below.
        signal: AbortSignal.timeout(GITHUB_CALL_TIMEOUT_MS),
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
      if (!response.ok) {
        // The status is the fact. GitHub's `message` goes on the error for the one path that shows it to the agent.
        const text = await response.text().catch(() => "");
        throw new GithubApiError(response.status, `http_${response.status}`, rateLimitOf(response, now()), messageOf(text));
      }
      return (await response.json()) as T;
    } catch (err) {
      // The timeout can fire while the body is read too, so the catch covers the whole call.
      if (err instanceof Error && err.name === "TimeoutError") throw new GithubApiError(504, "timeout");
      throw err;
    }
  }

  /**
   * The hour-long token for one installation. Minted per call; never stored and never logged.
   *
   * `repositories` narrows the token to the one repository the call is about, when the call is about one. A token
   * can only ever subtract from what the installation already granted, so this cannot escalate anything — but a
   * token that reaches every repository an account owns, in order to write one comment, is a credential far wider
   * than the work.
   */
  async function mintToken(app: GithubAppIdentity, installationId: string, repository?: string): Promise<string> {
    const minted = await call<{ token?: string }>(`/app/installations/${encodeURIComponent(installationId)}/access_tokens`, {
      method: "POST",
      authorization: `Bearer ${appAssertion(app, now())}`,
      ...(repository ? { body: { repositories: [repository] } } : {}),
    });
    if (!minted.token) throw new GithubApiError(502, "no_installation_token");
    return minted.token;
  }

  /** The same token as an Authorization header value. */
  async function asInstallation(app: GithubAppIdentity, installationId: string, repository?: string): Promise<string> {
    return `Bearer ${await mintToken(app, installationId, repository)}`;
  }

  /** The path of one repository. Owner and name come from rows we wrote, but they still go in encoded. */
  const repoPath = (owner: string, repo: string): string => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  /** Read a list page by page, until a page is short or the page limit is reached. */
  async function readPages<T>(path: string, authorization: string, rows: (page: unknown) => T[], options: { unsorted?: boolean } = {}): Promise<T[]> {
    const all: T[] = [];
    const limit = options.unsorted ? GITHUB_MAX_UNSORTED_PAGES : GITHUB_MAX_PAGES;
    for (let page = 1; page <= limit; page += 1) {
      const body = await call<unknown>(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`, { method: "GET", authorization });
      const got = rows(body);
      all.push(...got);
      if (got.length < 100) return all;
    }
    // A full last page means there may be more. In a sorted list the missing rows are the oldest. In a list GitHub cannot sort they are the newest.
    if (options.unsorted) throw new GithubApiError(502, "too_many_pages");
    return all;
  }

  type RawAuthored = { id?: number; body?: string | null; user?: { login?: string; id?: number; type?: string } | null };
  const toAuthored = (row: RawAuthored): GithubAuthored | null =>
    row.id === undefined || !row.user?.login || row.user.id === undefined
      ? null
      : { id: String(row.id), body: row.body ?? "", authorLogin: row.user.login, authorId: String(row.user.id), authorType: row.user.type ?? "User" };

  type RawPull = { number?: number; html_url?: string; node_id?: string; state?: string; merged?: boolean; merged_at?: string | null; draft?: boolean; head?: { sha?: string }; base?: { ref?: string } };
  const toPullRequest = (raw: RawPull): GithubPullRequest => {
    if (raw.number === undefined || !raw.html_url || !raw.node_id || !raw.head?.sha) throw new GithubApiError(502, "incomplete_pull_request");
    return {
      number: raw.number,
      url: raw.html_url,
      nodeId: raw.node_id,
      state: raw.state === "closed" ? "closed" : "open",
      merged: raw.merged === true || Boolean(raw.merged_at),
      draft: raw.draft === true,
      headSha: raw.head.sha,
      baseRef: raw.base?.ref ?? "",
    };
  };

  /** One installation, read out of GitHub's own shape. Both the list and the single read answer this. */
  const toInstallation = (payload: {
    id?: number;
    account?: { login?: string; id?: number };
    target_type?: string;
    repository_selection?: string;
    suspended_at?: string | null;
    permissions?: Record<string, string>;
  }): GithubInstallation | null => {
    if (!payload.id || !payload.account?.login || payload.account.id === undefined) return null;
    const targetType = payload.target_type === "Organization" ? "Organization" : "User";
    // An install on a person's own account names that person; an organization install names no human at all.
    const installer = targetType === "User" ? { login: payload.account.login, id: String(payload.account.id) } : null;
    return {
      installationId: String(payload.id),
      accountLogin: payload.account.login,
      accountExternalId: String(payload.account.id),
      targetType,
      repositorySelection: payload.repository_selection === "all" ? "all" : "selected",
      ...(payload.permissions ? { permissions: payload.permissions } : {}),
      installerLogin: installer?.login ?? null,
      installerExternalId: installer?.id ?? null,
    };
  };

  return {
    async convertAppManifest({ code }) {
      const payload = await call<{
        id?: number;
        slug?: string;
        pem?: string;
        webhook_secret?: string;
        client_id?: string;
        client_secret?: string;
      }>(`/app-manifests/${encodeURIComponent(code)}/conversions`, { method: "POST", authorization: null });
      if (!payload.id || !payload.slug || !payload.pem || !payload.webhook_secret || !payload.client_id || !payload.client_secret) {
        throw new GithubApiError(502, "incomplete_registration");
      }
      return {
        appId: String(payload.id),
        slug: payload.slug,
        privateKey: payload.pem,
        webhookSecret: payload.webhook_secret,
        clientId: payload.client_id,
        clientSecret: payload.client_secret,
      };
    },

    async listInstallations({ app }) {
      const payload = await call<Array<{ id?: number; account?: { login?: string; id?: number }; target_type?: string; repository_selection?: string; suspended_at?: string | null; permissions?: Record<string, string> }>>(
        "/app/installations?per_page=100",
        { method: "GET", authorization: `Bearer ${appAssertion(app, now())}` },
      );
      return (payload ?? []).filter((row) => !row.suspended_at).flatMap((row) => {
        const installation = toInstallation(row);
        return installation ? [installation] : [];
      });
    },

    async listRepositories({ app, installationId }) {
      const authorization = await asInstallation(app, installationId);
      let selection: "all" | "selected" = "selected";
      // The count of rows GitHub sent decides whether there is a next page. Rows the filter below drops still count.
      const raw = await readPages<{ full_name?: string; private?: boolean }>("/installation/repositories", authorization, (page) => {
        const body = page as { repository_selection?: string; repositories?: Array<{ full_name?: string; private?: boolean }> };
        if (body.repository_selection === "all") selection = "all";
        return body.repositories ?? [];
      });
      return {
        selection,
        items: raw.flatMap((repo) => (repo.full_name ? [{ fullName: repo.full_name, private: repo.private === true }] : [])),
      };
    },

    async readRepository({ app, installationId, owner, repo }) {
      const authorization = await asInstallation(app, installationId, repo);
      const read = await call<{ default_branch?: string }>(repoPath(owner, repo), { method: "GET", authorization });
      const defaultBranch = read?.default_branch;
      if (!defaultBranch) throw new GithubApiError(502, "no_default_branch");
      const branch = await call<{ protected?: boolean }>(`${repoPath(owner, repo)}/branches/${encodeURIComponent(defaultBranch)}`, { method: "GET", authorization });
      return { defaultBranch, protected: branch?.protected === true };
    },

    async mintRepositoryToken({ app, installationId, repo }) {
      return mintToken(app, installationId, repo);
    },

    async createPullRequest({ app, installationId, owner, repo, head, base, title, body }) {
      const authorization = await asInstallation(app, installationId, repo);
      const raw = await call<RawPull>(`${repoPath(owner, repo)}/pulls`, { method: "POST", authorization, body: { title, body, head, base, draft: true } });
      return toPullRequest(raw);
    },

    async updatePullRequest({ app, installationId, owner, repo, pullNumber, title, body, state }) {
      const authorization = await asInstallation(app, installationId, repo);
      const raw = await call<RawPull>(`${repoPath(owner, repo)}/pulls/${pullNumber}`, {
        method: "PATCH",
        authorization,
        body: { ...(title === undefined ? {} : { title }), ...(body === undefined ? {} : { body }), ...(state === undefined ? {} : { state }) },
      });
      return toPullRequest(raw);
    },

    async mergePullRequest({ app, installationId, owner, repo, pullNumber, method, sha }) {
      const authorization = await asInstallation(app, installationId, repo);
      const raw = await call<{ sha?: string }>(`${repoPath(owner, repo)}/pulls/${pullNumber}/merge`, { method: "PUT", authorization, body: { merge_method: method, ...(sha ? { sha } : {}) } });
      return { sha: raw.sha ?? null };
    },

    async findOpenPullRequest({ app, installationId, owner, repo, head }) {
      const authorization = await asInstallation(app, installationId, repo);
      const query = new URLSearchParams({ state: "open", head: `${owner}:${head}` });
      const raw = await call<RawPull[]>(`${repoPath(owner, repo)}/pulls?${query}`, { method: "GET", authorization });
      return raw[0] ? toPullRequest(raw[0]) : null;
    },

    async markReadyForReview({ app, installationId, owner, repo, pullNumber }) {
      const authorization = await asInstallation(app, installationId, repo);
      const raw = await call<RawPull>(`${repoPath(owner, repo)}/pulls/${pullNumber}`, { method: "GET", authorization });
      const pull = toPullRequest(raw);
      const result = await call<{ errors?: unknown[] }>("/graphql", {
        method: "POST",
        authorization,
        body: {
          query: "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { id } } }",
          variables: { id: pull.nodeId },
        },
      });
      // GraphQL answers 200 with an error list. The list is GitHub's prose, so only the fact is kept.
      if (result.errors?.length) throw new GithubApiError(502, "graphql_error");
    },

    async getPullRequest({ app, installationId, owner, repo, pullNumber }) {
      const authorization = await asInstallation(app, installationId, repo);
      return toPullRequest(await call<RawPull>(`${repoPath(owner, repo)}/pulls/${pullNumber}`, { method: "GET", authorization }));
    },

    async listReviewComments({ app, installationId, owner, repo, pullNumber }) {
      const authorization = await asInstallation(app, installationId, repo);
      const raw = await readPages<RawAuthored & { in_reply_to_id?: number; path?: string; created_at?: string }>(
        `${repoPath(owner, repo)}/pulls/${pullNumber}/comments?sort=created&direction=desc`,
        authorization,
        (page) => (Array.isArray(page) ? page : []),
      );
      return raw.flatMap((row) => {
        const who = toAuthored(row);
        return who ? [{ ...who, inReplyToId: row.in_reply_to_id === undefined ? null : String(row.in_reply_to_id), path: row.path ?? "", createdAt: row.created_at ?? "" }] : [];
      });
    },

    async listIssueComments({ app, installationId, owner, repo, pullNumber }) {
      const authorization = await asInstallation(app, installationId, repo);
      const raw = await readPages<RawAuthored & { created_at?: string }>(`${repoPath(owner, repo)}/issues/${pullNumber}/comments`, authorization, (page) => (Array.isArray(page) ? page : []), {
        unsorted: true,
      });
      // GitHub sends the oldest first and cannot sort, so the list is reversed here to match the other two.
      return raw
        .flatMap((row) => {
          const who = toAuthored(row);
          return who ? [{ ...who, createdAt: row.created_at ?? "" }] : [];
        })
        .reverse();
    },

    async listPullRequestReviews({ app, installationId, owner, repo, pullNumber }) {
      const authorization = await asInstallation(app, installationId, repo);
      const raw = await readPages<RawAuthored & { state?: string; submitted_at?: string }>(`${repoPath(owner, repo)}/pulls/${pullNumber}/reviews`, authorization, (page) => (Array.isArray(page) ? page : []), {
        unsorted: true,
      });
      return raw
        .flatMap((row) => {
          const who = toAuthored(row);
          return who ? [{ ...who, state: row.state ?? "", submittedAt: row.submitted_at ?? "" }] : [];
        })
        .reverse();
    },

    async listCheckRuns({ app, installationId, owner, repo, sha }) {
      const authorization = await asInstallation(app, installationId, repo);
      const raw = await readPages<{ name?: string; status?: string; conclusion?: string | null }>(
        `${repoPath(owner, repo)}/commits/${encodeURIComponent(sha)}/check-runs`,
        authorization,
        (page) => (page as { check_runs?: Array<{ name?: string; status?: string; conclusion?: string | null }> }).check_runs ?? [],
      );
      return raw.flatMap((run) => (run.name && run.status ? [{ name: run.name, status: run.status, conclusion: run.conclusion ?? null }] : []));
    },

    async listCommitStatuses({ app, installationId, owner, repo, sha }) {
      const authorization = await asInstallation(app, installationId, repo);
      const raw = await readPages<{ context?: string; state?: string }>(`${repoPath(owner, repo)}/commits/${encodeURIComponent(sha)}/statuses`, authorization, (page) =>
        Array.isArray(page) ? page : [],
      );
      // GitHub lists the newest first, so the first row seen for a context is its current state.
      const seen = new Map<string, string>();
      for (const row of raw) if (row.context && row.state && !seen.has(row.context)) seen.set(row.context, row.state);
      return [...seen].map(([context, state]) => ({ context, state }));
    },

    async latestDeployment({ app, installationId, owner, repo, sha }) {
      const authorization = await asInstallation(app, installationId, repo);
      const deployments = await call<Array<{ id?: number; environment?: string }>>(`${repoPath(owner, repo)}/deployments?sha=${encodeURIComponent(sha)}&per_page=1`, { method: "GET", authorization });
      const newest = deployments?.[0];
      if (!newest || newest.id === undefined) return null;
      const statuses = await call<Array<{ state?: string; environment_url?: string | null }>>(`${repoPath(owner, repo)}/deployments/${newest.id}/statuses?per_page=1`, { method: "GET", authorization });
      const status = statuses?.[0];
      return { id: String(newest.id), environment: newest.environment ?? "", state: status?.state ?? null, url: status?.environment_url || null };
    },

    async replyToReviewComment({ app, installationId, owner, repo, pullNumber, commentId, body }) {
      const authorization = await asInstallation(app, installationId, repo);
      const payload = await call<{ id?: number }>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${pullNumber}/comments/${encodeURIComponent(commentId)}/replies`,
        { method: "POST", authorization, body: { body } },
      );
      if (payload.id === undefined) throw new GithubApiError(502, "no_comment_id");
      return { commentId: String(payload.id) };
    },
  };
}

/**
 * The permissions and events an App asks for, and the reason each is here.
 *
 * `metadata: read` is GitHub's mandatory floor. `pull_requests: write` opens and updates a pull request and
 * replies in a review thread. `contents: write` pushes the agent's branch. `checks`, `statuses` and `deployments`
 * are read only: the server reads CI results and the preview address and writes none of them.
 *
 * There is no `workflows: write`, on purpose. GitHub then rejects a push that changes `.github/workflows/`, so an
 * agent cannot rewrite the CI that runs its own code.
 */
export const GITHUB_APP_PERMISSIONS = { metadata: "read", pull_requests: "write", contents: "write", checks: "read", statuses: "read", deployments: "read" } as const;

/**
 * Does the installation hold every permission that coding work needs?
 *
 * An install made before the App asked for code access reports fewer permissions. `write` also satisfies `read`.
 * An installation that GitHub reports no permissions for fails the check.
 */
export function appHasCodePermissions(installation: Pick<GithubInstallation, "permissions">): boolean {
  const have = installation.permissions ?? {};
  for (const [name, level] of Object.entries(GITHUB_APP_PERMISSIONS)) {
    const got = have[name];
    if (level === "write" ? got !== "write" : got !== "read" && got !== "write") return false;
  }
  return true;
}

/**
 * The events the App subscribes to: review comments, and a change to a pull request or a check suite.
 *
 * Narrow on purpose, and it is the same rule as the permissions above. An App subscribed to more than it acts on
 * gets a copy of conversations nobody here reads. The inbound path acts only on review comments for now. It
 * acknowledges `pull_request` and `check_suite` and does nothing else with them. GitHub also delivers its own
 * lifecycle events (an install, a change of repositories) whether or not they are asked for, so the inbound path
 * has to tolerate them.
 */
export const GITHUB_APP_EVENTS = ["pull_request_review_comment", "pull_request", "check_suite"] as const;

/**
 * The description GitHub creates the App from.
 *
 * `public: false` so nobody outside the account can install it, and `request_oauth_on_install: false` because
 * this App acts as itself and never on a person's behalf — an App that asked to act as the installer would make
 * every call it ever makes ambiguous about who made it.
 *
 * `redirect_url` carries no query of its own: GitHub refuses a manifest whose redirect URL has one, which is why
 * the install's correlating state travels on the registration URL below instead. `setup_url` carries the
 * endpoint's public id *in its path*, because GitHub does not round-trip anything to a setup URL — it is a fixed
 * string baked into the App at creation, so the only way it can say which channel it belongs to is to be a
 * different URL per channel.
 */
export function githubAppManifest(input: { name: string; publicUrl: string; webhookUrl: string; redirectUrl: string; setupUrl: string }): Record<string, unknown> {
  return {
    name: input.name,
    url: input.publicUrl,
    hook_attributes: { url: input.webhookUrl, active: true },
    redirect_url: input.redirectUrl,
    setup_url: input.setupUrl,
    // Visited after a *change* to the installation too, so adding a repository later brings the operator back.
    setup_on_update: true,
    public: false,
    request_oauth_on_install: false,
    default_events: [...GITHUB_APP_EVENTS],
    default_permissions: { ...GITHUB_APP_PERMISSIONS },
  };
}

/**
 * Where the operator's browser submits that description.
 *
 * A form POST and not a link, which is why the install flow has a page of ours in the middle of it: GitHub's
 * app-creation screen takes the manifest in a form field. The state travels in this query string and comes back
 * on the redirect, which is what lets the conversion find the draft endpoint it belongs to.
 */
export function githubAppRegistrationUrl(input: { state: string; organization?: string | undefined }): string {
  const url = new URL(input.organization ? `${GITHUB_WEB}/organizations/${encodeURIComponent(input.organization)}/settings/apps/new` : `${GITHUB_WEB}/settings/apps/new`);
  url.searchParams.set("state", input.state);
  return url.toString();
}

/**
 * Where the operator goes next, once the App exists, to put it on an account.
 *
 * No state: GitHub sends the browser on to the App's own setup URL, which already names the channel. Nothing
 * about which installation resulted is taken from that return — it is read back from GitHub as the App.
 */
export const githubInstallUrl = (slug: string): string => `${GITHUB_WEB}/apps/${encodeURIComponent(slug)}/installations/new`;

/** The bot GitHub speaks as when this App writes something. The login a review comment of ours carries. */
export const githubBotLogin = (slug: string): string => `${slug}[bot]`;

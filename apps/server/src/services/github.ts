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
  /** The repositories the installation covers, read live. Nothing about this list is stored. */
  listRepositories(input: { app: GithubAppIdentity; installationId: string }): Promise<{ selection: "all" | "selected"; items: GithubRepository[] }>;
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
 * GitHub refused the call. The status is carried and the body is not: GitHub's own sentence is not copy this
 * product wrote, and it reaches a log line and, in one path, an endpoint's `message_params`.
 */
export class GithubApiError extends Error {
  constructor(
    readonly status: number,
    readonly githubCode: string,
  ) {
    super("github refused the call");
    this.name = "GithubApiError";
  }
}

/** 401 and 403 are the two an operator has something to do about: the key was rejected, or the App was removed. */
export const githubCredentialRejected = (err: unknown): boolean => err instanceof GithubApiError && (err.status === 401 || err.status === 403 || err.status === 404);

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

  async function call<T>(path: string, init: { method: "GET" | "POST"; authorization: string | null; body?: unknown }): Promise<T> {
    const response = await doFetch(`${GITHUB_API}${path}`, {
      method: init.method,
      headers: {
        ...API_HEADERS,
        ...(init.authorization ? { authorization: init.authorization } : {}),
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      // A redirect is followed by re-sending the Authorization header somewhere we did not choose. Never.
      redirect: "error",
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    if (!response.ok) {
      // The body is read and dropped rather than attached: it is GitHub's prose, and the status is the fact.
      await response.text().catch(() => "");
      throw new GithubApiError(response.status, `http_${response.status}`);
    }
    return (await response.json()) as T;
  }

  /**
   * The hour-long token for one installation. Minted per call; never stored and never logged.
   *
   * `repositories` narrows the token to the one repository the call is about, when the call is about one. A token
   * can only ever subtract from what the installation already granted, so this cannot escalate anything — but a
   * token that reaches every repository an account owns, in order to write one comment, is a credential far wider
   * than the work.
   */
  async function asInstallation(app: GithubAppIdentity, installationId: string, repository?: string): Promise<string> {
    const minted = await call<{ token?: string }>(`/app/installations/${encodeURIComponent(installationId)}/access_tokens`, {
      method: "POST",
      authorization: `Bearer ${appAssertion(app, now())}`,
      ...(repository ? { body: { repositories: [repository] } } : {}),
    });
    if (!minted.token) throw new GithubApiError(502, "no_installation_token");
    return `Bearer ${minted.token}`;
  }

  /** One installation, read out of GitHub's own shape. Both the list and the single read answer this. */
  const toInstallation = (payload: {
    id?: number;
    account?: { login?: string; id?: number };
    target_type?: string;
    repository_selection?: string;
    suspended_at?: string | null;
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
      const payload = await call<Array<{ id?: number; account?: { login?: string; id?: number }; target_type?: string; repository_selection?: string; suspended_at?: string | null }>>(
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
      const payload = await call<{ repository_selection?: string; repositories?: Array<{ full_name?: string; private?: boolean }> }>("/installation/repositories?per_page=100", {
        method: "GET",
        authorization,
      });
      return {
        selection: payload.repository_selection === "all" ? "all" : "selected",
        items: (payload.repositories ?? []).flatMap((repo) => (repo.full_name ? [{ fullName: repo.full_name, private: repo.private === true }] : [])),
      };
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
 * Deliberately the smallest set that makes taking part in a review possible. `pull_requests: write` is what lets
 * it reply; `metadata: read` is GitHub's mandatory floor. No `contents`, so this App cannot read a line of
 * anybody's source — it sees the review comments GitHub pushes to it and nothing it was not handed.
 */
export const GITHUB_APP_PERMISSIONS = { metadata: "read", pull_requests: "write" } as const;

/**
 * One event: the review comments this channel exists for.
 *
 * Narrow on purpose, and it is the same rule as the permissions above — an App subscribed to more than it acts on
 * is an App being handed a copy of conversations nobody here reads. GitHub delivers its own lifecycle events
 * (an install, a change of repositories) whether or not they are asked for, so the inbound path has to tolerate
 * them; that is tolerance, not a subscription.
 */
export const GITHUB_APP_EVENTS = ["pull_request_review_comment"] as const;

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

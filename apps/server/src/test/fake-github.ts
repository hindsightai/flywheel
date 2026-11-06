import { GithubApiError, type GithubAppRegistration, type GithubClient, type GithubInstallation, type GithubRepository } from "../services/github";

/**
 * GitHub, answered in-process.
 *
 * Stands in for an account the way `createFakeSlack` stands in for a workspace: nothing leaves this process, and
 * the record of what GitHub was asked to do is the thing a test asserts on. The webhook secret it hands back at
 * registration is the one a test then signs its payloads with, which is what makes the signature tests real
 * rather than a check against a constant both sides were told.
 */
export const FAKE_GITHUB_WEBHOOK_SECRET = "a-webhook-secret-only-github-and-we-know";

export function createFakeGithub() {
  const replies: Array<{ owner: string; repo: string; pullNumber: number; commentId: string; body: string; installationId: string }> = [];
  const conversions: Array<{ code: string }> = [];
  let registration: GithubAppRegistration = {
    appId: "4242",
    slug: "acme-review",
    // Not a usable key, and nothing in a test signs with it: the fake client never calls `createSign`.
    privateKey: "-----BEGIN RSA PRIVATE KEY-----\nfake\n-----END RSA PRIVATE KEY-----\n",
    webhookSecret: FAKE_GITHUB_WEBHOOK_SECRET,
    clientId: "Iv1.0000000000000000",
    clientSecret: "the-github-client-secret",
  };
  const personalInstall = (): GithubInstallation => ({
    installationId: "99001",
    accountLogin: "dana",
    accountExternalId: "7001",
    targetType: "User",
    repositorySelection: "selected",
    installerLogin: "dana",
    installerExternalId: "7001",
  });
  let installations: GithubInstallation[] = [personalInstall()];
  let repositories: GithubRepository[] = [{ fullName: "acme/web", private: true }];
  let convertFailure: number | null = null;
  let replyFailure: number | null = null;
  let nextCommentId = 500_000;

  /** The code calls have no fake answer yet. A test of the code path adds one with the service that calls it. */
  const notFaked = async (): Promise<never> => {
    throw new Error("the fake GitHub does not answer this call");
  };

  const client: GithubClient = {
    async convertAppManifest({ code }) {
      conversions.push({ code });
      if (convertFailure) throw new GithubApiError(convertFailure, `http_${convertFailure}`);
      return registration;
    },
    async listInstallations() {
      return installations;
    },
    async listRepositories() {
      return { selection: installations[0]?.repositorySelection ?? "selected", items: repositories };
    },
    mintRepositoryToken: notFaked,
    createPullRequest: notFaked,
    updatePullRequest: notFaked,
    markReadyForReview: notFaked,
    getPullRequest: notFaked,
    listReviewComments: notFaked,
    listIssueComments: notFaked,
    listPullRequestReviews: notFaked,
    listCheckRuns: notFaked,
    listCommitStatuses: notFaked,
    latestDeployment: notFaked,
    async replyToReviewComment({ installationId, owner, repo, pullNumber, commentId, body }) {
      replies.push({ owner, repo, pullNumber, commentId, body, installationId });
      if (replyFailure) throw new GithubApiError(replyFailure, `http_${replyFailure}`);
      return { commentId: String(nextCommentId++) };
    },
  };

  return {
    client,
    /** Every review-comment reply this channel made, in order. The outbound half of a conversation. */
    replies,
    conversions,
    /** What the App GitHub "creates" looks like. */
    registerAs(next: Partial<GithubAppRegistration>) {
      registration = { ...registration, ...next };
    },
    /** What `GET /app/installations` answers with: an organization install, two installs, or none at all. */
    installedOn(next: GithubInstallation[]) {
      installations = next;
    },
    /** An install on an organization, which names the account and no human — so nobody is linked. */
    organizationInstall(): GithubInstallation {
      return { installationId: "99002", accountLogin: "acme", accountExternalId: "7100", targetType: "Organization", repositorySelection: "all", installerLogin: null, installerExternalId: null };
    },
    personalInstall,
    repositoriesAre(next: GithubRepository[]) {
      repositories = next;
    },
    /** Make the manifest conversion fail with an HTTP status. */
    failConversions(status: number | null) {
      convertFailure = status;
    },
    /** Make the next reply fail with an HTTP status (401 is a rejected key). */
    failReplies(status: number | null) {
      replyFailure = status;
    },
    reset() {
      replies.length = 0;
      conversions.length = 0;
      registration = {
        appId: "4242",
        slug: "acme-review",
        privateKey: "-----BEGIN RSA PRIVATE KEY-----\nfake\n-----END RSA PRIVATE KEY-----\n",
        webhookSecret: FAKE_GITHUB_WEBHOOK_SECRET,
        clientId: "Iv1.0000000000000000",
        clientSecret: "the-github-client-secret",
      };
      installations = [personalInstall()];
      repositories = [{ fullName: "acme/web", private: true }];
      convertFailure = null;
      replyFailure = null;
      nextCommentId = 500_000;
    },
  };
}

export type FakeGithub = ReturnType<typeof createFakeGithub>;

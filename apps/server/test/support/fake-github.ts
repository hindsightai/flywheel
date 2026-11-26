import { GithubApiError, type GithubAppRegistration, type GithubCheckRun, type GithubClient, type GithubCommitStatus, type GithubDeployment, type GithubInstallation, type GithubIssueComment, type GithubPullRequest, type GithubPullRequestReview, type GithubRepository, type GithubReviewComment } from "../../src/services/github";

/** A pull request the fake holds, with what the server last wrote on it. */
export interface FakePull extends GithubPullRequest {
  owner: string;
  repo: string;
  head: string;
  base: string;
  title: string;
  body: string;
}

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

  const pulls: FakePull[] = [];
  /** Every token this fake gave out. A test looks for each of them where a token must not be. */
  const minted: string[] = [];
  /** The repository each token call named. */
  const mintedFor: string[] = [];
  const reviewComments: GithubReviewComment[] = [];
  const issueComments: GithubIssueComment[] = [];
  const reviews: GithubPullRequestReview[] = [];
  const checkRuns: GithubCheckRun[] = [];
  const commitStatuses: GithubCommitStatus[] = [];
  let mintFailure: number | null = null;
  let createFailure: number | null = null;
  let updateFailure: number | null = null;
  let readFailure: number | null = null;
  /** A merge refusal: the status and GitHub's message, as branch protection answers. */
  let mergeFailure: { status: number; message: string } | null = null;
  /** Each merge the server asked for. */
  const merges: Array<{ pullNumber: number; method: string; sha: string | undefined }> = [];
  /** A merge waits for this promise. A test holds it to keep a merge in flight. */
  let mergeGate: Promise<void> | null = null;
  /** A create waits for this promise. A test holds it to make a slow call. */
  let createGate: Promise<void> | null = null;
  let nextPull = 1;
  /** The newest deployment of each commit. */
  const deployments = new Map<string, GithubDeployment>();
  /** Each commit the server asked about. */
  const deploymentReads: string[] = [];
  const markedReady: number[] = [];
  let deploymentFailure: number | null = null;
  let markReadyFailure: number | null = null;
  const protectedRepositories = new Set<string>();

  const stored = (pullNumber: number): FakePull => {
    const pull = pulls.find((candidate) => candidate.number === pullNumber);
    if (!pull) throw new GithubApiError(404, "http_404");
    return pull;
  };
  const failing = (status: number | null): void => {
    if (status) throw new GithubApiError(status, `http_${status}`);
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
    async mintRepositoryToken({ repo }) {
      // A token with no repository reaches the whole installation. The server never asks for one.
      if (!repo) throw new Error("the fake GitHub refuses a token that names no repository");
      mintedFor.push(repo);
      failing(mintFailure);
      const token = `ghs_fake_token_${minted.length + 1}_${repo}`;
      minted.push(token);
      return token;
    },
    async createPullRequest({ owner, repo, head, base, title, body }) {
      if (createGate) await createGate;
      failing(createFailure);
      if (pulls.some((pull) => pull.head === head && pull.state === "open")) throw new GithubApiError(422, "http_422");
      const number = nextPull++;
      const pull: FakePull = { number, url: `https://github.com/${owner}/${repo}/pull/${number}`, nodeId: `PR_${number}`, state: "open", merged: false, draft: true, headSha: "fake-head", baseRef: base, owner, repo, head, base, title, body };
      pulls.push(pull);
      return pull;
    },
    async updatePullRequest({ pullNumber, title, body, state }) {
      failing(updateFailure);
      const pull = stored(pullNumber);
      if (title !== undefined) pull.title = title;
      if (body !== undefined) pull.body = body;
      if (state !== undefined) pull.state = state;
      return pull;
    },
    async mergePullRequest({ pullNumber, method, sha }) {
      merges.push({ pullNumber, method, sha });
      if (mergeGate) await mergeGate;
      if (mergeFailure) throw new GithubApiError(mergeFailure.status, `http_${mergeFailure.status}`, null, mergeFailure.message);
      const pull = stored(pullNumber);
      if (pull.merged || pull.state === "closed") throw new GithubApiError(405, "http_405", null, "Pull Request is not mergeable");
      if (pull.draft) throw new GithubApiError(405, "http_405", null, "Pull Request is still a draft");
      if (sha && sha !== pull.headSha) throw new GithubApiError(409, "http_409", null, "Head branch was modified. Review and try the merge again.");
      pull.merged = true;
      pull.state = "closed";
      return { sha: `merge-of-${pull.headSha}` };
    },
    async findOpenPullRequest({ head }) {
      return pulls.find((pull) => pull.head === head && pull.state === "open") ?? null;
    },
    async markReadyForReview({ pullNumber }) {
      failing(markReadyFailure);
      markedReady.push(pullNumber);
      stored(pullNumber).draft = false;
    },
    async getPullRequest({ pullNumber }) {
      failing(readFailure);
      return stored(pullNumber);
    },
    async listReviewComments() {
      return reviewComments;
    },
    async listIssueComments() {
      return issueComments;
    },
    async listPullRequestReviews() {
      return reviews;
    },
    async listCheckRuns() {
      return checkRuns;
    },
    async listCommitStatuses() {
      return commitStatuses;
    },
    async latestDeployment({ sha }) {
      failing(deploymentFailure);
      deploymentReads.push(sha);
      return deployments.get(sha) ?? null;
    },
    async readRepository({ owner, repo }) {
      failing(readFailure);
      return { defaultBranch: "main", protected: protectedRepositories.has(`${owner}/${repo}`) };
    },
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
    /** The pull requests on GitHub, with the last title and body the server wrote. */
    pulls,
    /** Every token GitHub gave out. */
    minted,
    mintedFor,
    /** What GitHub holds for a pull request. A test pushes rows here, and the read tool returns them. */
    reviewComments,
    issueComments,
    reviews,
    checkRuns,
    commitStatuses,
    deployments,
    deploymentReads,
    markedReady,
    merges,
    /** Hold every merge until the returned function runs. */
    holdMerges(): () => void {
      let release = (): void => {};
      mergeGate = new Promise((resolve) => {
        release = () => {
          mergeGate = null;
          resolve();
        };
      });
      return release;
    },
    /** Make each merge fail with a status and GitHub's message. Null lets merges through. */
    failMerges(next: { status: number; message: string } | null) {
      mergeFailure = next;
    },
    /** A deployment of this commit with a status of `state`, as a host records it. */
    deployed(sha: string, state: string | null, url: string | null = null) {
      deployments.set(sha, { id: `deployment-${sha}`, environment: "Preview", state, url });
    },
    failDeployments(status: number | null) {
      deploymentFailure = status;
    },
    failMarkReady(status: number | null) {
      markReadyFailure = status;
    },
    /** Says that GitHub protects this repository's default branch. */
    protectBranchOf(fullName: string) {
      protectedRepositories.add(fullName);
    },
    /** Make the next token calls fail with an HTTP status (403 is an App with no access). */
    failMints(status: number | null) {
      mintFailure = status;
    },
    failCreates(status: number | null) {
      createFailure = status;
    },
    failUpdates(status: number | null) {
      updateFailure = status;
    },
    failReads(status: number | null) {
      readFailure = status;
    },
    /** Hold every create until the returned function runs. */
    holdCreates(): () => void {
      let release = (): void => {};
      createGate = new Promise((resolve) => {
        release = () => {
          createGate = null;
          resolve();
        };
      });
      return release;
    },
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
      protectedRepositories.clear();
      merges.length = 0;
      mergeFailure = null;
      mergeGate = null;
      replies.length = 0;
      conversions.length = 0;
      pulls.length = 0;
      minted.length = 0;
      mintedFor.length = 0;
      reviewComments.length = 0;
      issueComments.length = 0;
      reviews.length = 0;
      checkRuns.length = 0;
      commitStatuses.length = 0;
      deployments.clear();
      deploymentReads.length = 0;
      markedReady.length = 0;
      deploymentFailure = null;
      markReadyFailure = null;
      mintFailure = null;
      createFailure = null;
      updateFailure = null;
      readFailure = null;
      createGate = null;
      nextPull = 1;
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

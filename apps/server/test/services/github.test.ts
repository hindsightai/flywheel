import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GITHUB_APP_EVENTS, GITHUB_APP_PERMISSIONS, GithubApiError, appHasCodePermissions, createGithubClient, githubAppManifest } from "../../src/services/github";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const app = { appId: "7", privateKey };
const base = { app, installationId: "99", owner: "acme", repo: "site" };

interface Seen {
  url: string;
  method: string;
  authorization: string | undefined;
  body: unknown;
  signal: AbortSignal | null | undefined;
}

/** A fetch that answers from a list of [url fragment, reply] and records every request. Every token call gets a token. */
function fakeFetch(replies: Array<[string, unknown]>): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seen.push({ url, method: init?.method ?? "GET", authorization: headers.authorization, body: init?.body ? JSON.parse(String(init.body)) : undefined, signal: init?.signal });
    if (url.endsWith("/access_tokens")) return Response.json({ token: "tok-1" });
    const hit = replies.find(([fragment]) => url.includes(fragment));
    if (!hit) return new Response("no reply", { status: 500 });
    return Response.json(hit[1]);
  };
  return { fetch: impl as typeof fetch, seen };
}

const pull = { number: 5, html_url: "https://github.com/acme/site/pull/5", node_id: "PR_node", state: "open", draft: true, merged: false, head: { sha: "abc" } };

describe("the GitHub client, code calls", () => {
  it("mintRepositoryToken returns the raw token for one repository", async () => {
    const { fetch, seen } = fakeFetch([]);
    const token = await createGithubClient({ fetch }).mintRepositoryToken({ app, installationId: "99", repo: "site" });
    expect(token).toBe("tok-1");
    expect(seen[0]!.url).toContain("/app/installations/99/access_tokens");
    expect(seen[0]!.body).toEqual({ repositories: ["site"] });
  });

  it("createPullRequest opens a draft", async () => {
    const { fetch, seen } = fakeFetch([["/pulls", pull]]);
    const result = await createGithubClient({ fetch }).createPullRequest({ ...base, head: "work/1", base: "main", title: "T", body: "B" });
    expect(result).toMatchObject({ number: 5, url: pull.html_url, nodeId: "PR_node", draft: true, headSha: "abc" });
    const sent = seen.find((r) => r.url.endsWith("/repos/acme/site/pulls"))!;
    expect(sent.method).toBe("POST");
    expect(sent.authorization).toBe("Bearer tok-1");
    expect(sent.body).toEqual({ title: "T", body: "B", head: "work/1", base: "main", draft: true });
  });

  it("findOpenPullRequest asks for the open pull request of one branch in this repository", async () => {
    const { fetch, seen } = fakeFetch([["/pulls?", [pull]]]);
    const found = await createGithubClient({ fetch }).findOpenPullRequest({ ...base, head: "hos/wp-1" });
    expect(found).toMatchObject({ number: 5 });
    expect(seen.find((r) => r.url.includes("/pulls?"))!.url).toContain("state=open&head=acme%3Ahos%2Fwp-1");
  });

  it("findOpenPullRequest answers null when the branch has no open pull request", async () => {
    const { fetch } = fakeFetch([["/pulls?", []]]);
    expect(await createGithubClient({ fetch }).findOpenPullRequest({ ...base, head: "hos/wp-1" })).toBeNull();
  });

  it("mergePullRequest merges with the method and the commit it is given", async () => {
    const { fetch, seen } = fakeFetch([["/pulls/5/merge", { merged: true, sha: "def" }]]);
    const result = await createGithubClient({ fetch }).mergePullRequest({ ...base, pullNumber: 5, method: "squash", sha: "abc" });
    expect(result).toEqual({ sha: "def" });
    const sent = seen.find((r) => r.url.endsWith("/repos/acme/site/pulls/5/merge"))!;
    expect(sent.method).toBe("PUT");
    expect(sent.body).toEqual({ merge_method: "squash", sha: "abc" });
  });

  it("a refused merge carries GitHub's message, with no control characters", async () => {
    const fetch = (async (input: string | URL | Request) => {
      if (String(input).endsWith("/access_tokens")) return Response.json({ token: "tok-1" });
      return Response.json({ message: "Required status check \"ci\" is expected.\u0000" }, { status: 405 });
    }) as typeof globalThis.fetch;
    const refused = await createGithubClient({ fetch })
      .mergePullRequest({ ...base, pullNumber: 5, method: "merge" })
      .catch((err: unknown) => err);
    expect(refused).toBeInstanceOf(GithubApiError);
    expect((refused as GithubApiError).status).toBe(405);
    expect((refused as GithubApiError).githubMessage).toBe('Required status check "ci" is expected.');
  });

  it("updatePullRequest sends only the fields it is given", async () => {
    const { fetch, seen } = fakeFetch([["/pulls/5", pull]]);
    await createGithubClient({ fetch }).updatePullRequest({ ...base, pullNumber: 5, title: "New" });
    const sent = seen.find((r) => r.method === "PATCH")!;
    expect(sent.url).toContain("/repos/acme/site/pulls/5");
    expect(sent.body).toEqual({ title: "New" });
  });

  it("markReadyForReview sends the GraphQL mutation with the pull request's node id", async () => {
    const { fetch, seen } = fakeFetch([
      ["/graphql", { data: {} }],
      ["/pulls/5", pull],
    ]);
    await createGithubClient({ fetch }).markReadyForReview({ ...base, pullNumber: 5 });
    const sent = seen.find((r) => r.url.endsWith("/graphql"))!;
    expect(sent.method).toBe("POST");
    expect(JSON.stringify(sent.body)).toContain("markPullRequestReadyForReview");
    expect((sent.body as { variables: unknown }).variables).toEqual({ id: "PR_node" });
  });

  it("markReadyForReview fails when GraphQL answers with errors", async () => {
    const { fetch } = fakeFetch([
      ["/graphql", { errors: [{ message: "no" }] }],
      ["/pulls/5", pull],
    ]);
    await expect(createGithubClient({ fetch }).markReadyForReview({ ...base, pullNumber: 5 })).rejects.toBeInstanceOf(GithubApiError);
  });

  it("getPullRequest reads the state, the merge and the head", async () => {
    const { fetch } = fakeFetch([["/pulls/5", { ...pull, state: "closed", merged: true, draft: false }]]);
    const result = await createGithubClient({ fetch }).getPullRequest({ ...base, pullNumber: 5 });
    expect(result).toMatchObject({ state: "closed", merged: true, draft: false, headSha: "abc" });
  });

  it("getPullRequest refuses an answer with no head", async () => {
    const { fetch } = fakeFetch([["/pulls/5", { number: 5 }]]);
    await expect(createGithubClient({ fetch }).getPullRequest({ ...base, pullNumber: 5 })).rejects.toMatchObject({ githubCode: "incomplete_pull_request" });
  });

  it("listReviewComments reads thread ids and authors", async () => {
    const { fetch } = fakeFetch([
      ["/pulls/5/comments", [{ id: 11, body: "fix", user: { login: "sam", id: 3 }, path: "a.ts", created_at: "2026-01-01T00:00:00Z" }, { id: 12, body: "ok", user: { login: "bo", id: 4 }, in_reply_to_id: 11, path: "a.ts", created_at: "2026-01-02T00:00:00Z" }]],
    ]);
    const result = await createGithubClient({ fetch }).listReviewComments({ ...base, pullNumber: 5 });
    expect(result.map((c) => [c.id, c.authorLogin, c.inReplyToId])).toEqual([
      ["11", "sam", null],
      ["12", "bo", "11"],
    ]);
  });

  it("listReviewComments asks for the newest first and carries the author's type", async () => {
    const { fetch, seen } = fakeFetch([["/pulls/5/comments", [{ id: 11, body: "fix", user: { login: "ci[bot]", id: 3, type: "Bot" }, path: "a.ts", created_at: "2026-01-01T00:00:00Z" }]]]);
    const [first] = await createGithubClient({ fetch }).listReviewComments({ ...base, pullNumber: 5 });
    expect(first!.authorType).toBe("Bot");
    expect(seen.find((r) => r.url.includes("/pulls/5/comments"))!.url).toContain("direction=desc");
  });

  it("listIssueComments reads the conversation, reverses it to newest first and carries author type", async () => {
    const { fetch, seen } = fakeFetch([
      ["/issues/5/comments", [{ id: 1, body: "old", user: { login: "sam", id: 3, type: "User" }, created_at: "a" }, { id: 2, body: "new", user: { login: "bot", id: 4, type: "Bot" }, created_at: "b" }]],
    ]);
    const result = await createGithubClient({ fetch }).listIssueComments({ ...base, pullNumber: 5 });
    expect(result.map((c) => [c.id, c.authorLogin, c.authorType])).toEqual([
      ["2", "bot", "Bot"],
      ["1", "sam", "User"],
    ]);
    expect(seen.some((r) => r.url.includes("/repos/acme/site/issues/5/comments"))).toBe(true);
  });

  it("listPullRequestReviews reads review summaries, newest first, with state and author type", async () => {
    const { fetch } = fakeFetch([
      ["/pulls/5/reviews", [{ id: 1, body: "", state: "APPROVED", user: { login: "sam", id: 3, type: "User" }, submitted_at: "a" }, { id: 2, body: "change it", state: "CHANGES_REQUESTED", user: { login: "bo", id: 4, type: "User" }, submitted_at: "b" }]],
    ]);
    const result = await createGithubClient({ fetch }).listPullRequestReviews({ ...base, pullNumber: 5 });
    expect(result.map((r) => [r.id, r.state, r.authorType])).toEqual([
      ["2", "CHANGES_REQUESTED", "User"],
      ["1", "APPROVED", "User"],
    ]);
  });

  it("an unsortable list that fills 30 pages throws, so the newest comments are never dropped silently", async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, body: "x", user: { login: "sam", id: 3, type: "User" }, created_at: "a" }));
    const { fetch } = fakeFetch([["/issues/5/comments", full]]);
    await expect(createGithubClient({ fetch }).listIssueComments({ ...base, pullNumber: 5 })).rejects.toMatchObject({ githubCode: "too_many_pages" });
  });

  it("a timeout becomes a 504 error with the code timeout", async () => {
    const fetch = (async () => {
      throw new DOMException("The operation timed out", "TimeoutError");
    }) as unknown as typeof globalThis.fetch;
    await expect(createGithubClient({ fetch }).getPullRequest({ ...base, pullNumber: 5 })).rejects.toMatchObject({ status: 504, githubCode: "timeout" });
  });

  it("latestDeployment ignores target_url, because GitHub documents it as a log link", async () => {
    const { fetch } = fakeFetch([
      ["/deployments/42/statuses", [{ state: "success", target_url: "https://t.example.com" }]],
      ["/deployments?", [{ id: 42, environment: "Preview" }]],
    ]);
    expect((await createGithubClient({ fetch }).latestDeployment({ ...base, sha: "abc" }))!.url).toBeNull();
  });

  it("listCheckRuns reads name, status and conclusion for the commit", async () => {
    const { fetch, seen } = fakeFetch([["/commits/abc/check-runs", { check_runs: [{ name: "ci", status: "completed", conclusion: "failure" }, { name: "lint", status: "queued", conclusion: null }] }]]);
    const result = await createGithubClient({ fetch }).listCheckRuns({ ...base, sha: "abc" });
    expect(result).toEqual([
      { name: "ci", status: "completed", conclusion: "failure" },
      { name: "lint", status: "queued", conclusion: null },
    ]);
    expect(seen.some((r) => r.url.includes("/repos/acme/site/commits/abc/check-runs"))).toBe(true);
  });

  it("listCommitStatuses keeps the newest status of each context", async () => {
    const { fetch } = fakeFetch([["/commits/abc/statuses", [{ context: "ci", state: "success" }, { context: "ci", state: "failure" }, { context: "deploy", state: "pending" }]]]);
    const result = await createGithubClient({ fetch }).listCommitStatuses({ ...base, sha: "abc" });
    expect(result).toEqual([
      { context: "ci", state: "success" },
      { context: "deploy", state: "pending" },
    ]);
  });

  it("latestDeployment reads the newest deployment and then its newest status", async () => {
    const { fetch, seen } = fakeFetch([
      ["/deployments/42/statuses", [{ state: "success", environment_url: "https://p.example.com" }]],
      ["/deployments?", [{ id: 42, environment: "Preview" }]],
    ]);
    const result = await createGithubClient({ fetch }).latestDeployment({ ...base, sha: "abc" });
    expect(result).toEqual({ id: "42", environment: "Preview", state: "success", url: "https://p.example.com" });
    expect(seen.find((r) => r.url.includes("/deployments?"))!.url).toContain("sha=abc");
  });

  it("latestDeployment returns null when the host recorded no deployment", async () => {
    const { fetch } = fakeFetch([["/deployments?", []]]);
    expect(await createGithubClient({ fetch }).latestDeployment({ ...base, sha: "abc" })).toBeNull();
  });

  it("readRepository reads the default branch, then whether GitHub protects it", async () => {
    const { fetch, seen } = fakeFetch([
      ["/branches/trunk", { name: "trunk", protected: true }],
      ["/repos/acme/site", { default_branch: "trunk" }],
    ]);
    expect(await createGithubClient({ fetch }).readRepository(base)).toEqual({ defaultBranch: "trunk", protected: true });
    expect(seen.some((r) => r.url.includes("/branches/trunk"))).toBe(true);
  });

  it("listRepositories reads a second page when the first is full", async () => {
    const row = (i: number) => ({ full_name: `acme/r${i}`, private: i % 2 === 0 });
    const first = Array.from({ length: 100 }, (_, i) => row(i));
    const second = [row(100), row(101)];
    const { fetch, seen } = fakeFetch([
      ["page=2", { repository_selection: "all", repositories: second }],
      ["page=1", { repository_selection: "all", repositories: first }],
    ]);
    const result = await createGithubClient({ fetch }).listRepositories({ app, installationId: "99" });
    expect(result.selection).toBe("all");
    expect(result.items).toHaveLength(102);
    expect(result.items[101]!.fullName).toBe("acme/r101");
    expect(seen.filter((r) => r.url.includes("/installation/repositories"))).toHaveLength(2);
  });

  it("every call carries a timeout signal", async () => {
    const { fetch, seen } = fakeFetch([["/pulls/5", pull]]);
    await createGithubClient({ fetch }).getPullRequest({ ...base, pullNumber: 5 });
    expect(seen.every((r) => r.signal instanceof AbortSignal)).toBe(true);
  });
});

describe("the App's permissions and events", () => {
  it("asks for code access and never for workflows", () => {
    expect(GITHUB_APP_PERMISSIONS).toEqual({ metadata: "read", pull_requests: "write", contents: "write", checks: "read", statuses: "read", deployments: "read" });
    expect(Object.keys(GITHUB_APP_PERMISSIONS)).not.toContain("workflows");
  });

  it("subscribes to pull requests and check suites", () => {
    expect([...GITHUB_APP_EVENTS]).toEqual(["pull_request_review_comment", "pull_request", "check_suite"]);
    const manifest = githubAppManifest({ name: "n", publicUrl: "https://x", webhookUrl: "https://x/h", redirectUrl: "https://x/r", setupUrl: "https://x/s" });
    expect(manifest.default_events).toEqual([...GITHUB_APP_EVENTS]);
    expect(manifest.default_permissions).toEqual({ ...GITHUB_APP_PERMISSIONS });
  });

  it("appHasCodePermissions is true only when every permission is held", () => {
    expect(appHasCodePermissions({ permissions: { ...GITHUB_APP_PERMISSIONS } })).toBe(true);
    expect(appHasCodePermissions({ permissions: { ...GITHUB_APP_PERMISSIONS, checks: "write" } })).toBe(true);
    expect(appHasCodePermissions({ permissions: { metadata: "read", pull_requests: "write" } })).toBe(false);
    expect(appHasCodePermissions({ permissions: { ...GITHUB_APP_PERMISSIONS, contents: "read" } })).toBe(false);
    expect(appHasCodePermissions({})).toBe(false);
  });

  it("listInstallations carries the permissions GitHub reports", async () => {
    const { fetch } = fakeFetch([["/app/installations?", [{ id: 1, account: { login: "acme", id: 2 }, target_type: "Organization", repository_selection: "all", permissions: { contents: "write" } }]]]);
    const [installation] = await createGithubClient({ fetch }).listInstallations({ app });
    expect(installation!.permissions).toEqual({ contents: "write" });
  });
});

import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GITHUB_APP_EVENTS, GITHUB_APP_PERMISSIONS, GithubApiError, appHasCodePermissions, createGithubClient, githubAppManifest } from "./github";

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

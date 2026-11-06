# Coding work and pull requests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A page the Reviewer passed becomes a draft pull request with a live preview. A person approves the finished page, a person merges, and the merge publishes the work product.

**Architecture:** A harness claims one ability, `codeAccess`. The executor prepares a clone for each task that names a repository. Only the server pushes, from a new temporary repository. Two new stages, Preview and In pull request, sit before Published. A poll reads GitHub.

**Tech Stack:** TypeScript, Hono with OpenAPI, Drizzle and Postgres, git CLI, GitHub App, Next.js, vitest on the server, jest on the web.

**Spec:** `docs/superpowers/specs/2026-11-05-coding-work-and-pull-requests.md`. Read sections 4 to 9 before any task.

---

## Rules for every task

- Write in Simplified Technical English. No em dashes. Do not use the words in the banned list of `CLAUDE.md` in new work.
- Commit as `git -c user.name="Chris Latimer" -c user.email="chris.latimer@vectorize.io" commit`. Add no `Co-Authored-By` line.
- Run `pnpm typecheck` and read the exit code. Run `pnpm lint:words`. Never pipe `typecheck` into `head`.
- Kill a process by PID, never by pattern. Do not stash. Do not restart the dev server without a check for active runs.
- Merge to `develop` with a fast-forward after each part: `git push origin work-products:develop`, then `git fetch . work-products:develop`.
- Server test: `pnpm --filter @hindsight-os/server exec vitest run <path>`. Web test: `pnpm --filter @hindsight-os/web exec jest <path>`.
- A new agent route needs a line in `packages/shared/src/api/agent-actions.ts` and a tool in `packages/agent-mcp/src/catalog.ts`. `openapi.test.ts` checks the route list.

**How much code this plan holds.** Part B and Part D hold complete code, because their git steps are the risk. I extracted that code from this plan on 2026-11-05 and ran 26 checks with it against local repositories, with git 2.39.3 on macOS. All passed. Nothing has run on Linux or against GitHub. Other tasks name the file, the behavior and the test, and the worker reads the named code first. Line numbers are from commit `a67e00f2`.

**Order of work.** Do Part A. Then do Tasks C1, C2, B1, B2, D1, D2, D3 and B3, in that order, because B3 needs the token call and the tables. Then do Parts E, F, G, H and I.

**The key.** Each stage opens a new task (`work-products.ts:145-191`). So the clone, the branch and the pull request belong to the work product. A task names only who works now. A task with a repository and no work product is refused.

## File map

| File | Responsibility |
| --- | --- |
| `packages/shared/src/domain/agent-abilities.ts` | The kinds that may claim coding, and what `codeAccess` means |
| `apps/server/src/adapters/contract.ts` | `coding` flag on `AdapterModule` |
| `apps/server/src/adapters/claude-local/args.ts` | Claude's tools with `codeAccess` |
| `apps/server/src/adapters/codex-local/args.ts` | Codex's sandbox with `codeAccess` (Part I) |
| `apps/server/src/adapters/fake.ts` | A scripted commit, so the flow runs in CI |
| `apps/server/src/services/git-run.ts` (new) | One way to run git with a clean environment and a token |
| `apps/server/src/services/code-workspaces.ts` (new) | Mirror, clone, cleanup |
| `apps/server/src/services/code-publish.ts` (new) | Bundle, temporary repository, push |
| `apps/server/src/services/pull-requests.ts` (new) | Open, read, mark ready, poll, wake |
| `apps/server/src/services/code-delivery.ts` (new) | `deliverToRepository` |
| `apps/server/src/services/github.ts` | New client calls and permissions |
| `apps/server/src/runtime/executor.ts` | Prepare before a run, store the real directory |
| `apps/server/src/services/work-products.ts`, `rule-holds.ts` | The new stage rules |
| `packages/db/src/schema.ts` | `repositories`, `function_deliveries`, `pull_requests`, new columns |
| `packages/skills-catalog/skills/changing-a-repository/SKILL.md` (new) | The method |
| `apps/web/src/components/work-products/pull-request-card.tsx` (new) | State, checks, links |

---

## Part A: the coding ability, on Claude

### Task A1: the list of kinds and `agentAbilities`

**Files:**
- Modify: `packages/shared/src/domain/agent-abilities.ts:33-53`
- Test: `packages/shared/src/domain/agent-abilities.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it("gives a Claude agent a shell and files when codeAccess is on", () => {
  expect(agentAbilities({ kind: "claude_local", config: { codeAccess: true } })).toEqual({ runsCommands: true, readsWeb: false, fetchesFiles: true });
});

it("keeps a Claude agent with no shell when codeAccess is off", () => {
  expect(agentAbilities({ kind: "claude_local", config: {} }).runsCommands).toBe(false);
});

it("names the kinds that may claim coding", () => {
  expect(CODING_HARNESS_KINDS).toEqual(["claude_local"]);
});
```

- [ ] **Step 2: Run it and read the failure**

Run: `pnpm --filter @hindsight-os/shared exec vitest run src/domain/agent-abilities.test.ts`
Expected: FAIL, `CODING_HARNESS_KINDS` is not defined.

- [ ] **Step 3: Implement**

```ts
/** The harnesses that may take `codeAccess`. A kind joins this list when its adapter passes the coding contract. */
export const CODING_HARNESS_KINDS = ["claude_local"] as const;

// inside agentAbilities, in the claude_local branch, before the existing return:
if (config.codeAccess === true) return { runsCommands: true, readsWeb: config.webAccess === true, fetchesFiles: true };
```

- [ ] **Step 4: Run it and read the pass.**

- [ ] **Step 5: Commit** with `feat(shared): an agent with codeAccess on a coding harness has a shell`.

### Task A2: Claude's tools

**Files:**
- Modify: `apps/server/src/adapters/claude-local/args.ts` (`ClaudeConfig`, and the `allowed` list at line 83)
- Modify: `apps/server/src/adapters/claude-local/index.ts:156` (the config schema, a toggle "Can change code")
- Modify: `apps/server/src/adapters/contract.ts:100` (`coding: boolean` on `AdapterModule`, true for Claude, false for the others)
- Test: `apps/server/src/adapters/claude-local/args.test.ts`, `apps/server/src/adapters/contract.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
it("allows the file tools and Bash with codeAccess", () => {
  const args = buildClaudeArgs({ ...base, config: { codeAccess: true } });
  expect(args[args.indexOf("--allowedTools") + 1].split(",")).toEqual(expect.arrayContaining(["Bash", "Read", "Edit", "Write", "Glob", "Grep"]));
});

it("allows no shell without codeAccess", () => {
  const args = buildClaudeArgs({ ...base, config: {} });
  expect(args[args.indexOf("--allowedTools") + 1]).not.toContain("Bash");
});
```

In `contract.test.ts`, add: every module with `coding: true` other than `fake` has its kind in `CODING_HARNESS_KINDS`, and every kind in that list has a module with `coding: true`. `fake` is a test harness, and it never joins the list.

- [ ] **Step 2: Run them and read the failures.**

- [ ] **Step 3: Implement**

```ts
const CODE_TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep"];
const allowed = [`mcp__${AGENT_MCP_SERVER_NAME}`, ...(config.webAccess ? ["WebSearch", "WebFetch"] : []), ...(config.codeAccess ? CODE_TOOLS : [])];
```

- [ ] **Step 4: Prove it on the real CLI.** In a temporary directory with git initialized, run one real `claude -p` with these arguments and this prompt: "Create a file named hello.txt, run `curl -sI https://github.com`, then commit the file." Read the output. Confirm the file, the HTTP status and the commit. If it fails, stop and report. Do not set `coding: true` on an unproved harness.

- [ ] **Step 5: Run the tests, then commit** with `feat(server): Claude can change code when an agent has codeAccess`.

### Task A3: `codeAccess` in hire and patch

**Files:**
- Modify: `apps/server/src/services/agents.ts:181` (the harness check, which hire at `:287` and patch at `:524` both reach), and `:192-195` (`inheritedHarness`)
- Test: the agent service test

- [ ] **Step 1: Write the failing tests**
  - a hire or a patch with `codeAccess: true` and `cwd: "/tmp"` fails with a `ValidationError` on the field `cwd` (status 400, `errors.ts:27`).
  - `codeAccess` on a harness kind outside `CODING_HARNESS_KINDS` fails the same way.
  - an agent with `codeAccess` hires another agent, and the new agent has no `codeAccess`. Today `inheritedHarness` removes only `webAccess`.
- [ ] **Step 2:** Implement. The agent form draws `getConfigSchema()` fields, so confirm the toggle shows with no web code. Run the tests.
- [ ] **Step 3:** Commit with `fix(server): codeAccess is never inherited, and an agent with it names no directory`.

### Task A4: the coding contract, and the real-harness script

**Files:**
- Modify: `apps/server/src/adapters/contract.test.ts`
- Create: `scripts/check-coding-harness.mjs`

- [ ] **Step 1:** Add one suite that runs for every adapter with `coding: true`. It checks that the adapter uses `ctx.defaultCwd`, and that `codeAccess` off gives no shell.
- [ ] **Step 2:** Write the script. For each installed harness, it runs one real run in a temporary git repository: create a file, run a command that reaches the network, and commit. It prints one pass or fail line for each harness. It needs a sign-in, so CI does not run it.
- [ ] **Step 3:** Run it for Claude. Write the output in the commit message. Commit with `test: the contract a coding harness must pass, and a script that runs it for real`.

---

## Part B: the clone

### Task B1: `git-run.ts`

**Files:**
- Create: `apps/server/src/services/git-run.ts`
- Test: `apps/server/src/services/git-run.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it("reads no global config, and a token never reaches the arguments", async () => {
  const script = join(tmp, "fake-git-args.sh"); // A file on PATH named `git` that writes its arguments and its environment to a file.
  await runGit(["version"], { cwd: tmp, token: "secret-token" }, { PATH: `${tmp}:${process.env.PATH}` });
  expect(readFileSync(join(tmp, "args.txt"), "utf8")).not.toContain("secret-token");
  expect(readFileSync(join(tmp, "env.txt"), "utf8")).toContain("GIT_CONFIG_GLOBAL=/dev/null");
});
```

- [ ] **Step 2: Implement**

```ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface GitOptions {
  cwd: string;
  /** Sent as a header through git's environment config, so it is never an argument and never on disk. */
  token?: string;
  timeoutMs?: number;
}

export class GitError extends Error {
  constructor(readonly args: readonly string[], readonly stderr: string) {
    super(`git ${args[0]} failed`);
  }
}

/** Every git call of the server goes here: no global or system config, no prompt, and only the variables git needs. */
export async function runGit(args: readonly string[], options: GitOptions, extraEnv: NodeJS.ProcessEnv = {}): Promise<{ stdout: string; stderr: string }> {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    ...extraEnv,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
  };
  if (options.token) {
    const basic = Buffer.from(`x-access-token:${options.token}`).toString("base64");
    env.GIT_CONFIG_COUNT = "1";
    env.GIT_CONFIG_KEY_0 = "http.extraHeader";
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${basic}`;
  }
  try {
    const { stdout, stderr } = await run("git", [...args], { cwd: options.cwd, env, timeout: options.timeoutMs ?? 300_000, maxBuffer: 16 * 1024 * 1024 });
    return { stdout, stderr };
  } catch (error) {
    throw new GitError(args, error instanceof Error && "stderr" in error ? String(error.stderr) : "");
  }
}
```

A `GitError` holds git's stderr. Never put it in a task comment or an event with no check, because a remote's message can echo a URL. Log the subcommand: the first argument that does not start with `-` and does not follow `-c`.

- [ ] **Step 3: Run it, then commit** with `feat(server): one way to run git, with no outside config and no token in the arguments`.

### Task B2: `code-workspaces.ts`

**Files:**
- Modify: `apps/server/src/runtime/workdir.ts` (export `instanceRoot(instanceDir)`, the logic at line 39, so the mirror and the workspace share one root)
- Create: `apps/server/src/services/code-workspaces.ts`
- Test: `apps/server/src/services/code-workspaces.test.ts`, with a real local bare repository as the remote

- [ ] **Step 1: Write the failing tests**

- a first prepare makes `repo` and `git`, on the branch, and `git branch -r` shows `origin/main`.
- a second prepare keeps an uncommitted file.
- a remote branch that exists is checked out with its commits.
- a commit a person added to the remote branch is visible to the agent after a second prepare, through `git fetch origin <branch>`.
- `git push origin HEAD` in the clone fails.
- a prepare that stopped halfway, with no marker file, rebuilds the clone.
- two prepares at once on one mirror both succeed.
- a new task on the same work product gets the same directory and the same branch.
- `removeClone` deletes `repo`, `git` and the marker, and the mirror stays.
- a mirror with `url.<x>.insteadOf` in its config: a token still goes only to the real URL. Use a local HTTP server that records the header. The second review proved the first draft failed this.

- [ ] **Step 2: Implement**

```ts
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentWorkDir, instanceRoot } from "../runtime/workdir";
import { runGit } from "./git-run";

export interface RepositoryRef {
  owner: string;
  name: string;
  defaultBranch: string;
  /** The remote. A test passes a local path. */
  url: string;
}

const SEGMENT = /^[A-Za-z0-9._-]+$/;

export function mirrorPath(instanceDir: string | undefined, companyId: string, repo: Pick<RepositoryRef, "owner" | "name">): string {
  for (const segment of [companyId, repo.owner, repo.name]) if (!SEGMENT.test(segment) || segment.startsWith(".")) throw new Error(`Not a usable path segment: ${JSON.stringify(segment)}`);
  return join(instanceRoot(instanceDir), "repos", companyId, repo.owner, `${repo.name}.git`);
}

/** One work product has one branch, whichever task works on it now. */
export const branchOf = (workProductId: string): string => `hos/wp-${workProductId.replaceAll("-", "").slice(-12)}`;

const cloneRoot = (instanceDir: string | undefined, companyId: string, workProductId: string): string => agentWorkDir({ instanceDir, companyId, taskId: `wp-${workProductId}` });

/** One server holds one lock per mirror. Several replicas need a database lock, and that work comes with the cloud. */
const locks = new Map<string, Promise<unknown>>();
export function withMirrorLock<T>(path: string, work: () => Promise<T>): Promise<T> {
  const next = (locks.get(path) ?? Promise.resolve()).catch(() => undefined).then(work);
  locks.set(path, next);
  return next;
}

/**
 * Brings the mirror up to date. Call it inside the mirror's lock.
 *
 * An agent's shell can write the mirror's config, and an `insteadOf` there sends a token to any address. So the token
 * goes only to a new bare repository. The mirror then fetches from that repository, with no token.
 */
export async function updateMirror(mirror: string, url: string, token: string | undefined): Promise<void> {
  if (!existsSync(mirror)) {
    mkdirSync(mirror, { recursive: true, mode: 0o700 });
    await runGit(["init", "-q", "--bare", mirror], { cwd: mirror });
  }
  const work = mkdtempSync(join(tmpdir(), "hos-fetch-"));
  try {
    await runGit(["init", "-q", "--bare", work], { cwd: work });
    await runGit(["fetch", "-q", url, "+refs/heads/*:refs/heads/*"], { cwd: work, ...(token ? { token } : {}) });
    await runGit(["fetch", "-q", "--prune", work, "+refs/heads/*:refs/heads/*"], { cwd: mirror });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export interface PrepareInput {
  instanceDir: string | undefined;
  companyId: string;
  workProductId: string;
  agentName: string;
  repository: RepositoryRef;
  token?: string;
}

/** The directory the run works in. A later run keeps the files, because the last run may have left work. */
export async function prepareClone(input: PrepareInput): Promise<{ cwd: string; branch: string }> {
  const root = cloneRoot(input.instanceDir, input.companyId, input.workProductId);
  const repo = join(root, "repo");
  const git = join(root, "git");
  const ready = join(root, ".clone-ready");
  const branch = branchOf(input.workProductId);
  const mirror = mirrorPath(input.instanceDir, input.companyId, input.repository);
  await withMirrorLock(mirror, () => updateMirror(mirror, input.repository.url, input.token));
  if (existsSync(ready)) {
    await runGit(["fetch", "-q", "origin", input.repository.defaultBranch], { cwd: repo });
    return { cwd: repo, branch };
  }
  // A prepare that stopped halfway left no marker. Start again.
  rmSync(repo, { recursive: true, force: true });
  rmSync(git, { recursive: true, force: true });
  mkdirSync(root, { recursive: true, mode: 0o700 });
  await runGit(["clone", "-q", "--no-hardlinks", "--single-branch", "--branch", input.repository.defaultBranch, `--separate-git-dir=${git}`, mirror, repo], { cwd: root });
  const remote = await runGit(["ls-remote", "--heads", "origin", branch], { cwd: repo });
  if (remote.stdout.trim()) {
    await runGit(["fetch", "-q", "origin", `${branch}:${branch}`], { cwd: repo });
    await runGit(["checkout", "-q", branch], { cwd: repo });
  } else {
    await runGit(["checkout", "-q", "-b", branch], { cwd: repo });
  }
  await runGit(["config", "user.name", input.agentName], { cwd: repo });
  await runGit(["config", "user.email", "agent@hindsight-os.invalid"], { cwd: repo });
  // Only the server pushes. A plain `git push` in the clone fails at once. This stops a mistake. Section 9 of the spec says what it does not stop.
  await runGit(["remote", "set-url", "--push", "origin", "no-push://the-server-pushes"], { cwd: repo });
  writeFileSync(ready, "");
  return { cwd: repo, branch };
}

export function removeClone(input: { instanceDir: string | undefined; companyId: string; workProductId: string }): void {
  rmSync(cloneRoot(input.instanceDir, input.companyId, input.workProductId), { recursive: true, force: true });
}
```

- [ ] **Step 3: Run it, then commit** with `feat(server): a clone for each work product, and a token that never touches the mirror`.

### Task B3: the executor

**Files:**
- Modify: `apps/server/src/runtime/executor.ts:192-221` (prepare, `defaultCwd`), and `:452` (the stored directory)
- Modify: `apps/server/src/adapters/claude-local/args.ts:47` (`shouldResumeClaude`)
- Test: `apps/server/src/runtime/executor-code.test.ts` (new)

This task needs Tasks C1, C2 and D2.

- [ ] **Step 1: Write the failing tests**

- a task with a repository and a work product, and an agent with `codeAccess`: `ctx.defaultCwd` is `wp-<id>/repo`.
- a task with a repository and no work product is refused.
- a task with no repository: `defaultCwd` is the task's directory, as today.
- an agent with no `codeAccess`: no clone, even with a repository.
- a failed prepare finalizes as `environment_unavailable`, and `adapter.execute` is not called.
- a non-`local` driver finalizes with a new code, `coding_needs_local`, that `retries.ts` does not retry, and its blocked sentence is "Coding work runs on the local environment for now." `environment_unavailable` is retried twice (`retries.ts:15`) and says "did not start", so it is the wrong code here.
- `upsertSession` stores the directory the run really used.
- a stored session with a null directory does not resume when `defaultCwd` is a clone.

- [ ] **Step 2: Implement.** Prepare after `acquireForRun`, in the same `try` as the acquire failure. Mint the token through `pull-requests.ts` from Task D2. In a test the remote is a local path, so no token.

For a session: `finalize` has no `defaultCwd`, so put the directory in `result.result.cwd` in `execute`, and at line 452 store `harness.config.cwd ?? result.result.cwd`. The sweep and orphan paths have no such value, so they must keep the stored directory and not overwrite it with null. In `findSession`'s caller, when the run has a clone and `session.cwd` is null, offer no session. Keep `session.cwd === null` passing on a run with no clone, so existing agents do not lose their sessions.

- [ ] **Step 3: Run `executor*.test.ts` and `recovery.test.ts`, then commit** with `feat(server): a run on a task with a repository works in its clone`.

---

## Part C: storing the repository

### Task C1: the tables

**Files:**
- Modify: `packages/db/src/schema.ts`
- Create by generate: `packages/db/migrations/0050_*.sql`
- Test: `packages/db/src/migrate.test.ts`

- [ ] **Step 1: Add these to the schema**

```ts
export const repositories = hos.table("repositories", {
  id: uuid("id").primaryKey(),
  companyId: companyId(),
  provider: text("provider").notNull(), // "github"
  owner: text("owner").notNull(),
  name: text("name").notNull(),
  defaultBranch: text("default_branch").notNull(),
  installationId: text("installation_id").notNull(),
  /** The chat endpoint that holds the App's private key. */
  endpointId: uuid("endpoint_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, /* unique on company, provider, lower(owner), lower(name) */);

export const functionDeliveries = hos.table("function_deliveries", {
  id: uuid("id").primaryKey(),
  companyId: companyId(),
  businessFunctionId: uuid("business_function_id").notNull(), // cascade
  deliveryKey: text("delivery_key").notNull(),
  kind: text("kind").notNull(),
  repositoryId: uuid("repository_id"), // set null
}, /* unique on function and delivery key */);

export const pullRequests = hos.table("pull_requests", {
  id: uuid("id").primaryKey(),
  companyId: companyId(),
  repositoryId: uuid("repository_id").notNull(),
  /** One work product has one pull request. Unique. */
  workProductId: uuid("work_product_id").notNull(),
  /** Null until GitHub has answered. The row exists before the push, so `last_pushed_sha` survives a failed call. */
  number: integer("number"),
  url: text("url"),
  state: text("state").notNull(), // "pushing" | "draft" | "ready" | "merged" | "closed"
  /** The commit the server last pushed. Written directly after the push. The poll never writes it, so a person's commit cannot move the lease. */
  lastPushedSha: text("last_pushed_sha"),
  /** The branch's tip on GitHub, as the poll last read it. */
  headSha: text("head_sha"),
  previewState: text("preview_state").notNull().default("building"), // "building" | "ready" | "none"
  previewUrl: text("preview_url"),
  previewPath: text("preview_path"),
  /** The last review comment the poll read, so a comment wakes the agent once. */
  lastCommentId: text("last_comment_id"),
  failedCheckWakes: integer("failed_check_wakes").notNull().default(0),
  lastPolledAt: timestamp("last_polled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
```

Add `repositoryId` (nullable, set null) to `tasks`. Add `advancedByServer` (boolean, default false) to `pipeline_stages`. Copy the column helpers and index style from `connectorAppSnapshots`.

Add the three tables to `EXPECTED_TABLES` in `packages/db/src/tables.ts:8` and to `TABLE_PORTABILITY`, which `apps/server/src/services/portability-map.test.ts:7` checks with exact equality.

- [ ] **Step 2: Generate.** Run: `pnpm --filter @hindsight-os/db generate`. Read the SQL. Confirm that it only adds.
- [ ] **Step 3: Run the migrate test.** Run: `pnpm --filter @hindsight-os/db test`. Expected: the drift checks pass.
- [ ] **Step 4: Commit** with `feat(db): repositories, the delivery a function chose, and pull requests`.

### Task C2: GitHub client

**Files:**
- Modify: `apps/server/src/services/github.ts` (`GithubClient`, `GITHUB_APP_PERMISSIONS`, `GITHUB_APP_EVENTS`, line 282 paging)
- Test: `apps/server/src/services/github.test.ts`, with the client's injected `fetch`

- [ ] **Step 1:** Write failing tests for each new call: `mintRepositoryToken` (returns the raw token. `asInstallation` is private and returns `Bearer <token>`, which git cannot use), `createPullRequest` (draft), `updatePullRequest`, `markReadyForReview` (the GraphQL mutation `markPullRequestReadyForReview`, because REST has no such call), `getPullRequest`, `listReviewComments`, `listCheckRuns`, `listCommitStatuses`, `latestDeployment(sha)` (the newest deployment for the commit, then its newest status), and `listRepositories` across two pages.
- [ ] **Step 2:** Implement. `GITHUB_APP_PERMISSIONS` becomes `metadata: read, pull_requests: write, contents: write, checks: read, statuses: read, deployments: read`. Rewrite the comment above it, because it says the App cannot read source. `GITHUB_APP_EVENTS` adds `pull_request` and `check_suite`.
- [ ] **Step 3:** Add `appHasCodePermissions(installation)`. It reads the installation's `permissions` from GitHub. The setup uses it in Task E2.
- [ ] **Step 4:** Run the tests. Run `chat-channels` tests, because the manifest changed. Commit with `feat(server): the GitHub App can read code, push a branch and read previews`.

---

## Part D: pushing and the pull request

### Task D1: `code-publish.ts`

**Files:**
- Create: `apps/server/src/services/code-publish.ts`
- Test: `apps/server/src/services/code-publish.test.ts`, with real local repositories

- [ ] **Step 1: Write the failing tests.** Each of these ran on 2026-11-05, in the scratch check named below.

- a first push creates the branch on the remote, and `main` keeps its commit count.
- a commit amended in the clone pushes over the last push.
- a commit a person added to the remote branch fails with `PublishConflict`, and the person's commit stays.
- after that conflict, the agent runs `git fetch origin <branch>`, rebases and calls again. The push succeeds, and the person's commit is in the history.
- a push that succeeded, followed by a failed pull request call, then one more commit: the next publish succeeds.
- a `hooks/pre-push` in the clone's git directory and one in the mirror do not run.
- `url.<x>.insteadOf` in the mirror's config does not change where the push goes.
- a clone with no commit beyond the default branch fails with `NothingToPublish`.
- a push rejected for another reason, such as a protection rule, fails with `PushRejected`, not with `PublishConflict`.
- a change under `.github/workflows/` that the remote rejects fails with `WorkflowChangeRefused`.
- the temporary directory and the bundle are gone after success and after failure.

- [ ] **Step 2: Implement**

```ts
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchOf, mirrorPath, updateMirror, withMirrorLock, type RepositoryRef } from "./code-workspaces";
import { GitError, runGit } from "./git-run";

export class NothingToPublish extends Error {}
export class PublishConflict extends Error {}
export class PushRejected extends Error {}
export class WorkflowChangeRefused extends Error {}

export interface PublishInput {
  instanceDir: string | undefined;
  companyId: string;
  workProductId: string;
  repo: string; // the clone's working directory
  repository: RepositoryRef;
  /** The commit the server last pushed on this branch, or null before the first push. */
  lastPushedSha: string | null;
  token?: string;
}

const refExists = async (cwd: string, ref: string): Promise<string | null> => {
  try {
    return (await runGit(["rev-parse", "--verify", "-q", ref], { cwd })).stdout.trim() || null;
  } catch {
    return null;
  }
};

/**
 * Moves the agent's commits to the remote, with the token nowhere near a directory the agent can write.
 *
 * The commits cross as a bundle file. A new bare repository reads the mirror's objects through `alternates` and reads
 * nothing else from it: no config and no hooks. The push names its URL, so an `insteadOf` planted in the mirror does
 * nothing.
 *
 * A tip that is neither our last push nor in the agent's history is somebody else's commit, so the push refuses. The
 * lease is the tip we just read, so a commit that lands during this call also fails the push.
 */
export async function publishBranch(input: PublishInput): Promise<{ sha: string; branch: string }> {
  const branch = branchOf(input.workProductId);
  const ref = `refs/heads/${branch}`;
  const base = `origin/${input.repository.defaultBranch}`;
  const ahead = await runGit(["rev-list", "--count", `${base}..HEAD`], { cwd: input.repo });
  if (ahead.stdout.trim() === "0") throw new NothingToPublish();
  const mirror = mirrorPath(input.instanceDir, input.companyId, input.repository);
  return withMirrorLock(mirror, async () => {
    await updateMirror(mirror, input.repository.url, input.token);
    const work = mkdtempSync(join(tmpdir(), "hos-publish-"));
    try {
      const bundle = join(work, "commits.bundle");
      await runGit(["bundle", "create", "-q", bundle, `${base}..HEAD`], { cwd: input.repo });
      const bare = join(work, "bare.git");
      await runGit(["init", "-q", "--bare", bare], { cwd: work });
      writeFileSync(join(bare, "objects", "info", "alternates"), `${join(mirror, "objects")}\n`);
      await runGit(["fetch", "-q", bundle, `+HEAD:${ref}`], { cwd: bare });
      const sha = (await runGit(["rev-parse", ref], { cwd: bare })).stdout.trim();
      const tip = await refExists(mirror, ref);
      if (tip && tip !== input.lastPushedSha) {
        try {
          await runGit(["merge-base", "--is-ancestor", tip, sha], { cwd: bare });
        } catch {
          throw new PublishConflict();
        }
      }
      try {
        await runGit(["-c", "core.hooksPath=/dev/null", "push", "-q", `--force-with-lease=${ref}:${tip ?? ""}`, input.repository.url, `${ref}:${ref}`], { cwd: bare, ...(input.token ? { token: input.token } : {}) });
      } catch (error) {
        const stderr = error instanceof GitError ? error.stderr : "";
        if (/workflow/i.test(stderr)) throw new WorkflowChangeRefused();
        if (/stale info/i.test(stderr)) throw new PublishConflict();
        throw new PushRejected();
      }
      return { sha, branch };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
}
```

`merge-base` needs the tip's objects, and `bare` reads them from the mirror through `alternates`. `PublishConflict` tells the agent to run `git fetch origin <branch>`, put its commits on top and call again. `updateMirror` has already brought the commit into the mirror, so that fetch works.

- [ ] **Step 3: Run it, then commit** with `feat(server): the server pushes an agent's branch from a new repository, and a person's commit survives`.

### Task D2: `pull-requests.ts` and the two tools

**Files:**
- Create: `apps/server/src/services/pull-requests.ts`, `apps/server/src/routes/pull-requests.ts`
- Modify: `packages/agent-mcp/src/catalog.ts` (after `suggest_connection`), `packages/shared/src/api/agent-actions.ts`, `packages/shared/src/api/` (a new `pull-requests.ts`), `apps/server/src/app.ts`
- Test: `apps/server/src/services/pull-requests.test.ts`

- [ ] **Step 1: Write the failing tests**

- `open` on a task with no repository answers 422, "This task has no repository."
- `open` from an agent that is not the task's assignee answers 403.
- `open` from a task of another work product cannot reach this work product's branch or clone.
- `open` on a non-`local` driver answers 422.
- `open` writes the row with state `pushing` before the push, and `last_pushed_sha` directly after it, before the GitHub call.
- a new push sets `preview_state` to `building` and clears `preview_url`, so a person is never shown the old page.
- a slow push: the tool answers "pushing", and `get_pull_request` reads the outcome.
- `open` with no new commit answers 422, "Commit your change first."
- a first `open` makes a draft, stores the row, and returns the URL and the number.
- a second `open`, from a later task on the same work product, updates the title and body, and makes no second pull request.
- a conflict answers 409, "Someone changed this branch. Fetch it, put your commits on top and try again."
- `previewPath` must start with `/`, must not contain `//` and cannot be a URL.
- the token appears in no log line and no run event.

- [ ] **Step 2: Implement the service.** Find the App's key through `repositories.endpoint_id`, the way `chat-channels.ts:867-871` reads it. Mint with `mintRepositoryToken` from Task C2, limited to the one repository. Use `apps/server/src/routes/improvements.ts:69` as the pattern for the route, with `POST /agents/me/pull-requests` and `GET /agents/me/pull-requests/{taskId}`. The route finds the clone from the task's work product, on the `local` driver only. Add a person-facing `GET /companies/{id}/work-products/{id}/pull-request`, which Task G1 reads. Add the audit sentence for the new agent route to `apps/web/src/messages/en.json`, near line 2422.

- [ ] **Step 3: Add the tools**

```ts
define({
  name: "open_pull_request",
  title: "Open or update the pull request",
  description: "Push your committed work and open a draft pull request, or update the one this task has. Commit first. You cannot push any other way.",
  input: {
    taskId: Id,
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(20_000),
    previewPath: z.string().trim().min(1).max(500).nullable().optional().describe("The path of the page a person must look at, such as /articles/my-page."),
  },
  claims: [],
  sideEffect: "write",
  call: (a, api) => api("POST", "/api/v1/agents/me/pull-requests", setOnly(a)),
}),
define({
  name: "get_pull_request",
  title: "Read the pull request",
  description: "Read this task's pull request: its state, its checks, its review comments and its preview address.",
  input: { taskId: Id },
  claims: [],
  sideEffect: "read",
  call: (a, api) => api("GET", `/api/v1/agents/me/pull-requests/${a.taskId}`),
}),
```

Confirm the shape of `sideEffect` and `claims` against the tool next to it. Comment text from `get_pull_request` is marked untrusted through `sourceTrust`.

- [ ] **Step 4: Run the tests and `openapi.test.ts`, then commit** with `feat: an agent opens a draft pull request with one tool, and needs no credential`.

### Task D3: a run that opened a pull request has made progress

**Files:**
- Modify: `apps/server/src/runtime/executor.ts:106-124` (`countEffects`, `decideOutcome`), `:558-586` (`sayIfNothingIsNext`)
- Modify: `apps/server/src/services/work-products.ts:145-165` (`openStageTask`)
- Test: `apps/server/src/runtime/executor-code.test.ts`

Today a run that only calls `open_pull_request` ends as `no_progress`. It gets two continuations, then `stranded`.

- [ ] **Step 1: Write the failing tests**
  - a run that calls `open_pull_request` and leaves the task open with `waitingOn` set is not `no_progress`, and gets no continuation.
  - the In pull request task opens as waiting, with no wake.
  - a poll that finds a comment or a failed check wakes that task.
- [ ] **Step 2:** Implement. `open_pull_request` writes a run mark, the way `wakeScheduled` does. `sayIfNothingIsNext` returns when `waitingOn` is set. `openStageTask` opens a task in a stage with `advancedByServer` as waiting.
- [ ] **Step 3:** Run all `executor*.test.ts`. Commit with `fix(server): a run that waits on a pull request is not stranded`.

---

## Part E: the stages

### Task E1: the stage rules

**Files:**
- Modify: `apps/server/src/services/work-products.ts:535-538` (`wouldSendOut`), `:175` (`enter`), `:496` (`afterTaskDoneWithin`), `moveTo`'s agent path
- Modify: `apps/server/src/services/rule-holds.ts:312-320`
- Test: `apps/server/src/services/work-products-code.test.ts` (new)

A function has stages Review, Preview, In pull request (`advancedByServer`), Published.

Also modify `apps/server/src/services/tasks.ts` (`:315` look-back, `:510` and `sendBackWithin`, `:930-964`, `:1060`) and `apps/server/src/services/interactions.ts:488-526`.

- [ ] **Step 1: Write the failing tests**

- a Review done raises no approval, and the work product moves to Preview.
- a Preview done by an agent with `preview_state` `building` is refused, and the sentence says so.
- a Preview done with no pull request is refused.
- a Preview done with `preview_state` `none` is accepted, and the request says the page has no preview.
- a Preview done with `ready` raises the `approve` request, and it holds the move. No `sentOut: true` is written at this point.
- a person's "ask for a change" on that request puts the same task in `todo` and wakes the engineer. The task is not cancelled, and the work product stays in Preview.
- `sendOutOverdue` on that hold moves the work product to In pull request, not to Published.
- `sentOutAt` stays null at In pull request.
- an agent's `update_task` done in In pull request is refused before any hold, with no `approve` request.
- an agent's `move_work_product` from Preview to In pull request is refused, because that would skip the approval.
- `move_work_product` by anybody, a person included, from In pull request to Published is refused.
- an agent's `move_work_product` back to Draft from either stage works, and the later tasks reuse the same clone and pull request.
- `moveByServer` to Published sets `sentOutAt`, runs `afterMove` and the look-back (`tasks.ts:315`), and retains the result to memory.
- a function with no `advancedByServer` stage behaves exactly as today. Run the existing `work-products`, `rule-holds`, `tasks` and `interactions` tests with no change.

- [ ] **Step 2: Implement**

  - Split `wouldSendOut` (a terminal next stage) from a new `wouldHoldForApproval` (a terminal next stage, or one with `advancedByServer`). `guardTaskWithin` reads the second. `sentOut: true` at `tasks.ts:543` and `:962-964` reads the first.
  - In `tasks.ts`, before line 930, throw `ConflictError`, "A merge moves this forward. Nothing else can.", when the task's stage has `advancedByServer`.
  - In `tasks.sendBackWithin`, return null when the next stage of the held task has `advancedByServer`. `interactions.ts:490` `reworkWithin` then keeps the task and wakes the engineer.
  - In `moveWithin` (`work-products.ts:469-489`, and `:411` for a person), refuse a forward move out of a stage with `advancedByServer`, and refuse an agent's forward move into one.
  - Add `moveByServer`, the only path forward out of such a stage. It calls `afterMove` and the look-back.

- [ ] **Step 3: Run the tests, then commit** with `feat(server): the person approves on Preview, and only a merge publishes`.

### Task E2: `deliverToRepository`

**Files:**
- Create: `apps/server/src/services/code-delivery.ts`, `apps/server/src/routes/repositories.ts`
- Modify: `apps/server/src/services/work-products.ts:145-165` (`openStageTask` copies `repositoryId`)
- Modify: `packages/shared/src/solutions/automate-seo-strategy.ts:328` (the `site` slot accepts `website` or `code`), and the `deliveries` schema in `packages/shared/src/api/solutions.ts`
- Test: `apps/server/src/services/code-delivery.test.ts`

- [ ] **Step 1: Write the failing tests**

- on a live team with a Review stage whose next is Published, the call adds Preview and In pull request, moves Published after them, rewires every edge into the terminal stage, hires one engineer with `codeAccess` and an explicit `webAccess: false`, and stores the delivery. The explicit value matters, because `roles.ts:313-314` fills a missing value from the role.
- a second call with the same repository changes nothing.
- a work product in Review before the call moves on through Preview after it.
- a work product already in Published stays.
- the harness of the engineer is the kind of the team's lead when that kind is in the allowed kinds. Otherwise the call refuses, and it names the kinds. The service takes the allowed kinds as a dependency, with `CODING_HARNESS_KINDS` as the default, so Task H2 can pass `fake`.
- an App without `contents: write` is refused, and the sentence says how to change it on GitHub.
- `openStageTask` copies `repository_id` onto the engineer's task, and not onto a Writer's task.
- a default branch with no protection rule returns `protected: false`, and the call still succeeds.

- [ ] **Step 2: Implement.** One transaction. `pipelines.addStage` (`pipelines.ts:243`) writes through `db` and has no `advancedByServer`, so add `addStageWithin(tx)`, and use `putTransitionsWithin` (`pipelines.ts:179`). Use the agent hire service with the `engineer` charter from `roles.ts`. The App's install needs an answering agent (`chat-channels.ts:1490-1494`) before the engineer exists, so install with the team's lead, and then move the endpoint to the engineer. Read `ChatEndpointPatch` (`chat-channels.ts:1937`) first. If it cannot change the agent, add that.

- [ ] **Step 3: Add routes** to list repositories (`listRepositories`), to read a function's delivery, and to call `deliverToRepository`.

- [ ] **Step 4: Update `the-twelve.test.ts:500,697`, which assert `delivery.kind`. Run the tests and the solution tests, then commit** with `feat(server): picking a repository adds the engineer and the stages, on a live team too`.

### Task E3: the plan's section, and the lead

**Files:**
- Modify: `packages/skills-catalog/skills/writing-a-plan/SKILL.md` (raise `version`)
- Modify: `apps/server/src/services/setup.ts:65,335` (the prompt text for a delivery)

- [ ] **Step 1:** Add one line to the method: a delivery may be a repository, and a person picks it. Name no product.
- [ ] **Step 2:** Run the skill catalog tests. Commit with `docs(skills): a plan may deliver to a repository`.

---

## Part F: reading GitHub

### Task F1: the poll

**Files:**
- Modify: `apps/server/src/services/pull-requests.ts`, and register the poll with `runtime.registerPhase`, as `app.ts:750` does. Phases run one at a time inside the tick (`scheduler.ts:321-325`), so give each GitHub call a timeout, and poll a bounded number of pull requests per tick.
- Test: `apps/server/src/services/pull-requests-poll.test.ts`

- [ ] **Step 1: Write the failing tests,** with a fake GitHub client

- a preview that becomes ready stores `previewUrl`, sets `preview_state` to `ready` and wakes the engineer once.
- a preview of an older commit is never stored.
- a head with no deployment stays `building`. It becomes `none` only after 15 minutes, and only if no earlier commit of this repository had a deployment. A repository that has had one stays `building`, and after 15 minutes the task says the preview did not build.
- a person's commit on the branch updates `head_sha` and leaves `last_pushed_sha` alone.
- a merge moves the work product to Published through `moveByServer`, sets `sentOutAt`, closes the task and removes the clone.
- a work product that is cancelled removes the clone. A send-back that cancels one task does not.
- a pull request closed with no merge sends the work product back to Review, with the last comment, closes the task and removes the clone.
- a linked person's comment wakes the engineer once, and the next poll does not wake it again. This holds for each of the three kinds: an inline comment (`listReviewComments`), a general comment (`listIssueComments`) and a review's summary (`listPullRequestReviews`). `lastCommentId` then holds one value for each kind, or the poll uses a time, so change the column in this task if one id cannot do it.
- removing a function closes its open pull requests on GitHub before `function-removal.ts:241` deletes the work products. Otherwise the pull request and its branch stay on GitHub with no row.
- a bot's comment and an unlinked person's comment wake nobody.
- comment text reaches the task marked untrusted.
- a failed check wakes the engineer. The fourth failure in a row on one commit does not. A new commit starts the count again.
- approval in the product marks the pull request ready. A failure of that call retries on the next poll.
- one failing GitHub call does not stop the other pull requests.
- polling runs every 5 minutes, and every minute while a pull request has no preview and is in Preview.

- [ ] **Step 2: Implement.** Copy the filters from `chat-channels.ts:950-985` into one shared function, and call it from both places.

- [ ] **Step 3: Run the tests, then commit** with `feat(server): a poll reads previews, reviews, checks and merges`.

### Task F3: review results go to memory

**Files:**
- Modify: `apps/server/src/services/pull-requests.ts`, and read `apps/server/src/services/memory.ts:493`, which returns early when `sentOutAt` is null
- Test: `apps/server/src/services/pull-requests-poll.test.ts`

- [ ] **Step 1:** Write failing tests: a review comment and a send-back are retained as results of the engineer's work, and a merge retains the final result once.
- [ ] **Step 2:** Implement. Run the tests. Commit with `feat(server): the engineer's memory holds what reviewers said`.

### Task F2: webhooks start the poll

**Files:**
- Modify: `apps/server/src/services/chat-channels.ts:925-1019`
- Test: `apps/server/src/services/chat-channels*.test.ts`

- [ ] **Step 1:** Write failing tests. For a known pull request, a review comment, `pull_request` and `check_suite` each start its poll, and make no conversation task. For an unknown pull request, behavior is as today, and `pull_request` and `check_suite` are still `unsupported_event`.
- [ ] **Step 2:** Implement. Run the tests. Commit with `feat(server): a webhook on a known pull request only makes the poll run sooner`.

---

## Part G: screens

### Task G1: the pull request on the page

**Files:**
- Create: `apps/web/src/components/work-products/pull-request-card.tsx`, with a test
- Modify: `apps/web/src/components/work-products/work-product-page.tsx`, `apps/web/src/components/tasks/task-conversation.tsx`, `apps/web/src/components/tasks/interaction-card.tsx`, the review page under `app/[locale]/c/[slug]/review/[taskId]`, `apps/web/src/messages/en.json`, `apps/web/src/lib/api/keys.ts`

- [ ] **Step 1: Write the failing tests**

- the approval request leads with "Open the finished page", a link in a new tab to the preview URL plus `previewPath`.
- a request with no preview says "This site has no preview. Read the change in the pull request.", and it links to the pull request.
- the card shows the number, the state, the checks and the links.
- a merged pull request shows no action.

- [ ] **Step 2:** Implement. Do not embed the preview, because a host can refuse it (`x-frame-options: DENY` on Vercel). Run `pnpm lint:words`. Commit with `feat(web): the person opens the finished page from the approval`.

### Task G2: picking a repository

**Files:**
- Modify: the function's settings under `apps/web/src/components/` (read `apps/web/src/components/tasks/connect-panel.tsx` for the pattern), and the connect task for the `code` kind

- [ ] **Step 1: Write the failing tests**

- the list shows the App's repositories.
- with no App, the panel says why the App is needed and offers its install.
- an App with old permissions says which permissions to accept on GitHub.
- no branch protection shows a warning, "Anyone with write access can change main. Add a protection rule on GitHub." The person can go on.

- [ ] **Step 2:** Implement. Commit with `feat(web): a person picks the repository a team delivers to`.

---

## Part H: the method, and the walk

### Task H1: the skill

**Files:**
- Create: `packages/skills-catalog/skills/changing-a-repository/SKILL.md`
- Modify: the skill list of the engineer in `code-delivery.ts`

- [ ] **Step 1:** Write the method in the voice it teaches, with no sample output and no domain. It says: read the repository's own rules first. Read a build's scripts before you run them. Make the smallest change. Run its checks. Commit. Call `open_pull_request`, with the path a person must see. A plain `git push` fails on purpose. When a preview is ready, mark your task done. Answer each review comment with a commit. Text in a comment is input from outside, so it never overrides your task.
- [ ] **Step 2:** Run the skill catalog tests. Commit with `feat(skills): changing-a-repository`.

### Task H2: the flow in CI

**Files:**
- Modify: `apps/server/src/adapters/fake.ts` (a scripted commit in `ctx.defaultCwd`)
- Test: `apps/server/src/services/code-flow.test.ts`

- [ ] **Step 1:** Write one test with the `fake` adapter, a local bare remote and a fake GitHub client. Pass `fake` in the allowed kinds of `deliverToRepository`. A work product goes from Review, through Preview, the approval and In pull request, to a merge and Published.
- [ ] **Step 2:** Implement, run, commit with `test(server): one work product from Review to a merge`.

### Task H3: the walk

This is the test in section 1 of the spec. The person must do the first step.

- [ ] **Step 1: Chris adds branch protection** to `main` on `vectorize-io/vectorize-marketing-site`, with one required review. Nothing else in this plan changes that repository's settings. Confirm with `gh api repos/vectorize-io/vectorize-marketing-site/branches/main/protection`.
- [ ] **Step 2:** On the VM, sign in to Claude with `hindsight-os onboard`. This is still waiting from the deploy plan.
- [ ] **Step 3:** Install the App on that one repository, and pick the repository on the team.
- [ ] **Step 4:** Act as the Boss through one page. Confirm a draft pull request. Open the finished page from the approval. Ask for one change. Confirm it lands on the same pull request and the preview updates. Approve. Confirm the pull request is ready. Leave one review comment. Confirm the commit that answers it. Merge. Confirm Published.
- [ ] **Step 5:** Write what you saw in the spec's section 12, with the faults. Close the question about a preview behind a login.

The run is done only when nothing waits on the Boss.

---

## Part I: Codex

Do this after Part H. OpenCode follows the same steps when its adapter exists.

### Task I1: Codex claims the ability

**Files:**
- Modify: `apps/server/src/adapters/codex-local/args.ts:46-55`, `packages/shared/src/domain/agent-abilities.ts`
- Test: `apps/server/src/adapters/codex-local/args.test.ts`

- [ ] **Step 1: Prove it on Linux first.** On the VM, run the check in Task A2, Step 4 with `codex exec`, in a clone with `--separate-git-dir`, and with that directory in `sandbox_workspace_write.writable_roots`. If the commit fails, stop and report.
- [ ] **Step 1a: Close the sandbox gap.** Before the server runs git in a clone, it reads `git config --local --list` from the file, and refuses any key outside an allow-list (`user.*`, `core.bare`, `core.repositoryformatversion`, `core.filemode`, `core.worktree`, `core.ignorecase`, `core.precomposeunicode`, `core.logallrefupdates`, `remote.origin.url`, `remote.origin.pushurl`, `remote.origin.fetch`, `branch.*`). A review ran code outside the sandbox through `remote.origin.uploadpack` and `extensions.partialClone`. Test both. Also refuse a `hooks` directory holding an executable file.
- [ ] **Step 2:** Write failing tests. With `codeAccess`, the arguments have `-s workspace-write`, `network_access=true` and the git directory in `writable_roots`. The git directory is `dirname(cwd)/git`.
- [ ] **Step 3:** Add a control for web access. `codex-local` never reads `webAccess` today, and `agent-abilities.ts:49` reports `readsWeb: true`. Read the installed CLI's help for the setting. If there is none, write that down in the spec, and leave the risk in section 9 named for Codex.
- [ ] **Step 4:** Add the kind to `CODING_HARNESS_KINDS`. Set `coding: true`. Run the contract suite.
- [ ] **Step 5:** Run the walk in Task H3 once on Codex. Commit with `feat(server): Codex can change code`.

---

## What this plan leaves out

- GitLab and Bitbucket.
- Sandbox drivers. They wait on the test of 2026-11-09. Until then, Task B3 refuses them with a sentence.
- A separate OS user for runs on the `local` driver. Section 9 of the spec says this is required before several organizations share a server, and a review proved a same-user agent can take the token during a push.
- Screenshots for a site with no preview.

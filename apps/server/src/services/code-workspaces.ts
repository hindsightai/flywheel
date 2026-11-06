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

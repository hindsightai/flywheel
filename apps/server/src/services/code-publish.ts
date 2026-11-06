import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchOf, mirrorPath, updateMirror, type RepositoryRef } from "./code-workspaces";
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
  /** A commit of somebody else that an earlier push took in. This push must keep it in its history. */
  foreignTipSha?: string | null;
  token?: string;
  /** A test seam. It runs after every check and before the push. */
  beforePush?: () => Promise<void> | void;
}

const hasCommit = async (cwd: string, sha: string): Promise<boolean> => {
  try {
    await runGit(["cat-file", "-e", `${sha}^{commit}`], { cwd });
    return true;
  } catch {
    return false;
  }
};

/**
 * Moves the agent's commits to the remote.
 *
 * The token goes only to a new temporary directory, never to a directory the agent can write. That stops a mistake and
 * a planted config. It does not stop a process of the same user that races the temporary directory.
 *
 * The commits cross as a bundle file. A new bare repository reads the mirror's objects through `alternates`. Its fetch
 * also runs `for-each-ref` in the mirror, and that step reads the mirror's config. No hook runs, because every call
 * turns hooks off. The push names its URL, so an `insteadOf` planted in the mirror changes nothing.
 *
 * The default branch's commit and the branch's tip come from the update, which read them from the remote. The
 * clone's `origin/<default>` and the mirror's refs are never trusted. The count and the bundle use that commit.
 *
 * A tip that is neither our last push nor in the agent's history is somebody else's commit, so the push refuses. A
 * tip that is in the agent's history is taken in, and the caller stores it. Our last push can then hold that commit, so
 * each later push must also keep it, or a reset could drop a person's commit past the check on the tip. The newest foreign
 * tip replaces the one before, because a person may have removed that one from the branch. The lease is the tip the update read, so a commit that lands during this call also fails the push. No lock is held
 * during the bundle or the push. The update takes the mirror lock for its local steps only.
 */
export async function publishBranch(input: PublishInput): Promise<{ sha: string; branch: string; foreignTipSha: string | null }> {
  const branch = branchOf(input.workProductId);
  const ref = `refs/heads/${branch}`;
  const mirror = mirrorPath(input.instanceDir, input.companyId, input.repository);
  const { defaultSha, heads } = await updateMirror(mirror, input.repository.url, input.token, input.repository.defaultBranch);
  const tip = heads.get(ref) ?? null;
  // The clone may lack the new default commit. Then the bundle holds the whole history, and the check below counts.
  const known = await hasCommit(input.repo, defaultSha);
  if (known && (await runGit(["rev-list", "--count", `${defaultSha}..HEAD`], { cwd: input.repo })).stdout.trim() === "0") throw new NothingToPublish();
  const work = mkdtempSync(join(tmpdir(), "hos-publish-"));
  try {
    const bundle = join(work, "commits.bundle");
    await runGit(["bundle", "create", "-q", bundle, known ? `${defaultSha}..HEAD` : "HEAD"], { cwd: input.repo });
    const bare = join(work, "bare.git");
    await runGit(["init", "-q", "--bare", bare], { cwd: work });
    writeFileSync(join(bare, "objects", "info", "alternates"), `${join(mirror, "objects")}\n`);
    await runGit(["fetch", "-q", bundle, `+HEAD:${ref}`], { cwd: bare });
    const sha = (await runGit(["rev-parse", ref], { cwd: bare })).stdout.trim();
    if ((await runGit(["rev-list", "--count", `${defaultSha}..${ref}`], { cwd: bare })).stdout.trim() === "0") throw new NothingToPublish();
    const foreignTipSha = tip && tip !== input.lastPushedSha ? tip : (input.foreignTipSha ?? null);
    if (tip && foreignTipSha) {
      try {
        await runGit(["merge-base", "--is-ancestor", foreignTipSha, sha], { cwd: bare });
      } catch {
        throw new PublishConflict();
      }
    }
    await input.beforePush?.();
    try {
      await runGit(["push", "-q", `--force-with-lease=${ref}:${tip ?? ""}`, input.repository.url, `${ref}:${ref}`], { cwd: bare, ...(input.token ? { token: input.token } : {}) });
    } catch (error) {
      const stderr = error instanceof GitError ? error.stderr : "";
      // The stale lease comes first. Both messages name the URL, and a repository can have "workflow" in its name.
      if (/stale info/i.test(stderr)) throw new PublishConflict();
      if (/refusing to allow a GitHub App to create or update workflow/i.test(stderr)) throw new WorkflowChangeRefused();
      // Only a rule on the remote refuses like this. A timeout or a refused sign-in has no such line, so the caller says the remote did not answer.
      if (/\[remote rejected\]|\[rejected\]|\bGH\d{3}\b/.test(stderr)) throw new PushRejected();
      throw error;
    }
    return { sha, branch, foreignTipSha };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

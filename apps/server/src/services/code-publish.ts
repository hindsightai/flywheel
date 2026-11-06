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

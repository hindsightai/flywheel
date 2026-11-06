import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/**
 * One server holds these locks. Several replicas need a database lock, and that work comes with the cloud.
 * A lock never covers a network call. The mirror lock covers local steps on the mirror only. The clone lock covers one
 * work product's clone. A clone step may take the mirror lock. A mirror step takes no other lock, so they cannot deadlock.
 */
const tails = new Map<string, Promise<unknown>>();
function serialize<T>(key: string, work: () => Promise<T>): Promise<T> {
  const run = (tails.get(key) ?? Promise.resolve()).catch(() => undefined).then(work);
  const tail = run.catch(() => undefined);
  tails.set(key, tail);
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return run;
}
export const withMirrorLock = <T>(path: string, work: () => Promise<T>): Promise<T> => serialize(`mirror:${path}`, work);
const withCloneLock = <T>(root: string, work: () => Promise<T>): Promise<T> => serialize(`clone:${root}`, work);

/** A mirror command names its git directory. Git then never looks for a repository around the mirror. */
export const inMirror = (mirror: string, ...args: string[]): string[] => [`--git-dir=${mirror}`, ...args];

/** Reads `<sha> <ref>` lines into a map. */
function parseRefs(text: string, separator: string): Map<string, string> {
  const refs = new Map<string, string>();
  for (const line of text.split("\n")) {
    const at = line.indexOf(separator);
    if (at > 0) refs.set(line.slice(at + 1), line.slice(0, at));
  }
  return refs;
}

const sameRefs = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean => a.size === b.size && [...a].every(([ref, sha]) => b.get(ref) === sha);

const localHeads = async (gitDir: string): Promise<Map<string, string>> =>
  parseRefs((await runGit(inMirror(gitDir, "for-each-ref", "--format=%(objectname) %(refname)", "refs/heads"), { cwd: gitDir })).stdout, " ");

/** A crash or an agent can leave a directory with no repository in it. Such a directory is removed and made again. */
async function ensureMirror(mirror: string): Promise<void> {
  if (existsSync(join(mirror, "HEAD"))) return;
  rmSync(mirror, { recursive: true, force: true });
  mkdirSync(mirror, { recursive: true, mode: 0o700 });
  await runGit(["init", "-q", "--bare", mirror], { cwd: mirror });
}

export interface MirrorState {
  /** The commit of the default branch, as the temporary repository read it from the remote. */
  defaultSha: string;
  /** Every branch of the remote, as the temporary repository read it. Keys are full ref names. */
  heads: ReadonlyMap<string, string>;
}

/** The first fetch of a repository reads its whole history, so it gets a longer limit. A later fetch reads only new objects. */
export const mirrorFetchLimitMs = (headsInMirror: number): number => (headsInMirror === 0 ? 30 * 60_000 : 5 * 60_000);

/**
 * Brings the mirror up to date with the remote.
 *
 * An agent's shell can write the mirror's config, and an `insteadOf` there sends a token to any address. So the token
 * goes only to a new temporary bare repository. The mirror then fetches from that repository with no token. This stops
 * a mistake and a planted config. It does not stop a process of the same user that races the temporary repository.
 *
 * The network calls run with no lock. The temporary repository reads the mirror's objects through `alternates`, so only
 * new objects cross the network. Git reads the mirror's config and runs `for-each-ref` there to list the refs it
 * already has, and that step has no token in a config file. It receives the token in its environment, like every
 * call that has a token. The mirror lock covers the local steps only.
 *
 * The return value comes from the temporary repository. The mirror is not a source of truth, because an agent can
 * move its refs. Callers check what they use against the return value.
 */
export async function updateMirror(mirror: string, url: string, token: string | undefined, defaultBranch: string, signal?: AbortSignal): Promise<MirrorState> {
  const mirrorHeads = await withMirrorLock(mirror, async () => {
    await ensureMirror(mirror);
    return localHeads(mirror);
  });
  const work = mkdtempSync(join(tmpdir(), "hos-fetch-"));
  try {
    const auth = { ...(token ? { token } : {}), ...(signal ? { signal } : {}) };
    await runGit(["init", "-q", "--bare", work], { cwd: work });
    const listed = await runGit(inMirror(work, "ls-remote", "--heads", url), { cwd: work, ...auth });
    const remoteHeads = parseRefs(listed.stdout, "\t");
    const defaultRef = `refs/heads/${defaultBranch}`;
    if (sameRefs(remoteHeads, mirrorHeads)) {
      const defaultSha = remoteHeads.get(defaultRef);
      if (!defaultSha) throw new Error(`The remote has no branch ${defaultBranch}`);
      return { defaultSha, heads: remoteHeads };
    }
    writeFileSync(join(work, "objects", "info", "alternates"), `${join(mirror, "objects")}\n`);
    await runGit(inMirror(work, "fetch", "-q", url, "+refs/heads/*:refs/heads/*"), { cwd: work, timeoutMs: mirrorFetchLimitMs(mirrorHeads.size), ...auth });
    const heads = await localHeads(work);
    const defaultSha = heads.get(defaultRef);
    if (!defaultSha) throw new Error(`The remote has no branch ${defaultBranch}`);
    await withMirrorLock(mirror, () => runGit(inMirror(mirror, "fetch", "-q", "--prune", work, "+refs/heads/*:refs/heads/*"), { cwd: mirror }));
    return { defaultSha, heads };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The mirror's default branch moved after the update. An agent or a hook moved it. */
export class MirrorMismatch extends Error {}

/** This work product's clone holds another repository. A retry cannot change that. */
export class CloneOfOtherRepository extends Error {}

const repositoryName = (repository: Pick<RepositoryRef, "owner" | "name">): string => `${repository.owner}/${repository.name}`.toLowerCase();

/** The marker names the repository. An empty marker comes from before this check, and it names nothing. */
const cloneHolds = (marker: string, repository: Pick<RepositoryRef, "owner" | "name">): boolean => {
  const held = readFileSync(marker, "utf8").trim();
  return held === "" || held === repositoryName(repository);
};

export interface PrepareInput {
  instanceDir: string | undefined;
  companyId: string;
  workProductId: string;
  agentName: string;
  repository: RepositoryRef;
  token?: string;
  /** A cancel stops the git command that runs now. */
  signal?: AbortSignal;
  /** A test seam. It runs after the mirror update and before the checks. */
  afterMirrorUpdate?: () => Promise<void> | void;
}

const revParse = async (cwd: string, ref: string): Promise<string> => (await runGit(["rev-parse", "--verify", "-q", ref], { cwd })).stdout.trim();
const mirrorRef = async (mirror: string, ref: string): Promise<string> =>
  (await runGit(inMirror(mirror, "rev-parse", "--verify", "-q", ref), { cwd: mirror }).catch(() => ({ stdout: "" }))).stdout.trim();

/**
 * The directory the run works in. A later run keeps the files, because the last run may have left work.
 * One work product prepares one clone at a time.
 */
export function prepareClone(input: PrepareInput): Promise<{ cwd: string; branch: string }> {
  const root = cloneRoot(input.instanceDir, input.companyId, input.workProductId);
  return withCloneLock(root, async () => {
    const repo = join(root, "repo");
    const git = join(root, "git");
    const ready = join(root, ".clone-ready");
    const branch = branchOf(input.workProductId);
    const defaultBranch = input.repository.defaultBranch;
    const mirror = mirrorPath(input.instanceDir, input.companyId, input.repository);
    if (existsSync(ready) && !cloneHolds(ready, input.repository)) throw new CloneOfOtherRepository();
    const { defaultSha } = await updateMirror(mirror, input.repository.url, input.token, defaultBranch, input.signal);
    await input.afterMirrorUpdate?.();
    if ((await mirrorRef(mirror, `refs/heads/${defaultBranch}`)) !== defaultSha) throw new MirrorMismatch();
    if (existsSync(ready)) {
      await runGit(["fetch", "-q", "origin", defaultBranch], { cwd: repo });
      if ((await revParse(repo, "FETCH_HEAD")) !== defaultSha) throw new MirrorMismatch();
      return { cwd: repo, branch };
    }
    // A prepare that stopped halfway left no marker. Start again.
    rmSync(repo, { recursive: true, force: true });
    rmSync(git, { recursive: true, force: true });
    mkdirSync(root, { recursive: true, mode: 0o700 });
    await runGit(["clone", "-q", "--no-hardlinks", "--single-branch", "--branch", defaultBranch, `--separate-git-dir=${git}`, mirror, repo], { cwd: root });
    if ((await revParse(repo, "HEAD")) !== defaultSha) throw new MirrorMismatch();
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
    writeFileSync(ready, repositoryName(input.repository));
    return { cwd: repo, branch };
  });
}

/** The clone's working directory, or null when no prepare finished for this work product. */
export function readyClone(input: { instanceDir: string | undefined; companyId: string; workProductId: string; repository: Pick<RepositoryRef, "owner" | "name"> }): string | null {
  const root = cloneRoot(input.instanceDir, input.companyId, input.workProductId);
  const marker = join(root, ".clone-ready");
  if (!existsSync(marker)) return null;
  if (!cloneHolds(marker, input.repository)) throw new CloneOfOtherRepository();
  return join(root, "repo");
}

/** Waits for a prepare of the same work product to finish. */
export function removeClone(input: { instanceDir: string | undefined; companyId: string; workProductId: string }): Promise<void> {
  const root = cloneRoot(input.instanceDir, input.companyId, input.workProductId);
  return withCloneLock(root, async () => rmSync(root, { recursive: true, force: true }));
}

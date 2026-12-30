import { constants, mkdirSync, realpathSync } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { ValidationError } from "../errors";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * Where an agent's run works when nothing has told it otherwise.
 *
 * It used to be `process.cwd()`, which is the API server's own directory. On a developer's machine that is the
 * Flywheel checkout, so every agent ran inside the product's source with `workspace-write` — and one did
 * exactly what you would expect: `ls`, then `head -80 README.md`, and then wrote marketing copy about agent memory
 * it had learned from our own documentation. On an operator's machine it would be wherever they happened to run
 * the CLI from. Either way it is somebody's directory that nobody chose.
 *
 * Agent work now lives under the instance's own root, at `workspaces/<companyId>/<taskId>`.
 *
 * Every segment is an id this server minted, but they are joined into a filesystem path, so each is checked rather
 * than trusted. P4b replaces this with real workspaces; until then this is the floor, and the floor is never the
 * source tree.
 */
const SEGMENT = /^[A-Za-z0-9_-]+$/;

/** A run with no task is company-scope work (a check-in); it still gets a directory of its own, not a shared one. */
export const COMPANY_SCOPE_SEGMENT = "_company";

/** The shared directory's own segment. A task id is a uuid, so neither can ever collide with it. */
export const SHARED_SEGMENT = "_shared";

/** The instance's own home. The workspaces live under it. */
export function instanceRoot(instanceDir: string | undefined): string {
  // No instance directory means a server somebody started by hand, or a test. Still never the process's own cwd:
  // the default instance's home is predictable, outside every checkout, and obviously ours.
  return instanceDir ?? join(homedir(), ".flywheel", "default");
}

export function agentWorkDir(input: { instanceDir: string | undefined; companyId: string; taskId: string | null }): string {
  const task = input.taskId ?? COMPANY_SCOPE_SEGMENT;
  for (const segment of [input.companyId, task]) {
    if (!SEGMENT.test(segment)) throw new Error(`Not a usable path segment for an agent's working directory: ${JSON.stringify(segment)}`);
  }
  return join(instanceRoot(input.instanceDir), "workspaces", input.companyId, task);
}

/** The CLI's session store follows its agent and task across distributed workers. */
type HarnessHomeInput = { instanceDir: string | undefined; companyId: string; taskId: string | null; agentId: string };
export function harnessHomePath(input: HarnessHomeInput): string {
  const segments = [input.companyId, input.agentId, input.taskId ?? COMPANY_SCOPE_SEGMENT];
  if (!segments.every(segment => SEGMENT.test(segment))) throw new Error("Invalid harness home scope");
  return join(instanceRoot(input.instanceDir), "harness-state", ...segments);
}

export function ensureHarnessHome(input: HarnessHomeInput): string {
  const dir = harnessHomePath(input);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/**
 * Where a run's skill files go: `workspaces/<companyId>/_skills/<runId>`.
 *
 * The directory belongs to the run. One agent runs up to five tasks at once. The text of a skill depends on the
 * run's stage. So two runs of one agent can need different text. `_skills` is a sibling of the task directories. A
 * task id is a uuid, so it never collides with `_skills`.
 */
export function runSkillsDir(input: { instanceDir: string | undefined; companyId: string; runId: string }): string {
  for (const segment of [input.companyId, input.runId]) {
    if (!SEGMENT.test(segment)) throw new Error(`Not a usable path segment for a run's skills directory: ${JSON.stringify(segment)}`);
  }
  return join(instanceRoot(input.instanceDir), "workspaces", input.companyId, "_skills", input.runId);
}

/**
 * The one directory in a company that every task can read and write: where work product crosses.
 *
 * Each task gets its own directory, which is right for scratch and wrong for output. An agent built a PDF on one
 * task and could not read it on the next, and asked the Boss to place the file by hand, which was the only move
 * it had. The ways across were a document and an artifact, and both hold text, not a 46 KB PDF.
 *
 * It is a sibling of the task directories, never a parent, so a task directory is not reachable from it and one
 * task cannot read another's scratch.
 */
export function companySharedDir(input: { instanceDir: string | undefined; companyId: string }): string {
  return agentWorkDir({ ...input, taskId: SHARED_SEGMENT });
}

/** Made on demand like a task's own, and owner-only for the same reason. */
export function ensureCompanySharedDir(input: { instanceDir: string | undefined; companyId: string }): string {
  const dir = companySharedDir(input);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** The folder inside the shared directory that holds the folder of each function made after functions had folders. */
export const FUNCTIONS_SEGMENT = "functions";

/**
 * The folder of one business function: `<shared>/functions/<slug>`, or the folder its `work_dir` gives, relative to the shared
 * directory. "." is the shared directory itself, which a function made before functions had folders keeps.
 *
 * Two functions installed from one catalog entry follow the same skills, and those skills name the same files. Each
 * function writes them in its own folder, so a second channel never writes over the first channel's files.
 *
 * The slug folder sits under `functions/`, so a slug such as `videos` never lands in the files of a function that
 * keeps the shared directory itself.
 *
 * A `work_dir` that resolves outside the shared directory is not used, and the slug folder is.
 */
export function functionDir(sharedDir: string, fn: { slug: string; workDir: string | null }): string {
  const bySlug = join(sharedDir, FUNCTIONS_SEGMENT, fn.slug);
  if (fn.workDir === null) return bySlug;
  const dir = resolve(sharedDir, fn.workDir);
  return dir === sharedDir || dir.startsWith(sharedDir + sep) ? dir : bySlug;
}

/** Made on demand like the shared directory, and owner-only for the same reason. */
export function ensureFunctionDir(sharedDir: string, fn: { slug: string; workDir: string | null }): string {
  const dir = functionDir(sharedDir, fn);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** Made on demand, owner-only. A coding tool that is handed a directory that does not exist fails in its own words. */
export function ensureAgentWorkDir(input: { instanceDir: string | undefined; companyId: string; taskId: string | null }): string {
  const dir = agentWorkDir(input);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/**
 * The file an agent names when it hands something over, resolved against the only two roots it may read from:
 * the run's own working directory, and the company's shared directory.
 *
 * The lexical check rejects traversal before touching the filesystem. `resolve` collapses
 * `..` before the check, and the check is a prefix test against the root plus a separator, so `/_sharedother`
 * cannot pass as `/_shared`. readHandoverBytes checks the opened source before returning bytes.
 *
 * Returns null rather than throwing, so the route answers with its own words and never leaks a server path.
 */
export function resolveHandoverPath(input: { instanceDir: string | undefined; companyId: string; taskId: string | null; path: string }): string | null {
  if (input.path.length === 0 || input.path.includes("\0")) return null;
  const roots = [agentWorkDir(input), companySharedDir(input)];
  for (const root of roots) {
    const full = isAbsolute(input.path) ? resolve(input.path) : resolve(root, input.path);
    if (full === root || full.startsWith(root + sep)) return full;
    // A harness may report the physical instance path (e.g. /private/tmp on macOS).
    // Translate only the trusted instance prefix. readHandoverBytes still checks the actual file.
    if (isAbsolute(input.path)) {
      const instance = instanceRoot(input.instanceDir);
      let canonical: string;
      try { canonical = realpathSync.native(instance); } catch { continue; }
      const physicalRoot = join(canonical, relative(instance, root));
      if (full.startsWith(physicalRoot + sep)) return join(root, relative(physicalRoot, full));
    }
  }
  return null;
}

/** Verify the actual source and its opened inode before reading any bytes for a handoff. */
export async function readHandoverBytes(instanceDir: string | undefined, scope: { companyId: string; taskId: string | null }, full: string, limits?: { attemptedAt?: Date; maxBytes: number }) {
  const input = { ...scope, instanceDir };
  const attemptedAt = limits?.attemptedAt;
  const roots = attemptedAt ? [agentWorkDir(input)] : [agentWorkDir(input), companySharedDir(input)];
  const root = roots.find(dir => full.startsWith(dir + sep));
  const outside = () => new ValidationError("Choose a regular file inside this task's working directory or the shared directory.");
  if (!root) throw outside();
  // The instance may itself live under a symlink (for example macOS /var).
  const rootParent = await realpath(dirname(root)).catch(() => null);
  const actual = await realpath(full).catch(() => null);
  if (!actual || !rootParent) return null;
  const canonicalRoot = join(rootParent, basename(root));
  if (!actual.startsWith(canonicalRoot + sep)) throw outside();
  if (attemptedAt && actual !== join(canonicalRoot, relative(root, full))) throw outside();
  const before = await stat(actual).catch(() => null);
  if (!before?.isFile()) throw outside();
  const handle = await open(actual, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (!handle) return null;
  try {
    const opened = await handle.stat();
    if (opened.dev !== before.dev || opened.ino !== before.ino || !opened.isFile()) throw outside();
    if (process.platform === "linux") {
      const openedPath = await realpath(`/proc/self/fd/${handle.fd}`);
      if (!openedPath.startsWith(canonicalRoot + sep)) throw outside();
    } else if (await realpath(actual) !== actual) throw outside();
    if (!limits) return await handle.readFile();
    if (opened.size > limits.maxBytes) throw new ValidationError("That file is too large", { field: "file", maxBytes: limits.maxBytes });
    if (attemptedAt && (Math.floor(Math.max(opened.mtimeMs, opened.ctimeMs)) > attemptedAt.getTime() || opened.nlink !== 1)) return null;
    const bytes = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < bytes.length) {
      const chunk = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!chunk.bytesRead) return null;
      offset += chunk.bytesRead;
    }
    const after = await handle.stat();
    return opened.size === after.size && opened.ctimeMs === after.ctimeMs ? bytes : null;
  } finally {
    await handle.close();
  }
}

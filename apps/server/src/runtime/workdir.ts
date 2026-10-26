import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Where an agent's run works when nothing has told it otherwise.
 *
 * It used to be `process.cwd()`, which is the API server's own directory. On a developer's machine that is the
 * Hindsight OS checkout, so every agent ran inside the product's source with `workspace-write` — and one did
 * exactly what you would expect: `ls`, then `head -80 README.md`, and then wrote marketing copy about agent memory
 * it had learned from our own documentation. On an operator's machine it would be wherever they happened to run
 * the CLI from. Either way it is somebody's directory that nobody chose.
 *
 * Paperclip never does this. It keeps agent work under its own instance root — `workspaces/<agentId>` for an
 * agent's home and `isolated-workspaces/<companyId>/<issueId>` for a task — and the comment next to the second one
 * says why the shape matters: it "must be a sibling of agent homes, not a child readable by an old provider thread
 * whose immutable permission root is the entire agent home". This follows that layout.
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

export function agentWorkDir(input: { instanceDir: string | undefined; companyId: string; taskId: string | null }): string {
  const task = input.taskId ?? COMPANY_SCOPE_SEGMENT;
  for (const segment of [input.companyId, task]) {
    if (!SEGMENT.test(segment)) throw new Error(`Not a usable path segment for an agent's working directory: ${JSON.stringify(segment)}`);
  }
  // No instance directory means a server somebody started by hand, or a test. Still never the process's own cwd:
  // the default instance's home is predictable, outside every checkout, and obviously ours.
  const root = input.instanceDir ?? join(homedir(), ".hindsight-os", "default");
  return join(root, "workspaces", input.companyId, task);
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

/** Made on demand, owner-only. A coding tool that is handed a directory that does not exist fails in its own words. */
export function ensureAgentWorkDir(input: { instanceDir: string | undefined; companyId: string; taskId: string | null }): string {
  const dir = agentWorkDir(input);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

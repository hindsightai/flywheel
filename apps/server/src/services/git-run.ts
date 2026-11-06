import { execFile } from "node:child_process";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface GitOptions {
  cwd: string;
  /** Sent as a header through git's environment config, so it is never an argument and never on disk. */
  token?: string;
  timeoutMs?: number;
  /** A cancel stops the command. */
  signal?: AbortSignal;
}

/**
 * A GitError holds git's stderr, with any Basic credential replaced. A remote's message can still echo a URL, so never
 * put it in a task comment or an event with no check. Log the subcommand: the first argument that does not start with
 * `-` and does not follow `-c`.
 */
export class GitError extends Error {
  readonly stderr: string;
  constructor(readonly args: readonly string[], stderr: string) {
    super(`git ${args[0]} failed`);
    this.stderr = stderr.replace(/Basic [A-Za-z0-9+/=_-]+/g, "Basic [removed]");
  }
}

/**
 * Settings on every call. They override the repository's own config, because an agent's shell can write the config
 * of a clone and of the mirror. They turn off hooks, the file system monitor and the `ext::` transport.
 */
const SAFE_CONFIG = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "protocol.ext.allow=never"];

/**
 * Every git call of the server goes here: no global or system config, no prompt, and only the variables git needs.
 * Git never looks above the parent of `cwd` for a repository, and it prints English, because callers read its messages.
 */
export async function runGit(args: readonly string[], options: GitOptions, extraEnv: NodeJS.ProcessEnv = {}): Promise<{ stdout: string; stderr: string }> {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    ...extraEnv,
    GIT_CEILING_DIRECTORIES: dirname(resolve(options.cwd)),
    LC_ALL: "C",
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
  // A redirect to another host would carry the header with it, so a call with a token follows none.
  const full = [...SAFE_CONFIG, ...(options.token ? ["-c", "http.followRedirects=false"] : []), ...args];
  try {
    const { stdout, stderr } = await run("git", full, { cwd: options.cwd, env, timeout: options.timeoutMs ?? 300_000, maxBuffer: 16 * 1024 * 1024, ...(options.signal ? { signal: options.signal } : {}) });
    return { stdout, stderr };
  } catch (error) {
    throw new GitError(args, error instanceof Error && "stderr" in error ? String(error.stderr) : "");
  }
}

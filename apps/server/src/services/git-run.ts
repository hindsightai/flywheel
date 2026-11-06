import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface GitOptions {
  cwd: string;
  /** Sent as a header through git's environment config, so it is never an argument and never on disk. */
  token?: string;
  timeoutMs?: number;
}

/**
 * A GitError holds git's stderr. Never put it in a task comment or an event with no check, because a remote's message
 * can echo a URL. Log the subcommand: the first argument that does not start with `-` and does not follow `-c`.
 */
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

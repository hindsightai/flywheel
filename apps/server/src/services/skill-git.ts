import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * The remotes a skill source may point at.
 *
 * `https` and `ssh` reach a server; `git@host:path` is the ssh spelling everybody uses. What is refused is
 * everything that reads this machine instead: `file:`, a bare path, and git's `ext::` transport, which runs
 * a command. A remote is text somebody typed into a form, and a form must not be a way to read the disk.
 */
export function validateRemoteUrl(url: string): void {
  const trimmed = url.trim();
  if (/^https:\/\/[^/\s]+\/\S+$/.test(trimmed)) return;
  if (/^ssh:\/\/[^/\s]+\/\S+$/.test(trimmed)) return;
  if (/^[A-Za-z0-9_.-]+@[A-Za-z0-9_.-]+:[^\s:]+$/.test(trimmed)) return;
  throw new Error("A skill source is an https:// or ssh:// repository");
}

/** A branch name git would accept and a shell would never see: it is passed as one argument, never interpolated. */
export function validateBranch(branch: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(branch) || branch.includes("..") || branch.endsWith("/") || branch.endsWith(".lock")) throw new Error("That is not a branch name");
}

export interface GitRunner {
  /**
   * Runs `git` with an argument array. There is deliberately no string form: a remote URL, a branch and a
   * subpath are all text somebody typed, and the only safe way to hand typed text to a process is as one
   * argument each. `credential`, when present, reaches git through an askpass helper written to a private
   * temporary directory for the length of the call — never through the arguments and never through the
   * environment git logs.
   */
  run(args: string[], options: { cwd: string; credential?: string | null | undefined }): Promise<{ stdout: string; stderr: string }>;
}

/**
 * The real runner.
 *
 * The askpass helper is a file, mode 0700, containing nothing but a `printf` of the credential. git invokes
 * it when the remote asks for a password and reads its stdout, so the secret crosses one pipe inside one
 * process tree and is on no command line, in no `ps` output, and in no shell history. The directory is
 * removed in `finally`, so a failed clone does not leave the credential on disk.
 */
export function createGitRunner(): GitRunner {
  return {
    async run(args, options) {
      let helperDir: string | null = null;
      const env: Record<string, string> = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "/", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
      try {
        if (options.credential) {
          helperDir = await mkdtemp(join(tmpdir(), "flywheel-askpass-"));
          const helper = join(helperDir, "askpass");
          // `printf '%s'` of a single-quoted literal with embedded quotes escaped: the credential is data, not script.
          await writeFile(helper, `#!/bin/sh\nprintf '%s' '${options.credential.replace(/'/g, "'\\''")}'\n`, { mode: 0o700 });
          await chmod(helper, 0o700);
          env.GIT_ASKPASS = helper;
          // A token in a URL's user part is the usual shape ("x-access-token:<token>@"); the helper answers the password prompt.
        }
        const { stdout, stderr } = await execFileAsync("git", args, { cwd: options.cwd, env, maxBuffer: 16 * 1024 * 1024, timeout: 120_000 });
        return { stdout, stderr };
      } finally {
        if (helperDir) await rm(helperDir, { recursive: true, force: true });
      }
    },
  };
}

export interface SkillGitDeps {
  git: GitRunner;
  /** Where clones live: `<instanceDir>/skill-sources/<sourceId>`. */
  rootDir: string;
}

/**
 * Clone or fetch one source, and say which commit is checked out.
 *
 * A fresh clone is shallow and single-branch: the whole history of a skills repository is never needed, and
 * a 2 GB monorepo somebody pointed at would otherwise fill the instance disk. A refresh is a `fetch` plus a
 * `reset --hard` to the remote branch, so a local edit nobody should have made cannot survive.
 */
export function createSkillGit(deps: SkillGitDeps) {
  const dirFor = (sourceId: string) => join(deps.rootDir, sourceId);

  return {
    dirFor,

    async refresh(input: { sourceId: string; remoteUrl: string; branch: string; credential: string | null }): Promise<{ commit: string }> {
      validateRemoteUrl(input.remoteUrl);
      validateBranch(input.branch);
      await mkdir(deps.rootDir, { recursive: true });
      const dir = dirFor(input.sourceId);
      let exists = false;
      try {
        await deps.git.run(["rev-parse", "--is-inside-work-tree"], { cwd: dir });
        exists = true;
      } catch {
        exists = false;
      }
      if (!exists) {
        await rm(dir, { recursive: true, force: true });
        await deps.git.run(["clone", "--depth", "1", "--single-branch", "--branch", input.branch, "--", input.remoteUrl, dir], { cwd: deps.rootDir, credential: input.credential });
      } else {
        await deps.git.run(["fetch", "--depth", "1", "origin", input.branch], { cwd: dir, credential: input.credential });
        await deps.git.run(["reset", "--hard", `origin/${input.branch}`], { cwd: dir });
      }
      const { stdout } = await deps.git.run(["rev-parse", "HEAD"], { cwd: dir });
      return { commit: stdout.trim() };
    },

    /** The branches the remote has, without cloning: `ls-remote` is one round trip. */
    async branches(input: { remoteUrl: string; credential: string | null }): Promise<string[]> {
      validateRemoteUrl(input.remoteUrl);
      const { stdout } = await deps.git.run(["ls-remote", "--heads", "--", input.remoteUrl], { cwd: deps.rootDir, credential: input.credential });
      return stdout
        .split("\n")
        .map((line) => line.split("\t")[1] ?? "")
        .filter((ref) => ref.startsWith("refs/heads/"))
        .map((ref) => ref.slice("refs/heads/".length))
        .sort();
    },

    async remove(sourceId: string): Promise<void> {
      await rm(dirFor(sourceId), { recursive: true, force: true });
    },
  };
}

export type SkillGit = ReturnType<typeof createSkillGit>;

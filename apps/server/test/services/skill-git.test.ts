import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createGitRunner, createSkillGit, validateBranch, validateRemoteUrl, type GitRunner } from "../../src/services/skill-git";

/** Records every call; answers `rev-parse --is-inside-work-tree` with "not a repo" until a clone has happened. */
function fakeGit() {
  const calls: { args: string[]; cwd: string; credential: string | null | undefined }[] = [];
  const cloned = new Set<string>();
  const runner: GitRunner = {
    async run(args, options) {
      calls.push({ args, cwd: options.cwd, credential: options.credential });
      if (args[0] === "rev-parse" && args[1] === "--is-inside-work-tree") {
        if (!cloned.has(options.cwd)) throw new Error("fatal: not a git repository");
        return { stdout: "true\n", stderr: "" };
      }
      if (args[0] === "clone") cloned.add(args.at(-1) as string);
      if (args[0] === "rev-parse" && args[1] === "HEAD") return { stdout: "abc123\n", stderr: "" };
      if (args[0] === "ls-remote") return { stdout: "aaa\trefs/heads/main\nbbb\trefs/heads/feature/x\nccc\trefs/tags/v1\n", stderr: "" };
      return { stdout: "", stderr: "" };
    },
  };
  return { runner, calls };
}

describe("the remotes a source may point at", () => {
  it("takes https, ssh, and the git@ spelling", () => {
    for (const url of ["https://github.com/acme/skills.git", "ssh://git@github.com/acme/skills.git", "git@github.com:acme/skills.git"]) expect(() => validateRemoteUrl(url)).not.toThrow();
  });

  /** A remote is text somebody typed into a form, and a form must not be a way to read the disk. */
  it("refuses file:, bare paths and git's ext:: transport", () => {
    for (const url of ["file:///etc/passwd", "/etc/passwd", "../skills", "ext::sh -c 'id'", "http://insecure.example/x.git", "https://host"]) expect(() => validateRemoteUrl(url), url).toThrow();
  });

  it("refuses a branch that is not a branch name", () => {
    for (const branch of ["", "-flag", "a..b", "x/", "x.lock", "a b"]) expect(() => validateBranch(branch), branch).toThrow();
    for (const branch of ["main", "feature/x", "v1.2"]) expect(() => validateBranch(branch)).not.toThrow();
  });
});

describe("cloning and refreshing", () => {
  /**
   * Property 1: git is called with an argument array, and the remote, the branch and the directory are each
   * one argument. There is no string anywhere a shell could read, and `--` ends the options so a remote
   * beginning with `-` cannot become one.
   */
  it("hands the remote and the branch to git as separate arguments behind --", async () => {
    const { runner, calls } = fakeGit();
    const git = createSkillGit({ git: runner, rootDir: mkdtempSync(join(tmpdir(), "flywheel-skills-")) });
    await git.refresh({ sourceId: "src-1", remoteUrl: "https://github.com/acme/skills.git", branch: "main", credential: null });
    const clone = calls.find((call) => call.args[0] === "clone");
    expect(clone?.args).toEqual(["clone", "--depth", "1", "--single-branch", "--branch", "main", "--", "https://github.com/acme/skills.git", expect.stringContaining("src-1")]);
    for (const call of calls) for (const arg of call.args) expect(arg, arg).not.toMatch(/[;&|`$]/);
  });

  it("fetches and resets on a second refresh rather than cloning again", async () => {
    const { runner, calls } = fakeGit();
    const git = createSkillGit({ git: runner, rootDir: mkdtempSync(join(tmpdir(), "flywheel-skills-")) });
    await git.refresh({ sourceId: "src-1", remoteUrl: "https://github.com/acme/skills.git", branch: "main", credential: null });
    calls.length = 0;
    const { commit } = await git.refresh({ sourceId: "src-1", remoteUrl: "https://github.com/acme/skills.git", branch: "main", credential: null });
    expect(commit).toBe("abc123");
    expect(calls.map((call) => call.args[0])).toEqual(["rev-parse", "fetch", "reset", "rev-parse"]);
    expect(calls.find((call) => call.args[0] === "reset")?.args).toEqual(["reset", "--hard", "origin/main"]);
  });

  /**
   * Property 2: the credential reaches git through the runner's own channel and is in no argument.
   *
   * The runner is handed it separately, and nothing it is told about the clone contains it. The real
   * runner then puts it in an askpass helper; that is tested below against the real `git`.
   */
  it("passes the credential beside the arguments, never inside them", async () => {
    const { runner, calls } = fakeGit();
    const git = createSkillGit({ git: runner, rootDir: mkdtempSync(join(tmpdir(), "flywheel-skills-")) });
    await git.refresh({ sourceId: "src-1", remoteUrl: "https://github.com/acme/skills.git", branch: "main", credential: "ghp_SECRET" });
    const clone = calls.find((call) => call.args[0] === "clone");
    expect(clone?.credential).toBe("ghp_SECRET");
    for (const call of calls) expect(call.args.join(" ")).not.toContain("ghp_SECRET");
  });

  it("lists the remote's branches without cloning", async () => {
    const { runner, calls } = fakeGit();
    const git = createSkillGit({ git: runner, rootDir: mkdtempSync(join(tmpdir(), "flywheel-skills-")) });
    expect(await git.branches({ remoteUrl: "git@github.com:acme/skills.git", credential: null })).toEqual(["feature/x", "main"]);
    expect(calls.every((call) => call.args[0] !== "clone")).toBe(true);
  });
});

describe("the real runner", () => {
  /**
   * Against the real `git`, with a command that makes git print its environment: the credential is in no
   * argument and in no variable git would log. It is reachable only through the askpass helper, which is
   * gone by the time the call returns.
   */
  it("keeps the credential out of the arguments and the environment, and removes the helper afterwards", async () => {
    const runner = createGitRunner();
    const cwd = mkdtempSync(join(tmpdir(), "flywheel-git-"));
    // `git var GIT_ASKPASS`-ish: ask git to run a one-off alias that echoes its environment.
    const { stdout } = await runner.run(["-c", "alias.env=!env", "env"], { cwd, credential: "tok_VERY_SECRET" });
    expect(stdout).toContain("GIT_ASKPASS=");
    expect(stdout).not.toContain("tok_VERY_SECRET");
    const helper = stdout.match(/GIT_ASKPASS=(\S+)/)?.[1] as string;
    // The helper directory was removed in `finally`.
    const { existsSync } = await import("node:fs");
    expect(existsSync(helper)).toBe(false);
  });
});

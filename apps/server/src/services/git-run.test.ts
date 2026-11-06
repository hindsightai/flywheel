import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitError, runGit } from "./git-run";

describe("running git", () => {
  let tmp: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "hos-git-run-"));
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  it("reads no global config, and a token never reaches the arguments", async () => {
    // A file on PATH named `git` writes its arguments and its environment to files.
    const script = join(tmp, "git");
    writeFileSync(script, `#!/bin/sh\nprintf '%s\\n' "$@" > "${tmp}/args.txt"\nenv > "${tmp}/env.txt"\n`);
    chmodSync(script, 0o755);
    await runGit(["version"], { cwd: tmp, token: "secret-token" }, { PATH: `${tmp}:${process.env.PATH}` });
    expect(readFileSync(join(tmp, "args.txt"), "utf8")).not.toContain("secret-token");
    const env = readFileSync(join(tmp, "env.txt"), "utf8");
    expect(env).toContain("GIT_CONFIG_GLOBAL=/dev/null");
    expect(env).toContain("GIT_CONFIG_NOSYSTEM=1");
    expect(env).toContain("GIT_TERMINAL_PROMPT=0");
    expect(env).toContain("GIT_CONFIG_KEY_0=http.extraHeader");
    expect(env).not.toContain("secret-token");
    expect(env).toContain(Buffer.from("x-access-token:secret-token").toString("base64"));
  });

  it("passes no variable the caller did not name", async () => {
    process.env.HOS_GIT_RUN_PROBE = "leak";
    try {
      const script = join(tmp, "git");
      writeFileSync(script, `#!/bin/sh\nenv > "${tmp}/env.txt"\n`);
      chmodSync(script, 0o755);
      await runGit(["version"], { cwd: tmp }, { PATH: `${tmp}:${process.env.PATH}` });
      expect(readFileSync(join(tmp, "env.txt"), "utf8")).not.toContain("HOS_GIT_RUN_PROBE");
    } finally {
      delete process.env.HOS_GIT_RUN_PROBE;
    }
  });

  it("sets no token variable when it has no token", async () => {
    const script = join(tmp, "git");
    writeFileSync(script, `#!/bin/sh\nenv > "${tmp}/env.txt"\n`);
    chmodSync(script, 0o755);
    await runGit(["version"], { cwd: tmp }, { PATH: `${tmp}:${process.env.PATH}` });
    expect(readFileSync(join(tmp, "env.txt"), "utf8")).not.toContain("GIT_CONFIG_COUNT");
  });

  it("throws a GitError that holds git's stderr", async () => {
    const error = await runGit(["rev-parse", "--verify", "nothing"], { cwd: tmp }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GitError);
    expect((error as GitError).stderr.length).toBeGreaterThan(0);
  });
});

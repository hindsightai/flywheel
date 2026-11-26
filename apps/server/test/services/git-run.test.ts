import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GitError, runGit } from "../../src/services/git-run";

describe("a cancel", () => {
  it("stops the command that runs, and rejects soon", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hos-git-abort-"));
    const controller = new AbortController();
    const started = Date.now();
    const running = runGit(["-c", "alias.wait=!sleep 20", "wait"], { cwd: dir, signal: controller.signal });
    setTimeout(() => controller.abort(), 100);
    await expect(running).rejects.toBeInstanceOf(GitError);
    expect(Date.now() - started).toBeLessThan(5_000);
    rmSync(dir, { recursive: true, force: true });
  });
});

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

  const fakeGit = (body: string): string => {
    const script = join(tmp, "git");
    writeFileSync(script, `#!/bin/sh\n${body}\n`);
    chmodSync(script, 0o755);
    return `${tmp}:${process.env.PATH}`;
  };

  it("turns off hooks, the file system monitor and the ext transport on every call", async () => {
    const PATH = fakeGit(`printf '%s\\n' "$@" > "${tmp}/args.txt"`);
    await runGit(["status"], { cwd: tmp }, { PATH });
    const args = readFileSync(join(tmp, "args.txt"), "utf8").split("\n");
    expect(args).toEqual(expect.arrayContaining(["core.hooksPath=/dev/null", "core.fsmonitor=false", "protocol.ext.allow=never", "status"]));
    expect(args).not.toContain("http.followRedirects=false");
  });

  it("follows no redirect when it has a token", async () => {
    const PATH = fakeGit(`printf '%s\\n' "$@" > "${tmp}/args.txt"`);
    await runGit(["status"], { cwd: tmp, token: "t" }, { PATH });
    expect(readFileSync(join(tmp, "args.txt"), "utf8")).toContain("http.followRedirects=false");
  });

  it("sets a ceiling at the parent of cwd and keeps English, whatever the caller passes", async () => {
    const PATH = fakeGit(`env > "${tmp}/env.txt"`);
    await runGit(["status"], { cwd: tmp }, { PATH, LC_ALL: "de_DE.UTF-8", GIT_CEILING_DIRECTORIES: "/" });
    const env = readFileSync(join(tmp, "env.txt"), "utf8");
    expect(env).toContain("LC_ALL=C\n");
    expect(env).toContain(`GIT_CEILING_DIRECTORIES=${dirname(tmp)}\n`);
  });

  it("never finds a repository above cwd", async () => {
    const outer = join(tmp, "outer");
    mkdirSync(join(outer, "inner"), { recursive: true });
    execFileSync("git", ["init", "-q", outer], { env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null" } });
    await expect(runGit(["rev-parse", "--git-dir"], { cwd: join(outer, "inner") })).rejects.toBeInstanceOf(GitError);
  });

  it("removes a Basic credential from stderr", async () => {
    const PATH = fakeGit(`echo "remote: sent Authorization: Basic eC1hY2Nlc3MtdG9rZW46c2VjcmV0 back" >&2\nexit 1`);
    const error = (await runGit(["fetch"], { cwd: tmp }, { PATH }).catch((e: unknown) => e)) as GitError;
    expect(error.stderr).toContain("Basic [removed]");
    expect(error.stderr).not.toContain("eC1hY2Nlc3MtdG9rZW46c2VjcmV0");
  });

  describe("with a redirect", () => {
    let real: Server;
    let other: Server;
    afterEach(async () => {
      await Promise.all([real, other].map((s) => new Promise<void>((resolve) => (s ? s.close(() => resolve()) : resolve()))));
    });
    const listen = (server: Server): Promise<number> => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port)));

    it("sends the header to the real URL and to no other address", async () => {
      const otherSeen: Array<string | undefined> = [];
      const realSeen: Array<string | undefined> = [];
      other = createServer((req, res) => {
        otherSeen.push(req.headers.authorization);
        res.writeHead(401, { "WWW-Authenticate": "Basic" }).end();
      });
      const otherPort = await listen(other);
      real = createServer((req, res) => {
        realSeen.push(req.headers.authorization);
        res.writeHead(302, { Location: `http://127.0.0.1:${otherPort}${req.url}` }).end();
      });
      const realPort = await listen(real);
      await expect(runGit(["ls-remote", `http://127.0.0.1:${realPort}/acme/app.git`], { cwd: tmp, token: "secret-token" })).rejects.toBeInstanceOf(GitError);
      expect(realSeen[0]).toBe(`Basic ${Buffer.from("x-access-token:secret-token").toString("base64")}`);
      expect(otherSeen).toEqual([]);
    });
  });
});

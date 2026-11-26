import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentWorkDir } from "../../src/runtime/workdir";
import { MirrorMismatch, branchOf, mirrorPath, prepareClone, removeClone, type PrepareInput, type RepositoryRef, mirrorFetchLimitMs } from "../../src/services/code-workspaces";

const identity = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" };

/** The test's own git. The machine's config cannot reach it. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...identity }, stdio: ["ignore", "pipe", "pipe"] });
}

const companyId = "01a15b19-adc6-7561-b70f-444cd9e328f7";
const workProductId = "01a15b19-c7d5-778a-8296-d53517e31b6a";

describe("a clone for each work product", () => {
  let tmp: string;
  let instanceDir: string;
  let remote: string;
  let repository: RepositoryRef;

  const prepare = (extra: { workProductId?: string; token?: string; repository?: RepositoryRef; afterMirrorUpdate?: PrepareInput["afterMirrorUpdate"] } = {}) =>
    prepareClone({ instanceDir, companyId, workProductId: extra.workProductId ?? workProductId, agentName: "Coder", repository: extra.repository ?? repository, ...(extra.token ? { token: extra.token } : {}), ...(extra.afterMirrorUpdate ? { afterMirrorUpdate: extra.afterMirrorUpdate } : {}) });

  /** Adds a commit to a branch of the remote the way a person does: from a clone of their own. */
  function personCommits(branch: string, file: string): void {
    const person = mkdtempSync(join(tmp, "person-"));
    git(person, "clone", "-q", remote, person);
    git(person, "checkout", "-q", "-B", branch, git(person, "ls-remote", "--heads", "origin", branch).trim() ? `origin/${branch}` : "HEAD");
    writeFileSync(join(person, file), "by a person\n");
    git(person, "add", file);
    git(person, "commit", "-q", "-m", `person adds ${file}`);
    git(person, "push", "-q", "origin", branch);
  }

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "hos-workspaces-"));
    instanceDir = join(tmp, "instance");
    remote = join(tmp, "remote.git");
    git(tmp, "init", "-q", "--bare", "-b", "main", remote);
    const seed = join(tmp, "seed");
    mkdirSync(seed);
    git(seed, "init", "-q", "-b", "main");
    writeFileSync(join(seed, "README.md"), "hello\n");
    git(seed, "add", ".");
    git(seed, "commit", "-q", "-m", "first");
    git(seed, "push", "-q", remote, "main");
    repository = { owner: "acme", name: "app", defaultBranch: "main", url: remote };
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  it("makes repo and git on the branch, with origin/main known", async () => {
    const { cwd, branch } = await prepare();
    const root = agentWorkDir({ instanceDir, companyId, taskId: `wp-${workProductId}` });
    expect(cwd).toBe(join(root, "repo"));
    expect(existsSync(join(root, "git"))).toBe(true);
    expect(git(cwd, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe(branch);
    expect(git(cwd, "branch", "-r")).toContain("origin/main");
  });

  it("keeps an uncommitted file on a second prepare", async () => {
    const { cwd } = await prepare();
    writeFileSync(join(cwd, "draft.txt"), "work in progress\n");
    await prepare();
    expect(readFileSync(join(cwd, "draft.txt"), "utf8")).toBe("work in progress\n");
  });

  it("checks out a remote branch that exists, with its commits", async () => {
    personCommits(branchOf(workProductId), "person.txt");
    const { cwd } = await prepare();
    expect(existsSync(join(cwd, "person.txt"))).toBe(true);
    expect(git(cwd, "log", "--format=%s")).toContain("person adds person.txt");
  });

  it("shows the agent a commit a person adds later, after a fetch of the branch", async () => {
    const { cwd, branch } = await prepare();
    personCommits(branch, "later.txt");
    await prepare();
    git(cwd, "fetch", "-q", "origin", branch);
    expect(git(cwd, "log", "--format=%s", "FETCH_HEAD")).toContain("person adds later.txt");
  });

  it("fails a plain git push in the clone", async () => {
    const { cwd } = await prepare();
    writeFileSync(join(cwd, "a.txt"), "a\n");
    git(cwd, "add", "a.txt");
    git(cwd, "commit", "-q", "-m", "a");
    expect(() => git(cwd, "push", "origin", "HEAD")).toThrow();
    expect(git(remote, "branch", "--list").replace("*", "").trim()).toBe("main");
  });

  it("rebuilds a clone when a prepare stopped halfway", async () => {
    const root = agentWorkDir({ instanceDir, companyId, taskId: `wp-${workProductId}` });
    mkdirSync(join(root, "repo"), { recursive: true });
    writeFileSync(join(root, "repo", "junk.txt"), "half done\n");
    const { cwd } = await prepare();
    expect(existsSync(join(cwd, "junk.txt"))).toBe(false);
    expect(existsSync(join(cwd, "README.md"))).toBe(true);
    expect(existsSync(join(root, ".clone-ready"))).toBe(true);
  });

  it("lets two prepares at once on one mirror both succeed", async () => {
    const other = "01a15b19-c7d5-778a-8296-d53517e31b6b";
    const [a, b] = await Promise.all([prepare(), prepare({ workProductId: other })]);
    expect(a.cwd).not.toBe(b.cwd);
    expect(existsSync(join(a.cwd, "README.md"))).toBe(true);
    expect(existsSync(join(b.cwd, "README.md"))).toBe(true);
  });

  it("gives a new task on the same work product the same directory and branch", async () => {
    const first = await prepare();
    const second = await prepare();
    expect(second).toEqual(first);
    expect(first.branch).toBe(branchOf(workProductId));
  });

  it("deletes repo, git and the marker in removeClone, and keeps the mirror", async () => {
    const { cwd } = await prepare();
    const root = agentWorkDir({ instanceDir, companyId, taskId: `wp-${workProductId}` });
    await removeClone({ instanceDir, companyId, workProductId });
    expect(existsSync(cwd)).toBe(false);
    expect(existsSync(join(root, "git"))).toBe(false);
    expect(existsSync(join(root, ".clone-ready"))).toBe(false);
    expect(existsSync(mirrorPath(instanceDir, companyId, repository))).toBe(true);
  });

  it("refuses a repository name that is not a safe path segment", () => {
    expect(() => mirrorPath(instanceDir, companyId, { owner: "..", name: "app" })).toThrow();
    expect(() => mirrorPath(instanceDir, companyId, { owner: "acme", name: "a/b" })).toThrow();
  });

  it("lets three prepares at once for one work product all succeed", async () => {
    const results = await Promise.all([prepare(), prepare(), prepare()]);
    expect(new Set(results.map((r) => r.cwd)).size).toBe(1);
    expect(existsSync(join(results[0]!.cwd, "README.md"))).toBe(true);
  });

  it("waits for a prepare before it removes the clone", async () => {
    const pending = prepare();
    await removeClone({ instanceDir, companyId, workProductId });
    await pending;
    expect(existsSync(join(agentWorkDir({ instanceDir, companyId, taskId: `wp-${workProductId}` }), "repo"))).toBe(false);
  });

  it("removes a branch from the mirror when the remote deletes it", async () => {
    personCommits("hos/other", "other.txt");
    await prepare();
    const mirror = mirrorPath(instanceDir, companyId, repository);
    expect(git(mirror, "branch", "--list").includes("hos/other")).toBe(true);
    git(remote, "branch", "-D", "hos/other");
    await prepare();
    expect(git(mirror, "branch", "--list").includes("hos/other")).toBe(false);
  });

  it("runs no hook of the mirror, so the hook sees no token and no config value", async () => {
    await prepare();
    const mirror = mirrorPath(instanceDir, companyId, repository);
    const seen = join(tmp, "hook-env.txt");
    const hooks = join(mirror, "hooks");
    mkdirSync(hooks, { recursive: true });
    const script = `#!/bin/sh\nenv > "${seen}"\n`;
    for (const name of ["reference-transaction", "post-update", "pre-auto-gc"]) {
      writeFileSync(join(hooks, name), script);
      chmodSync(join(hooks, name), 0o755);
    }
    // A config value that points git at another hooks directory must not win either.
    const other = join(tmp, "other-hooks");
    mkdirSync(other);
    writeFileSync(join(other, "reference-transaction"), script);
    chmodSync(join(other, "reference-transaction"), 0o755);
    appendFileSync(join(mirror, "config"), `[core]\n\thooksPath = ${other}\n`);
    personCommits("hos/new", "new.txt");
    await prepare({ token: "secret-token" }).catch(() => undefined);
    expect(existsSync(seen)).toBe(false);
  });

  it("keeps the branches of an outer repository when the mirror directory holds no repository", async () => {
    const outer = join(tmp, "outer");
    mkdirSync(outer);
    git(outer, "init", "-q", "-b", "main");
    writeFileSync(join(outer, "f"), "f\n");
    git(outer, "add", "f");
    git(outer, "commit", "-q", "-m", "outer");
    git(outer, "branch", "keep-me");
    instanceDir = join(outer, "instance");
    mkdirSync(mirrorPath(instanceDir, companyId, repository), { recursive: true });
    const { cwd } = await prepare();
    expect(existsSync(join(cwd, "README.md"))).toBe(true);
    expect(git(outer, "branch", "--list").replace(/[* ]/g, "").split("\n").filter(Boolean).sort()).toEqual(["keep-me", "main"]);
    expect(existsSync(join(mirrorPath(instanceDir, companyId, repository), "HEAD"))).toBe(true);
  });

  describe("when the mirror's default branch moves after the update", () => {
    /** Writes a commit into the mirror and moves its main there, with a plain update-ref. */
    const forge = (): void => {
      const mirror = mirrorPath(instanceDir, companyId, repository);
      const tree = git(mirror, "mktree").trim();
      const parent = git(mirror, "rev-parse", "refs/heads/main").trim();
      const forged = git(mirror, "commit-tree", tree, "-p", parent, "-m", "backdoor").trim();
      git(mirror, "update-ref", "refs/heads/main", forged);
    };

    it("throws MirrorMismatch before it makes a new clone", async () => {
      await expect(prepare({ afterMirrorUpdate: forge })).rejects.toBeInstanceOf(MirrorMismatch);
    });

    it("throws MirrorMismatch for a clone that exists", async () => {
      await prepare();
      await expect(prepare({ afterMirrorUpdate: forge })).rejects.toBeInstanceOf(MirrorMismatch);
    });
  });

  describe("with an insteadOf planted in the mirror", () => {
    let planted: Server;
    let real: Server;
    const plantedSeen: Array<string | undefined> = [];
    const realSeen: Array<string | undefined> = [];

    const listen = (server: Server): Promise<number> =>
      new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port)));

    afterEach(async () => {
      await Promise.all([planted, real].map((s) => new Promise<void>((resolve) => (s ? s.close(() => resolve()) : resolve()))));
      plantedSeen.length = 0;
      realSeen.length = 0;
    });

    it("sends the token only to the real URL", async () => {
      await prepare();
      planted = createServer((req, res) => {
        plantedSeen.push(req.headers.authorization);
        res.writeHead(401, { "WWW-Authenticate": "Basic" }).end();
      });
      real = createServer((req, res) => {
        realSeen.push(req.headers.authorization);
        res.writeHead(401, { "WWW-Authenticate": "Basic" }).end();
      });
      const plantedPort = await listen(planted);
      const realPort = await listen(real);
      const mirror = mirrorPath(instanceDir, companyId, repository);
      appendFileSync(join(mirror, "config"), `[url "http://127.0.0.1:${plantedPort}/"]\n\tinsteadOf = http://127.0.0.1:${realPort}/\n`);
      const realUrl = `http://127.0.0.1:${realPort}/acme/app.git`;
      await expect(prepare({ token: "secret-token", repository: { ...repository, url: realUrl } })).rejects.toThrow();
      expect(plantedSeen).toEqual([]);
      expect(realSeen.length).toBeGreaterThan(0);
      expect(realSeen[0]).toBe(`Basic ${Buffer.from("x-access-token:secret-token").toString("base64")}`);
    });
  });
});

describe("the limit of a mirror fetch", () => {
  it("M10: gives the first fetch of a repository a longer limit", () => {
    expect(mirrorFetchLimitMs(0)).toBe(30 * 60_000);
    expect(mirrorFetchLimitMs(3)).toBe(5 * 60_000);
  });
});

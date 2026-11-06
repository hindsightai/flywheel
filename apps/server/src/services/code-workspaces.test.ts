import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentWorkDir } from "../runtime/workdir";
import { branchOf, mirrorPath, prepareClone, removeClone, type RepositoryRef } from "./code-workspaces";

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

  const prepare = (extra: { workProductId?: string; token?: string; repository?: RepositoryRef } = {}) =>
    prepareClone({ instanceDir, companyId, workProductId: extra.workProductId ?? workProductId, agentName: "Coder", repository: extra.repository ?? repository, ...(extra.token ? { token: extra.token } : {}) });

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
    removeClone({ instanceDir, companyId, workProductId });
    expect(existsSync(cwd)).toBe(false);
    expect(existsSync(join(root, "git"))).toBe(false);
    expect(existsSync(join(root, ".clone-ready"))).toBe(false);
    expect(existsSync(mirrorPath(instanceDir, companyId, repository))).toBe(true);
  });

  it("refuses a repository name that is not a safe path segment", () => {
    expect(() => mirrorPath(instanceDir, companyId, { owner: "..", name: "app" })).toThrow();
    expect(() => mirrorPath(instanceDir, companyId, { owner: "acme", name: "a/b" })).toThrow();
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

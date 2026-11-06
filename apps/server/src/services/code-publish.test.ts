import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentWorkDir } from "../runtime/workdir";
import { NothingToPublish, PublishConflict, PushRejected, WorkflowChangeRefused, publishBranch } from "./code-publish";
import { branchOf, mirrorPath, prepareClone, type RepositoryRef } from "./code-workspaces";

const identity = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" };

/** The test's own git. The machine's config cannot reach it. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...identity }, stdio: ["ignore", "pipe", "pipe"] });
}

const companyId = "01a15b19-adc6-7561-b70f-444cd9e328f7";
const workProductId = "01a15b19-c7d5-778a-8296-d53517e31b6a";
const leftovers = (): string[] => readdirSync(tmpdir()).filter((name) => name.startsWith("hos-publish-") || name.startsWith("hos-fetch-"));

describe("the server pushes an agent's branch", () => {
  let tmp: string;
  let instanceDir: string;
  let remote: string;
  let repository: RepositoryRef;
  let repo: string;
  let branch: string;

  const publish = (lastPushedSha: string | null) => publishBranch({ instanceDir, companyId, workProductId, repo, repository, lastPushedSha });
  const commit = (file: string, text = "agent\n") => {
    writeFileSync(join(repo, file), text);
    git(repo, "add", file);
    git(repo, "commit", "-q", "-m", `agent adds ${file}`);
  };
  const remoteTip = () => git(remote, "rev-parse", `refs/heads/${branch}`).trim();
  const mainCount = () => git(remote, "rev-list", "--count", "main").trim();

  /** A person adds a commit to the branch on the remote, from a clone of their own. */
  function personCommits(file: string): void {
    const person = mkdtempSync(join(tmp, "person-"));
    git(person, "clone", "-q", remote, person);
    git(person, "checkout", "-q", "-B", branch, `origin/${branch}`);
    writeFileSync(join(person, file), "by a person\n");
    git(person, "add", file);
    git(person, "commit", "-q", "-m", `person adds ${file}`);
    git(person, "push", "-q", "origin", branch);
  }

  function hook(name: string, script: string): string {
    const path = join(remote, "hooks", name);
    mkdirSync(join(remote, "hooks"), { recursive: true });
    writeFileSync(path, `#!/bin/sh\n${script}\n`);
    chmodSync(path, 0o755);
    return path;
  }

  beforeEach(async () => {
    tmp = mkdtempSync(join(tmpdir(), "hos-pubtest-"));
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
    const prepared = await prepareClone({ instanceDir, companyId, workProductId, agentName: "Coder", repository });
    repo = prepared.cwd;
    branch = prepared.branch;
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  it("creates the branch on the first push, and main keeps its commit count", async () => {
    commit("a.txt");
    const before = mainCount();
    const result = await publish(null);
    expect(result.branch).toBe(branch);
    expect(result.sha).toBe(git(repo, "rev-parse", "HEAD").trim());
    expect(remoteTip()).toBe(result.sha);
    expect(mainCount()).toBe(before);
  });

  it("pushes a commit amended in the clone over the last push", async () => {
    commit("a.txt");
    const first = await publish(null);
    writeFileSync(join(repo, "a.txt"), "changed\n");
    git(repo, "add", "a.txt");
    git(repo, "commit", "-q", "--amend", "-m", "agent adds a.txt again");
    const second = await publish(first.sha);
    expect(second.sha).not.toBe(first.sha);
    expect(remoteTip()).toBe(second.sha);
  });

  it("fails with PublishConflict on a commit a person added, and that commit stays", async () => {
    commit("a.txt");
    const first = await publish(null);
    personCommits("person.txt");
    const personTip = remoteTip();
    commit("b.txt");
    await expect(publish(first.sha)).rejects.toBeInstanceOf(PublishConflict);
    expect(remoteTip()).toBe(personTip);
  });

  it("pushes after the agent fetches the branch, rebases and calls again", async () => {
    commit("a.txt");
    const first = await publish(null);
    personCommits("person.txt");
    commit("b.txt");
    await expect(publish(first.sha)).rejects.toBeInstanceOf(PublishConflict);
    git(repo, "fetch", "-q", "origin", branch);
    git(repo, "rebase", "-q", "FETCH_HEAD");
    const second = await publish(first.sha);
    expect(remoteTip()).toBe(second.sha);
    expect(git(remote, "log", "--format=%s", `refs/heads/${branch}`)).toContain("person adds person.txt");
  });

  it("publishes again after a push that worked and a pull request call that failed", async () => {
    commit("a.txt");
    const first = await publish(null);
    // The caller lost the pull request call, but it kept the sha of the push.
    commit("b.txt");
    const second = await publish(first.sha);
    expect(remoteTip()).toBe(second.sha);
  });

  it("runs no pre-push hook from the clone or from the mirror", async () => {
    commit("a.txt");
    await publish(null);
    const marker = join(tmp, "hook-ran");
    for (const dir of [join(agentWorkDir({ instanceDir, companyId, taskId: `wp-${workProductId}` }), "git", "hooks"), join(mirrorPath(instanceDir, companyId, repository), "hooks")]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "pre-push"), `#!/bin/sh\ntouch "${marker}"\n`);
      chmodSync(join(dir, "pre-push"), 0o755);
    }
    commit("b.txt");
    await publish(git(remote, "rev-parse", `refs/heads/${branch}`).trim());
    expect(existsSync(marker)).toBe(false);
  });

  it("ignores an insteadOf planted in the mirror's config", async () => {
    const decoy = join(tmp, "decoy.git");
    git(tmp, "init", "-q", "--bare", "-b", "main", decoy);
    appendFileSync(join(mirrorPath(instanceDir, companyId, repository), "config"), `[url "${decoy}"]\n\tinsteadOf = ${remote}\n`);
    commit("a.txt");
    const result = await publish(null);
    expect(remoteTip()).toBe(result.sha);
    expect(git(decoy, "branch", "--list").trim()).toBe("");
  });

  it("fails with NothingToPublish when the clone has no commit beyond the default branch", async () => {
    await expect(publish(null)).rejects.toBeInstanceOf(NothingToPublish);
  });

  it("fails with PushRejected when the remote rejects the push for another reason", async () => {
    const path = hook("pre-receive", `echo "protected branch: no push allowed" >&2\nexit 1`);
    commit("a.txt");
    const error = await publish(null).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PushRejected);
    expect(error).not.toBeInstanceOf(PublishConflict);
    rmSync(path);
  });

  it("fails with WorkflowChangeRefused when the remote rejects a workflow change", async () => {
    const path = hook("pre-receive", `echo "refusing to allow a GitHub App to create or update workflow without workflows permission" >&2\nexit 1`);
    mkdirSync(join(repo, ".github", "workflows"), { recursive: true });
    commit(join(".github", "workflows", "ci.yml"), "name: ci\n");
    await expect(publish(null)).rejects.toBeInstanceOf(WorkflowChangeRefused);
    rmSync(path);
  });

  it("leaves no temporary directory after a success or after a failure", async () => {
    const before = leftovers();
    commit("a.txt");
    const first = await publish(null);
    expect(leftovers()).toEqual(before);
    personCommits("person.txt");
    commit("b.txt");
    await expect(publish(first.sha)).rejects.toBeInstanceOf(PublishConflict);
    expect(leftovers()).toEqual(before);
  });
});

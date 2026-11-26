import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentWorkDir } from "../../src/runtime/workdir";
import { GitError } from "../../src/services/git-run";
import { NothingToPublish, PublishConflict, PushRejected, WorkflowChangeRefused, publishBranch } from "../../src/services/code-publish";
import { branchOf, mirrorPath, prepareClone, type RepositoryRef } from "../../src/services/code-workspaces";

const identity = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" };

/** The test's own git. The machine's config cannot reach it. */
function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...identity }, stdio: ["ignore", "pipe", "pipe"] });
}

const companyId = "01a15b19-adc6-7561-b70f-444cd9e328f7";
const workProductId = "01a15b19-c7d5-778a-8296-d53517e31b6a";
/** Another test file also makes these directories, so this file looks in a temporary directory of its own. */
process.env.TMPDIR = mkdtempSync(join(tmpdir(), "hos-pubfile-"));
const leftovers = (): string[] => readdirSync(tmpdir()).filter((name) => name.startsWith("hos-publish-") || name.startsWith("hos-fetch-"));

describe("the server pushes an agent's branch", () => {
  let tmp: string;
  let instanceDir: string;
  let remote: string;
  let repository: RepositoryRef;
  let repo: string;
  let branch: string;

  const publish = (lastPushedSha: string | null, beforePush?: () => Promise<void> | void) => publishBranch({ instanceDir, companyId, workProductId, repo, repository, lastPushedSha, ...(beforePush ? { beforePush } : {}) });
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

  /** A person creates the branch on the remote, from a commit of their own. */
  function personCreatesBranch(): void {
    const person = mkdtempSync(join(tmp, "creator-"));
    git(person, "clone", "-q", remote, person);
    git(person, "checkout", "-q", "-b", branch);
    writeFileSync(join(person, "first.txt"), "by a person\n");
    git(person, "add", "first.txt");
    git(person, "commit", "-q", "-m", "person starts the branch");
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
    // The name holds "workflow", and git prints the URL in every message. A match on that word alone is a fault.
    remote = join(tmp, "workflow-tools.git");
    git(tmp, "init", "-q", "--bare", "-b", "main", remote);
    const seed = join(tmp, "seed");
    mkdirSync(seed);
    git(seed, "init", "-q", "-b", "main");
    writeFileSync(join(seed, "README.md"), "hello\n");
    git(seed, "add", ".");
    git(seed, "commit", "-q", "-m", "first");
    git(seed, "push", "-q", remote, "main");
    repository = { owner: "acme", name: "workflow-tools", defaultBranch: "main", url: remote };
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

  it("fails with PublishConflict when a person's commit lands after the update, and that commit stays", async () => {
    commit("a.txt");
    const first = await publish(null);
    commit("b.txt");
    let personTip = "";
    await expect(
      publish(first.sha, () => {
        personCommits("person.txt");
        personTip = remoteTip();
      }),
    ).rejects.toBeInstanceOf(PublishConflict);
    expect(remoteTip()).toBe(personTip);
    expect(git(remote, "log", "--format=%s", `refs/heads/${branch}`)).toContain("person adds person.txt");
  });

  it("fails with PublishConflict, not WorkflowChangeRefused, for a stale lease in a repository named workflow-tools", async () => {
    commit("a.txt");
    const error = await publish(null, () => personCreatesBranch()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PublishConflict);
    expect(error).not.toBeInstanceOf(WorkflowChangeRefused);
  });

  it("runs no hook of the mirror during a publish", async () => {
    commit("a.txt");
    await publish(null);
    const seen = join(tmp, "hook-env.txt");
    const hooks = join(mirrorPath(instanceDir, companyId, repository), "hooks");
    mkdirSync(hooks, { recursive: true });
    for (const name of ["reference-transaction", "post-update"]) {
      writeFileSync(join(hooks, name), `#!/bin/sh\nenv > "${seen}"\n`);
      chmodSync(join(hooks, name), 0o755);
    }
    // A new branch on the remote makes the next update write a ref in the mirror, which is when a hook would run.
    git(remote, "branch", "extra", "main");
    commit("b.txt");
    await publish(git(remote, "rev-parse", `refs/heads/${branch}`).trim());
    expect(existsSync(seen)).toBe(false);
  });

  it("publishes a commit even when the clone's origin/main is forged to hide it", async () => {
    commit("a.txt");
    git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    const result = await publish(null);
    expect(remoteTip()).toBe(result.sha);
  });

  it("publishes when the default branch moved on the remote after the clone was made", async () => {
    commit("a.txt");
    const person = mkdtempSync(join(tmp, "mover-"));
    git(person, "clone", "-q", remote, person);
    writeFileSync(join(person, "m.txt"), "moved\n");
    git(person, "add", "m.txt");
    git(person, "commit", "-q", "-m", "main moves");
    git(person, "push", "-q", "origin", "main");
    const result = await publish(null);
    expect(remoteTip()).toBe(result.sha);
    expect(git(remote, "rev-list", "--count", "main").trim()).toBe("2");
  });

  it("fails with NothingToPublish when the clone has no commit beyond the default branch", async () => {
    await expect(publish(null)).rejects.toBeInstanceOf(NothingToPublish);
  });

  it("I2: keeps a foreign tip in the history of a later push, though the tip is the last push", async () => {
    commit("page.md");
    const first = await publish(null);
    personCommits("person.md");
    const person = remoteTip();
    git(repo, "fetch", "-q", remote, branch);
    git(repo, "merge", "-q", "--no-edit", "FETCH_HEAD");
    commit("mine.md");
    const second = await publish(first.sha);
    expect(second.foreignTipSha).toBe(person);
    git(repo, "reset", "-q", "--hard", first.sha);
    commit("after-reset.md");
    const refused = publishBranch({ instanceDir, companyId, workProductId, repo, repository, lastPushedSha: second.sha, foreignTipSha: second.foreignTipSha });
    await expect(refused).rejects.toBeInstanceOf(PublishConflict);
    expect(remoteTip()).toBe(second.sha);
  });

  it("I2: with no foreign tip, an agent's own amend still pushes", async () => {
    commit("page.md");
    const first = await publish(null);
    git(repo, "commit", "-q", "--amend", "-m", "amended");
    expect((await publish(first.sha)).foreignTipSha).toBeNull();
  });

  it("M8: a remote that does not answer is no rejection, and the git error goes to the caller", async () => {
    commit("page.md");
    const moved = `${remote}-gone`;
    const error = await publish(null, () => renameSync(remote, moved)).catch((err: unknown) => err);
    renameSync(moved, remote);
    expect(error).toBeInstanceOf(GitError);
    expect(error).not.toBeInstanceOf(PushRejected);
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

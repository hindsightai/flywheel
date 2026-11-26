import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { agents, agentTaskSessions, agentWakeupRequests, newId, pipelineStages, pullRequests, runs, tasks } from "@hindsight-os/db";
import { aClone, aCodeRepository, aCodeWorkProduct, commitIn, giveCodeAccess, git, nameRepository, type CodeRepository } from "../support/code-repository";
import { GitError } from "../../src/services/git-run";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { aSandboxEnvironment, createTask, lastRun, wakesFor } from "../support/fixtures";
import { agentWorkDir } from "../../src/runtime/workdir";

let ctx: TestContext;
let instanceDir: string;
let setup: Awaited<ReturnType<typeof aCodeWorkProduct>>;
let repository: CodeRepository;

beforeAll(async () => {
  instanceDir = mkdtempSync(join(tmpdir(), "hos-exec-code-"));
  ctx = await createTestContext({ instanceDir }, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  setup = await aCodeWorkProduct(ctx);
  repository = await aCodeRepository(ctx, setup.company.id, setup.engineer.id);
  await nameRepository(ctx, setup.task.id, repository.id);
});
afterEach(() => repository.remove());
afterAll(async () => {
  await ctx.close();
  rmSync(instanceDir, { recursive: true, force: true });
});

const drive = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};
const taskRow = async (id = setup.task.id) => (await ctx.db.select().from(tasks).where(eq(tasks.id, id)))[0]!;
const openStep = () => ({ method: "POST" as const, path: "/api/v1/agents/me/pull-requests", body: { taskId: setup.task.id, title: "Add a page", body: "This adds a page." } });

describe("a run that opened a pull request", () => {
  beforeEach(async () => {
    await aClone({ instanceDir }, setup.company.id, setup.workProduct.id, repository);
  });
  const commitInClone = async () => {
    const clone = (await aClone({ instanceDir }, setup.company.id, setup.workProduct.id, repository)).cwd;
    commitIn(clone, "page.md");
  };

  it("with the task left waiting is advanced, and gets no continuation and no sentence", async () => {
    await commitInClone();
    // An agent cannot write `waitingOn`. A stage the server moves a work product out of opens its task this way.
    await ctx.db.update(tasks).set({ waitingOn: "The pull request on GitHub", waitingSince: new Date() }).where(eq(tasks.id, setup.task.id));
    ctx.fakeAdapter.behave({ script: [openStep()] });
    await drive();
    const run = await lastRun(ctx, setup.company.id);
    expect(run).toMatchObject({ status: "completed", outcome: "advanced" });
    expect(run.effects).toMatchObject({ pullRequestOpened: true });
    const wakes = await wakesFor(ctx, setup.company.id, setup.engineer.id);
    expect(wakes.filter((wake) => wake.reason === "continuation")).toHaveLength(0);
    expect(await taskRow()).toMatchObject({ blockedReasonCode: null, waitingOn: "The pull request on GitHub" });
    expect(ctx.fakeGithub.pulls).toHaveLength(1);
  });

  it("with no waiting party makes the task wait on the pull request, so the poll can wake it and nothing asks the person", async () => {
    await commitInClone();
    ctx.fakeAdapter.behave({ script: [openStep()] });
    await drive();
    expect(await lastRun(ctx, setup.company.id)).toMatchObject({ outcome: "advanced" });
    const row = await taskRow();
    expect(row).toMatchObject({ blockedReasonCode: null, waitingOn: "The pull request on GitHub" });
    expect(row.waitingSince).toBeInstanceOf(Date);
    expect(await ctx.services.pullRequests.wakeWaitingTask(setup.company.id, setup.workProduct.id, { detail: "preview:sha-1" })).toBe(true);
  });

  it("a later run that only reads a waiting task is advanced, and gets no continuation and no stranded sentence", async () => {
    await ctx.db.update(tasks).set({ waitingOn: "The pull request on GitHub", waitingSince: new Date() }).where(eq(tasks.id, setup.task.id));
    ctx.fakeAdapter.behave({ script: [{ method: "GET" as const, path: `/api/v1/agents/me/pull-requests/${setup.task.id}` }] });
    await drive();
    expect(await lastRun(ctx, setup.company.id)).toMatchObject({ status: "completed", outcome: "advanced" });
    const wakes = await wakesFor(ctx, setup.company.id, setup.engineer.id);
    expect(wakes.filter((wake) => wake.reason === "continuation")).toHaveLength(0);
    expect(await taskRow()).toMatchObject({ blockedReasonCode: null, waitingOn: "The pull request on GitHub" });
  });

  it("M6: a woken run that ends with no done, when the preview is ready, is no_progress, so the task cannot wait for ever", async () => {
    await ctx.db.update(pipelineStages).set({ advancedByServer: true }).where(eq(pipelineStages.id, setup.stages.get("later")!));
    await ctx.db.update(tasks).set({ waitingOn: "The pull request on GitHub", waitingSince: new Date() }).where(eq(tasks.id, setup.task.id));
    await ctx.db.insert(pullRequests).values({ id: newId(), companyId: setup.company.id, repositoryId: repository.id, workProductId: setup.workProduct.id, number: 7, url: "https://github.com/acme/site/pull/7", state: "draft", lastPushedSha: "abc", headSha: "abc", previewState: "ready", previewUrl: "https://site.example.test/" });
    ctx.fakeAdapter.behave({ script: [] });
    await drive();
    expect(await lastRun(ctx, setup.company.id)).toMatchObject({ outcome: "no_progress" });
    const wakes = await wakesFor(ctx, setup.company.id, setup.engineer.id);
    expect(wakes.filter((wake) => wake.reason === "continuation")).toHaveLength(1);
  });

  it("M6: a run that ends while the preview builds keeps waiting", async () => {
    await ctx.db.update(pipelineStages).set({ advancedByServer: true }).where(eq(pipelineStages.id, setup.stages.get("later")!));
    await ctx.db.update(tasks).set({ waitingOn: "The pull request on GitHub", waitingSince: new Date() }).where(eq(tasks.id, setup.task.id));
    await ctx.db.insert(pullRequests).values({ id: newId(), companyId: setup.company.id, repositoryId: repository.id, workProductId: setup.workProduct.id, number: 7, url: "https://github.com/acme/site/pull/7", state: "draft", lastPushedSha: "abc", headSha: "abc", previewState: "building" });
    ctx.fakeAdapter.behave({ script: [] });
    await drive();
    expect(await lastRun(ctx, setup.company.id)).toMatchObject({ outcome: "advanced" });
  });

  it("a run that does nothing on a task with a repository and no waiting party still gets its continuation", async () => {
    ctx.fakeAdapter.behave({ script: [{ method: "GET" as const, path: `/api/v1/agents/me/pull-requests/${setup.task.id}` }] });
    await drive();
    expect(await lastRun(ctx, setup.company.id)).toMatchObject({ outcome: "no_progress" });
  });

  it("a refused call leaves the task with no waiting party", async () => {
    ctx.fakeAdapter.behave({ script: [openStep()] });
    await drive();
    expect((await taskRow()).waitingOn).toBeNull();
  });

  it("a refused call is no progress, so the run still gets a continuation", async () => {
    ctx.fakeAdapter.behave({ script: [openStep()] });
    await drive();
    const run = await lastRun(ctx, setup.company.id);
    expect(run.outcome).toBe("no_progress");
    expect(run.effects).toMatchObject({ pullRequestOpened: false });
    expect((await wakesFor(ctx, setup.company.id, setup.engineer.id)).some((wake) => wake.reason === "continuation")).toBe(true);
  });
});

describe("a stage the server moves a work product out of", () => {
  const moveToServerStage = async () => {
    await ctx.db.update(pipelineStages).set({ advancedByServer: true }).where(eq(pipelineStages.id, setup.stages.get("later")!));
    // A move into this stage needs a pull request to wait on.
    await ctx.db.insert(pullRequests).values({ id: newId(), companyId: setup.company.id, repositoryId: repository.id, workProductId: setup.workProduct.id, number: 7, url: "https://github.com/acme/site/pull/7", state: "draft" });
    const before = (await wakesFor(ctx, setup.company.id, setup.engineer.id)).length;
    const outcome = await ctx.db.transaction((tx) => ctx.services.workProducts.moveWithin(tx, { companyId: setup.company.id, workProductId: setup.workProduct.id, toStageId: setup.stages.get("later")!, by: { kind: "user", id: ctx.operator.id }, note: null }));
    await nameRepository(ctx, outcome.openedTask!.id, repository.id);
    return { task: outcome.openedTask!, before };
  };

  it("opens its task as waiting, with no wake", async () => {
    const { task, before } = await moveToServerStage();
    expect(await taskRow(task.id)).toMatchObject({ status: "todo", waitingOn: "The pull request on GitHub" });
    expect((await taskRow(task.id)).waitingSince).toBeInstanceOf(Date);
    const wakes = await wakesFor(ctx, setup.company.id, setup.engineer.id);
    expect(wakes.length).toBe(before);
    expect(wakes.filter((wake) => wake.taskId === task.id)).toHaveLength(0);
  });

  it("a stage with no such flag opens its task as today", async () => {
    const outcome = await ctx.db.transaction((tx) => ctx.services.workProducts.moveWithin(tx, { companyId: setup.company.id, workProductId: setup.workProduct.id, toStageId: setup.stages.get("later")!, by: { kind: "user", id: ctx.operator.id }, note: null }));
    const task = outcome.openedTask!;
    expect((await taskRow(task.id)).waitingOn).toBeNull();
    expect((await wakesFor(ctx, setup.company.id, setup.engineer.id)).filter((wake) => wake.taskId === task.id)).toHaveLength(1);
  });

  it("a comment or a failed check wakes the waiting task once per event", async () => {
    const { task } = await moveToServerStage();
    const wake = (detail: string) => ctx.services.pullRequests.wakeWaitingTask(setup.company.id, setup.workProduct.id, { detail });
    expect(await wake("comment:1")).toBe(true);
    const ofTask = async () => (await wakesFor(ctx, setup.company.id, setup.engineer.id)).filter((row) => row.taskId === task.id);
    expect(await ofTask()).toHaveLength(1);
    await drive();
    expect(ctx.fakeAdapter.calls.map((call) => call.env.HOS_TASK_ID)).toContain(task.id);
    expect(await wake("check:sha-1")).toBe(true);
    expect(await wake("check:sha-1")).toBe(false);
    expect(await ofTask()).toHaveLength(2);
  });

  it("a work product with no waiting task wakes nobody", async () => {
    expect(await ctx.services.pullRequests.wakeWaitingTask(setup.company.id, setup.workProduct.id, { detail: "comment:1" })).toBe(false);
  });
});

describe("the tool offer", () => {
  it("tells the tool server that an agent can change code", async () => {
    await drive();
    expect(ctx.fakeAdapter.calls[0]!.env.HOS_AGENT_CODE_ACCESS).toBe("1");
  });

  it("offers nothing to an agent with no code access", async () => {
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: {} } }).where(eq(agents.id, setup.engineer.id));
    await drive();
    expect(ctx.fakeAdapter.calls[0]!.env.HOS_AGENT_CODE_ACCESS).toBeUndefined();
  });
});

describe("the executor prepares the clone", () => {
  const SESSION = "01a1b189-3c24-4407-8aaa-e6a0e62d3e7c";
  const repoDir = () => join(agentWorkDir({ instanceDir, companyId: setup.company.id, taskId: `wp-${setup.workProduct.id}` }), "repo");
  const taskDir = (id: string) => agentWorkDir({ instanceDir, companyId: setup.company.id, taskId: id });
  const blockedCode = async () => (await taskRow()).blockedReasonCode;
  const sessionRow = async () => (await ctx.db.select().from(agentTaskSessions).where(eq(agentTaskSessions.taskId, setup.task.id)))[0];

  it("gives a task with a repository and a work product its clone as the directory", async () => {
    await giveCodeAccess(ctx, setup.engineer.id);
    await drive();
    expect(ctx.fakeAdapter.calls[0]!.defaultCwd).toBe(repoDir());
    expect(git(repoDir(), "symbolic-ref", "--short", "HEAD").trim()).toMatch(/^hos\/wp-/);
    expect(ctx.fakeGithub.minted).toHaveLength(1);
    expect(JSON.stringify(ctx.fakeAdapter.calls[0]!.env)).not.toContain(ctx.fakeGithub.minted[0]);
  });

  it("drives a whole run: the agent commits in the clone and one tool opens the draft", async () => {
    await giveCodeAccess(ctx, setup.engineer.id);
    ctx.fakeAdapter.behave({ commit: { file: "page.md" }, script: [openStep()] });
    await drive();
    expect(await lastRun(ctx, setup.company.id)).toMatchObject({ status: "completed", outcome: "advanced" });
    expect(ctx.fakeGithub.pulls).toHaveLength(1);
    expect(git(repository.remote, "for-each-ref", "--format=%(refname)", "refs/heads/hos").trim()).toMatch(/refs\/heads\/hos\/wp-/);
  });

  it("refuses a task with a repository and no work product, with no retry and no clone", async () => {
    await giveCodeAccess(ctx, setup.engineer.id);
    await nameRepository(ctx, setup.task.id, null);
    const lone = (await createTask(ctx, setup.company.id, { title: "Lone", assignee: { kind: "agent", id: setup.engineer.id } })) as { id: string };
    await nameRepository(ctx, lone.id, repository.id);
    await ctx.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, setup.task.id));
    await drive();
    expect(ctx.fakeAdapter.calls).toHaveLength(0);
    expect(await lastRun(ctx, setup.company.id)).toMatchObject({ status: "failed", failureCode: "coding_needs_work_product" });
    expect((await taskRow(lone.id)).blockedReasonCode).toBe("coding_needs_work_product");
  });

  it("gives a task with no repository its own directory, as today", async () => {
    await giveCodeAccess(ctx, setup.engineer.id);
    await nameRepository(ctx, setup.task.id, null);
    await drive();
    expect(ctx.fakeAdapter.calls[0]!.defaultCwd).toBe(taskDir(setup.task.id));
    expect(ctx.fakeGithub.minted).toHaveLength(0);
  });

  it("makes no clone for an agent with no codeAccess, even with a repository", async () => {
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: {} } }).where(eq(agents.id, setup.engineer.id));
    await drive();
    expect(ctx.fakeAdapter.calls[0]!.defaultCwd).toBe(taskDir(setup.task.id));
    expect(existsSync(repoDir())).toBe(false);
    expect(ctx.fakeGithub.minted).toHaveLength(0);
  });

  it("finalizes a failed prepare as environment_unavailable with its own sentence, and never reaches the adapter", async () => {
    await giveCodeAccess(ctx, setup.engineer.id);
    rmSync(repository.remote, { recursive: true, force: true });
    await drive();
    expect(ctx.fakeAdapter.calls).toHaveLength(0);
    const run = await lastRun(ctx, setup.company.id);
    expect(run).toMatchObject({ status: "scheduled_retry", failureCode: "environment_unavailable" });
    expect(run.failureMessage).toBe("The server could not reach the repository or prepare its clone.");
    expect(await blockedCode()).toBe("environment_unavailable");
  });

  it("names the App when GitHub refuses the token", async () => {
    await giveCodeAccess(ctx, setup.engineer.id);
    ctx.fakeGithub.failMints(403);
    await drive();
    expect(ctx.fakeAdapter.calls).toHaveLength(0);
    expect((await lastRun(ctx, setup.company.id)).failureMessage).toContain("GitHub refused the App");
  });

  it("finalizes another driver as coding_needs_local, with no retry, no lease and its sentence", async () => {
    await giveCodeAccess(ctx, setup.engineer.id);
    const env = await aSandboxEnvironment(ctx, setup.company.id);
    expect((await ctx.request("PATCH", `/api/v1/companies/${setup.company.id}/agents/${setup.engineer.id}`, { environmentId: env.id })).status).toBe(200);
    await drive();
    expect(ctx.fakeAdapter.calls).toHaveLength(0);
    expect(ctx.fakeProvider.acquired).toHaveLength(0);
    expect(await lastRun(ctx, setup.company.id)).toMatchObject({ status: "failed", failureCode: "coding_needs_local", failureMessage: "Coding work runs on the local environment for now." });
    expect(await blockedCode()).toBe("coding_needs_local");
  });

  it("stores the directory the run used as the session's directory", async () => {
    await giveCodeAccess(ctx, setup.engineer.id);
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: { codeAccess: true, sessionId: SESSION } } }).where(eq(agents.id, setup.engineer.id));
    await drive();
    expect((await sessionRow())!.cwd).toBe(repoDir());
  });

  it("offers no session with a null directory to a run in a clone", async () => {
    await giveCodeAccess(ctx, setup.engineer.id);
    await ctx.db.insert(agentTaskSessions).values({ agentId: setup.engineer.id, taskId: setup.task.id, companyId: setup.company.id, harness: "fake", sessionId: SESSION, cwd: null });
    await drive();
    expect(ctx.fakeAdapter.calls[0]!.session).toBeNull();
  });

  it("still offers a session with a null directory to a run with no clone", async () => {
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: {} } }).where(eq(agents.id, setup.engineer.id));
    await ctx.db.insert(agentTaskSessions).values({ agentId: setup.engineer.id, taskId: setup.task.id, companyId: setup.company.id, harness: "fake", sessionId: SESSION, cwd: null });
    await drive();
    expect(ctx.fakeAdapter.calls[0]!.session).toMatchObject({ id: SESSION, cwd: null });
  });

  it("keeps the stored directory when the orphan path finalizes a run", async () => {
    await ctx.db.insert(agentTaskSessions).values({ agentId: setup.engineer.id, taskId: setup.task.id, companyId: setup.company.id, harness: "fake", sessionId: SESSION, cwd: "/kept" });
    const run = await ctx.runtime.runs.create(null, { companyId: setup.company.id, agentId: setup.engineer.id, taskId: setup.task.id, wakeId: null, invocationSource: "assigned", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    await ctx.runtime.runs.setSession(run.id, SESSION, "fake-1");
    await ctx.runtime.recovery.reconcileOrphans();
    expect((await sessionRow())!.cwd).toBe("/kept");
  });
});

describe("a cancel and a prepare", () => {
  /** The prepare asks for the token. This holds it there until the run's cancel poll has seen the cancel. */
  const cancelDuringPrepare = (outcome: "fail" | "pass") => {
    const real = ctx.services.pullRequests.repositoryForRun;
    return vi.spyOn(ctx.services.pullRequests, "repositoryForRun").mockImplementation(async (companyId, repositoryId) => {
      await ctx.db.update(runs).set({ cancelRequestedAt: new Date() }).where(eq(runs.companyId, companyId));
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (outcome === "fail") throw new Error("the prepare failed");
      return real(companyId, repositoryId);
    });
  };
  const wakesAfter = async () => (await ctx.db.select().from(runs).where(eq(runs.companyId, setup.company.id))).filter((row) => row.status === "scheduled_retry");

  it.each(["fail", "pass"] as const)("a cancel during a prepare that would %s ends as cancelled, with no retry and no adapter", async (outcome) => {
    const spy = cancelDuringPrepare(outcome);
    try {
      await drive();
      expect(await lastRun(ctx, setup.company.id)).toMatchObject({ failureCode: "cancelled" });
      expect(await wakesAfter()).toHaveLength(0);
      expect(ctx.fakeAdapter.calls).toHaveLength(0);
      // The signal reached git, so the prepare stopped and left no finished clone.
      expect(existsSync(join(agentWorkDir({ instanceDir, companyId: setup.company.id, taskId: `wp-${setup.workProduct.id}` }), ".clone-ready"))).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it("a secret in the text of a git error reaches no log line of a prepare", async () => {
    const secret = "ghs_known_secret_value";
    const spy = vi.spyOn(ctx.services.pullRequests, "repositoryForRun").mockRejectedValue(new GitError(["fetch"], `fatal: https://x-access-token:${secret}@github.com/acme/site`));
    const lines: string[] = [];
    const logs = (["info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(silentLog, level).mockImplementation((...args: unknown[]) => void lines.push(JSON.stringify(args))));
    try {
      await drive();
      expect(lines.some((line) => line.includes("a clone could not be prepared"))).toBe(true);
      expect(lines.join("\n")).not.toContain(secret);
      const run = await lastRun(ctx, setup.company.id);
      expect(JSON.stringify(run)).not.toContain(secret);
    } finally {
      spy.mockRestore();
      for (const log of logs) log.mockRestore();
    }
  });
});

describe("M9 and M10: the prepare", () => {
  it("M9: a clone of another repository fails with a code that does not retry, and a true sentence", async () => {
    const marker = join(agentWorkDir({ instanceDir, companyId: setup.company.id, taskId: `wp-${setup.workProduct.id}` }), ".clone-ready");
    await aClone({ instanceDir }, setup.company.id, setup.workProduct.id, repository);
    writeFileSync(marker, "someone/else");
    await drive();
    expect(await lastRun(ctx, setup.company.id)).toMatchObject({ status: "failed", failureCode: "coding_other_repository" });
    expect((await lastRun(ctx, setup.company.id)).failureMessage).toContain("clone holds another repository");
    expect((await taskRow()).blockedReasonCode).toBe("coding_other_repository");
    expect(ctx.fakeAdapter.calls).toHaveLength(0);
  });

  it("M10: a prepare touches the clock the watchdog reads, also when the run prints nothing", async () => {
    const seen: Array<Date | null> = [];
    const real = ctx.services.pullRequests.repositoryForRun;
    const spy = vi.spyOn(ctx.services.pullRequests, "repositoryForRun").mockImplementation(async (companyId, repositoryId) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      seen.push((await ctx.db.select().from(runs).where(eq(runs.companyId, companyId)))[0]!.lastOutputAt);
      return real(companyId, repositoryId);
    });
    try {
      await drive();
    } finally {
      spy.mockRestore();
    }
    expect(seen[0]).toBeInstanceOf(Date);
  });
});

describe("a run with no repository", () => {
  it("a waiting party changes nothing: the agent is still woken to carry on, with no sentence for the person", async () => {
    await nameRepository(ctx, setup.task.id, null);
    await ctx.db.update(tasks).set({ waitingOn: "A supplier", waitingSince: new Date() }).where(eq(tasks.id, setup.task.id));
    ctx.fakeAdapter.behave({ script: [{ method: "POST", path: `/api/v1/companies/${setup.company.id}/tasks/${setup.task.id}/comments`, body: { body: "A note." } }] });
    await drive();
    expect((await lastRun(ctx, setup.company.id)).outcome).toBe("advanced");
    expect((await taskRow()).blockedReasonCode).toBeNull();
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, setup.task.id));
    expect(wakes.find((w) => w.reason === "continuation")).toMatchObject({ status: "pending", payload: { carryOn: true } });
  });
});

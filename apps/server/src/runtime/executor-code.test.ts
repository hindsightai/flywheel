import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { pipelineStages, tasks } from "@hindsight-os/db";
import { aClone, aCodeRepository, aCodeWorkProduct, commitIn, nameRepository, type CodeRepository } from "../test/code-repository";
import { createTestContext, type TestContext } from "../test/harness";
import { lastRun, wakesFor } from "../test/fixtures";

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

  it("with no waiting party still gets the sentence that nothing is next", async () => {
    await commitInClone();
    ctx.fakeAdapter.behave({ script: [openStep()] });
    await drive();
    expect(await lastRun(ctx, setup.company.id)).toMatchObject({ outcome: "advanced" });
    expect((await taskRow()).blockedReasonCode).toBe("awaiting_reply");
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
    const before = (await wakesFor(ctx, setup.company.id, setup.engineer.id)).length;
    const outcome = await ctx.db.transaction((tx) => ctx.services.workProducts.moveWithin(tx, { companyId: setup.company.id, workProductId: setup.workProduct.id, toStageId: setup.stages.get("later")!, by: { kind: "user", id: ctx.operator.id }, note: null }));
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

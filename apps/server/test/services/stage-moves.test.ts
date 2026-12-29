import { and, desc, eq } from "drizzle-orm";
import { workProductLookbacks, agentWakeupRequests, agents as agentsTable, businessFunctions, deliverableTypes, facts, functionMilestones, goals, hypotheses, measures, newId, pipelineStages, resultCheckMeasures, runs, skills as skillsTable, tasks as tasksTable, workProducts } from "@hindsightai/db";
import { MeasureDefine, TaskPatch } from "@hindsightai/shared";
import { FIRST_TASK, hireAgent } from "../support/fixtures";
import { expectFactLines } from "../support/fact-lines";
import type { TestContext } from "../support/harness";
import { skillOfTask } from "../../src/repos/function-of-task";
import { isSettled, measureValues, valueOn } from "../../src/services/measure-value";
import { setUpArticleStages } from "../support/article-stages";

/**
 * A work product is in one stage. Entering a stage starts the owner's task. The last
 * done task moves it along the one forward transition. A send-back needs no transition. The terminal stage puts it
 * out.
 */
const t = setUpArticleStages();
let ctx: TestContext, companyId: string, writer: { id: string }, editor: { id: string }, functionId: string, articleTypeId: string, ticketTypeId: string;
beforeEach(() => ({ ctx, companyId, writer, editor, functionId, articleTypeId, ticketTypeId } = t));
const { by, stagesFor, articleStages, anArticle, moveTo, moveOn, tasksOf, activityOf, doneWithNoNextTask, done, aWrittenTask, wakesOf, taskActivityOf, commentsOf } = t;

describe("entering a stage starts its task", () => {
  it("hands a filed assignment to the next stage owner without also waking the filer", async () => {
    const stages = await articleStages();
    const lead = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const { workProduct, openedTask } = await anArticle();
    await ctx.db.update(tasksTable).set({ createdByKind: "agent", createdById: lead.id }).where(eq(tasksTable.id, openedTask!.id));
    const next = await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${openedTask!.id}`, { status: "done" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await wakesOf(next.id)).map(w => w.agentId)).toEqual([editor.id]);
    const extra = await ctx.db.select().from(agentWakeupRequests).where(and(
      eq(agentWakeupRequests.agentId, lead.id), eq(agentWakeupRequests.reason, "children_completed")));
    expect(extra).toHaveLength(0);
  });

  it("puts a new work product in the first stage and opens the stage owner's task", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    expect(workProduct.stageId).toBe(stages.get("draft"));
    expect(workProduct.enteredStageAt).not.toBeNull();
    expect(openedTask).toMatchObject({ title: FIRST_TASK.title, description: FIRST_TASK.description, assignee: { kind: "agent", id: writer.id }, status: "todo", businessFunctionId: functionId });
    const [task] = await tasksOf(workProduct.id);
    expect(task).toMatchObject({ id: openedTask!.id, workProductStageId: stages.get("draft"), createdByKind: "user", createdById: ctx.operator.id });
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.taskId, task!.id), eq(agentWakeupRequests.agentId, writer.id)));
    expect(wakes).toHaveLength(1);
    expect((await activityOf(workProduct.id)).map((row) => row.kind)).toEqual(["created"]);
  });

  it("a scheduled create gives a first task with the status scheduled, the given assignee and no wake", async () => {
    const stages = await articleStages();
    const startsAt = new Date(Date.now() + 86_400_000);
    const { workProduct, openedTask } = await ctx.db.transaction((tx) =>
      ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: articleTypeId, title: "Agent memory", fields: { term: "agent memory" }, source: "agent", by: { kind: "agent", id: editor.id }, task: FIRST_TASK, scheduled: { assignee: { kind: "agent", id: editor.id }, startsAt, goalId: null } }),
    );
    expect(workProduct.stageId).toBe(stages.get("draft"));
    const [row] = await tasksOf(workProduct.id);
    expect(row).toMatchObject({ id: openedTask!.id, status: "scheduled", assigneeId: editor.id, startsAt, title: FIRST_TASK.title, description: FIRST_TASK.description, workProductStageId: stages.get("draft") });
    expect(await wakesOf(openedTask!.id)).toHaveLength(0);
  });

  it("refuses a new work product with no task when the first stage has an owner", async () => {
    await articleStages();
    await expect(ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: articleTypeId, title: "Agent memory", fields: { term: "agent memory" }, source: "person", by: by(), task: null, scheduled: null }))).rejects.toMatchObject({ status: 400, message: "The server created no work product. The call gave no title and description of the task of Draft." });
    expect(await ctx.db.select().from(workProducts).where(eq(workProducts.companyId, companyId))).toHaveLength(0);
  });

  it("refuses a task with a new work product when the type has no first stage with an owner", async () => {
    await expect(ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: ticketTypeId, title: "Login fails", source: "person", by: by(), task: FIRST_TASK, scheduled: null }))).rejects.toMatchObject({ status: 400, message: "Ticket has no first stage with an owner, so it takes no task." });
    expect(await ctx.db.select().from(workProducts).where(eq(workProducts.companyId, companyId))).toHaveLength(0);
  });

  it("the task that a stage opens has the skill of the stage, with no copy in its own row", async () => {
    const stages = await articleStages();
    const skillId = newId();
    await ctx.db.insert(skillsTable).values({ id: skillId, companyId, slug: "drafting", name: "Drafting" });
    await ctx.db.update(pipelineStages).set({ skillId }).where(eq(pipelineStages.id, stages.get("draft")!));
    const { workProduct } = await anArticle();
    const [task] = await tasksOf(workProduct.id);
    expect(task?.skillId).toBeNull();
    expect(await skillOfTask(ctx.db, companyId, task!.id)).toEqual({ id: skillId, ofStage: true });
    // The next stage has no skill, so its task has none.
    await moveOn(workProduct.id, "review");
    const review = (await tasksOf(workProduct.id)).find((row) => row.workProductStageId === stages.get("review"));
    expect(await skillOfTask(ctx.db, companyId, review!.id)).toBeNull();
  });

  it("opens no task in a stage with no owner", async () => {
    await stagesFor(
      articleTypeId,
      "ownerless",
      [{ key: "draft", name: "Draft" }, { key: "published", name: "Published", isTerminal: true }],
      [["draft", "published"]],
    );
    const { workProduct, openedTask } = await anArticle("Agent memory", null);
    expect(openedTask).toBeNull();
    expect(await tasksOf(workProduct.id)).toHaveLength(0);
  });

  it("a person's move back makes the note a new task, also when the stage has an open task", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask: first } = await anArticle();
    await moveOn(workProduct.id, "review");
    const back = await moveTo(workProduct.id, "draft", "Name the source.");
    expect(back.openedTask).toMatchObject({ title: "Change: Agent memory", description: "Name the source.", assignee: { kind: "agent", id: writer.id } });
    expect(back.openedTask!.id).not.toBe(first!.id);
    expect((await tasksOf(workProduct.id)).filter((task) => task.workProductStageId === stages.get("draft"))).toHaveLength(2);
  });

  it("refuses a person's move back with no note, and the work stays", async () => {
    const stages = await articleStages();
    const { workProduct } = await anArticle();
    await moveOn(workProduct.id, "review");
    await expect(moveTo(workProduct.id, "draft")).rejects.toMatchObject({ status: 400, message: "Say what must change." });
    expect((await ctx.services.workProducts.get(companyId, workProduct.id)).stage?.id).toBe(stages.get("review"));
  });

  it("the task of a person's change request has the skill of the stage that the work goes back to", async () => {
    const stages = await articleStages();
    const skillId = newId();
    await ctx.db.insert(skillsTable).values({ id: skillId, companyId, slug: "drafting", name: "Drafting" });
    await ctx.db.update(pipelineStages).set({ skillId }).where(eq(pipelineStages.id, stages.get("draft")!));
    const { workProduct } = await anArticle();
    const review = (await moveOn(workProduct.id, "review")).openedTask!;
    const back = await ctx.db.transaction((tx) => ctx.services.stageMoves.sendBackWithin(tx, { companyId, workProductId: workProduct.id, reworkerAgentId: writer.id, by: by(), note: "Cut the second section.", taskId: review.id }));
    expect(back!.openedTask).toMatchObject({ title: "Change: Agent memory", description: "Cut the second section." });
    expect(await skillOfTask(ctx.db, companyId, back!.openedTask!.id)).toEqual({ id: skillId, ofStage: true });
  });

  /** The Writer wrote the task of Review before its done. Entry to Review starts that task. */
  it("on entry, starts the written task: todo, the stage's skill, the owner woken, and no second task", async () => {
    const stages = await articleStages();
    const skillId = newId();
    await ctx.db.insert(skillsTable).values({ id: skillId, companyId, slug: "reviewing", name: "Reviewing" });
    await ctx.db.update(pipelineStages).set({ skillId }).where(eq(pipelineStages.id, stages.get("review")!));
    const { workProduct, openedTask } = await anArticle();
    const written = await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    expect(await wakesOf(written.id)).toHaveLength(0);
    const moved = await done(openedTask!.id);
    expect(moved!.workProduct.stageId).toBe(stages.get("review"));
    expect(moved!.openedTask?.id).toBe(written.id);
    const [row] = await ctx.db.select().from(tasksTable).where(eq(tasksTable.id, written.id));
    expect(row).toMatchObject({ status: "todo", waitsForStage: false, skillId: null, description: "1. Read the draft.", assigneeId: editor.id });
    expect(await skillOfTask(ctx.db, companyId, written.id)).toEqual({ id: skillId, ofStage: true });
    expect((await tasksOf(workProduct.id)).filter((task) => task.workProductStageId === stages.get("review")).map((task) => task.id)).toEqual([written.id]);
    expect((await wakesOf(written.id)).map((wake) => [wake.agentId, wake.reason])).toEqual([[editor.id, "assigned"]]);
    // Observe admission while the run is active. A completed run can already have enqueued a continuation.
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    expect((await wakesOf(written.id)).map((wake) => wake.refusedCode)).toEqual([null]);
    expect(await ctx.db.select().from(runs).where(eq(runs.taskId, written.id))).toHaveLength(1);
  });

  it("on entry, adds no comment to the written task: the note of the move stays in the history", async () => {
    const stages = await articleStages();
    const { workProduct } = await anArticle();
    const written = await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    await moveTo(workProduct.id, "review", "Check the numbers in section 2.");
    expect(await commentsOf(written.id)).toHaveLength(0);
    expect((await activityOf(workProduct.id)).filter((row) => row.kind === "moved").map((row) => row.note)).toEqual(["Check the numbers in section 2."]);
  });

  it("refuses the entry to a stage with an owner and no task, and the work product stays", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await expect(doneWithNoNextTask(openedTask!.id)).rejects.toMatchObject({ status: 409, message: `Review has an owner, Editor, and no task, so the work does not move to it. workProductId ${workProduct.id}, stageKey "review".`, details: { code: "next_task_not_written", workProductId: workProduct.id, stageKey: "review", stageName: "Review" } });
    expect((await ctx.services.workProducts.get(companyId, workProduct.id)).stage?.id).toBe(stages.get("draft"));
    expect(await tasksOf(workProduct.id)).toHaveLength(1);
  });

  it("a review inside the stage does not start a written task", async () => {
    const stages = await stagesFor(
      articleTypeId,
      "review-in-stage",
      [
        { key: "draft", name: "Draft", ownerAgentId: writer.id },
        { key: "review", name: "Review", ownerAgentId: editor.id },
        { key: "published", name: "Published", ownerAgentId: writer.id, isTerminal: true },
      ],
      [
        ["draft", "review"],
        ["review", "published"],
      ],
    );
    const { workProduct } = await anArticle();
    const reviewTask = (await moveOn(workProduct.id, "review")).openedTask!;
    await ctx.db.update(tasksTable).set({ status: "done", completedAt: new Date() }).where(eq(tasksTable.id, reviewTask.id));
    // The Writer reviews the work in Review, from its own task there. The Editor wrote the task of Published.
    const own = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Read the build", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: writer.id }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, by(), { workProduct: { id: workProduct.id, stageId: stages.get("review")! } }),
    );
    const written = await aWrittenTask(workProduct.id, stages.get("published")!, writer.id);
    const back = await ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: workProduct.id, toStageKey: "review", by: { kind: "agent", id: writer.id }, note: "Fix the title.", taskId: own.id, task: { title: "Fix the title", description: "The title has the wrong year." } }));
    expect(back.openedTask).toMatchObject({ title: "Fix the title", assignee: { kind: "agent", id: editor.id } });
    expect(back.openedTask!.id).not.toBe(written.id);
    const [row] = await ctx.db.select().from(tasksTable).where(eq(tasksTable.id, written.id));
    expect(row).toMatchObject({ status: "backlog", waitsForStage: true });
    expect(await wakesOf(written.id)).toHaveLength(0);
  });

  it("on entry, gives the written task to the stage's new owner when the assignee is no longer active", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const written = await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    // The Editor retires, and a new agent owns Review.
    const reviewer = await hireAgent(ctx, companyId, { name: "Reviewer", title: "R", harness: { kind: "fake", config: {} } });
    await ctx.db.update(pipelineStages).set({ ownerAgentId: reviewer.id }).where(eq(pipelineStages.id, stages.get("review")!));
    await ctx.db.update(agentsTable).set({ status: "retired" }).where(eq(agentsTable.id, editor.id));
    await done(openedTask!.id);
    const [row] = await ctx.db.select().from(tasksTable).where(eq(tasksTable.id, written.id));
    expect(row).toMatchObject({ status: "todo", assigneeId: reviewer.id });
    expect((await wakesOf(written.id)).map((wake) => [wake.agentId, wake.reason])).toEqual([[reviewer.id, "assigned"]]);
  });

  it("on entry, keeps the assignee the writer named while that agent is active", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    // The Writer names itself for Review. The Editor owns Review.
    const written = await aWrittenTask(workProduct.id, stages.get("review")!, writer.id);
    await done(openedTask!.id);
    const [row] = await ctx.db.select().from(tasksTable).where(eq(tasksTable.id, written.id));
    expect(row).toMatchObject({ status: "todo", assigneeId: writer.id });
    expect((await wakesOf(written.id)).map((wake) => [wake.agentId, wake.reason])).toEqual([[writer.id, "assigned"]]);
  });
});

describe("a done task can move the work product", () => {
  it.each(["completion", "supervisor"])("resumes a prepared handoff after a previous-stage prerequisite closes via %s", async (path) => {
    const stages = await stagesFor(ticketTypeId, "custom-investigations", [
      { key: "intake", name: "Intake", ownerAgentId: writer.id },
      { key: "investigate", name: "Investigate", ownerAgentId: writer.id },
      { key: "verify", name: "Verify", ownerAgentId: editor.id },
      { key: "closed", name: "Closed", isTerminal: true },
    ], [["intake", "investigate"], ["investigate", "verify"], ["verify", "closed"]]);
    const { workProduct, openedTask } = await ctx.db.transaction(tx => ctx.services.workProducts.createWithin(tx, {
      companyId, functionId, typeId: ticketTypeId, title: "Investigate a report", fields: {}, source: "person", by: by(), task: FIRST_TASK, scheduled: null,
    }));
    const investigation = await aWrittenTask(workProduct.id, stages.get("investigate")!, writer.id);
    await moveTo(workProduct.id, "investigate");
    const verification = await aWrittenTask(workProduct.id, stages.get("verify")!, editor.id);
    expect(await doneWithNoNextTask(investigation.id)).toBeNull();
    await ctx.runtime.supervisor.sweep();
    expect(await wakesOf(verification.id)).toHaveLength(0);

    if (path === "completion") {
      await ctx.services.tasks.patch(companyId, openedTask!.id, TaskPatch.parse({ status: "done" }), by());
    } else {
      // Reproduce the persisted rows an older server leaves behind.
      await ctx.db.update(tasksTable).set({ status: "done", completedAt: new Date() }).where(eq(tasksTable.id, openedTask!.id));
      await ctx.runtime.supervisor.sweep();
    }
    expect((await tasksOf(workProduct.id)).find(task => task.id === verification.id)?.status).toBe("todo");
    await ctx.runtime.supervisor.sweep();
    expect(await wakesOf(verification.id)).toHaveLength(1);
  });

  it("moves on along the single forward transition when the last open task is done", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const moved = await done(openedTask!.id);
    expect(moved!.workProduct.stageId).toBe(stages.get("review"));
    expect(moved!.openedTask).toMatchObject({ title: "Do review", assignee: { kind: "agent", id: editor.id } });
    const moves = (await activityOf(workProduct.id)).filter((row) => row.kind === "moved");
    expect(moves).toEqual([expect.objectContaining({ fromStageId: stages.get("draft"), toStageId: stages.get("review"), taskId: openedTask!.id })]);
  });

  it("does not move while another task of the work product is open", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Find a source", description: "", status: "todo", priority: 0, assignee: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, by(), { workProduct: { id: workProduct.id, stageId: null } }),
    );
    expect(await done(openedTask!.id)).toBeNull();
    const [row] = await ctx.db.select({ stageId: workProducts.stageId }).from(workProducts).where(eq(workProducts.id, workProduct.id));
    expect(row!.stageId).toBe(stages.get("draft"));
  });

  /** An agent wrote the task of Review. It waits for Review, so it does not hold the move to Review. */
  it("moves on when the only other open task is a written task of the next stage", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const written = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Review the draft", description: "1. Read it.", status: "backlog", priority: 0, assignee: { kind: "agent", id: editor.id }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, by(), { workProduct: { id: workProduct.id, stageId: stages.get("review")! }, silentAssign: true, waitsForStage: true }),
    );
    const moved = await done(openedTask!.id);
    expect(moved!.workProduct.stageId).toBe(stages.get("review"));
    // The written task is the task of Review, so the move opens no second task.
    expect((await tasksOf(workProduct.id)).filter((task) => task.workProductStageId === stages.get("review")).map((task) => task.id)).toEqual([written.id]);
  });

  it("does not move when the stage has two forward transitions", async () => {
    const stages = await stagesFor(
      articleTypeId,
      "two-ways",
      [
        { key: "triage", name: "Triage", ownerAgentId: writer.id },
        { key: "fix", name: "Fix", ownerAgentId: editor.id },
        { key: "answer", name: "Answer", ownerAgentId: editor.id },
        { key: "done", name: "Done", isTerminal: true },
      ],
      [
        ["triage", "fix"],
        ["triage", "answer"],
        ["fix", "done"],
        ["answer", "done"],
      ],
    );
    const { workProduct, openedTask } = await anArticle();
    expect(await done(openedTask!.id)).toBeNull();
    expect((await activityOf(workProduct.id)).map((row) => row.kind)).toEqual(["created"]);
    const moved = await ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: workProduct.id, toStageKey: "answer", by: { kind: "agent", id: writer.id }, note: null, taskId: openedTask!.id, task: { title: "Answer the question", description: "The question needs no fix." } }));
    expect(moved.workProduct.stageId).toBe(stages.get("answer"));
  });
});

describe("a person asks for a move, and the next stage has no task", () => {
  const stageOf = async (workProductId: string) => (await ctx.db.select().from(workProducts).where(eq(workProducts.id, workProductId)))[0]!.stageId;

  it("a move forward by a person does not move the work: the owner's task gets 1 comment and 1 wake", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, openedTask!.id));
    await expect(ctx.services.workProducts.move(companyId, workProduct.id, { stageKey: "review" }, by())).rejects.toMatchObject({
      status: 409,
      code: "next_task_asked",
      message: `Review has no task yet. Writer was asked to write it on ${openedTask!.identifier}. The work moves when Writer marks that task done.`,
    });
    expect(await stageOf(workProduct.id)).toBe(stages.get("draft"));
    expect((await commentsOf(openedTask!.id)).map((comment) => [comment.authorKind, comment.body])).toEqual([[null, `${ctx.operator.displayName} asked to move this work to Review. Review has no task yet.`]]);
    const wakes = (await wakesOf(openedTask!.id)).filter((wake) => wake.reason === "commented");
    expect(wakes.map((wake) => [wake.agentId, wake.requestedByKind, wake.requestedById])).toEqual([[writer.id, "user", ctx.operator.id]]);
    expect((await tasksOf(workProduct.id)).filter((row) => row.workProductStageId === stages.get("review"))).toHaveLength(0);
  });

  it("a done by a person on the last open task of the stage does the same, and the task stays open", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await expect(ctx.services.tasks.patch(companyId, openedTask!.id, TaskPatch.parse({ status: "done" }), by())).rejects.toMatchObject({
      status: 409,
      code: "next_task_asked",
      message: `Review has no task yet. Writer was asked to write it on ${openedTask!.identifier}. The work moves when Writer marks that task done.`,
    });
    expect((await tasksOf(workProduct.id)).find((row) => row.id === openedTask!.id)!.status).toBe("todo");
    expect(await commentsOf(openedTask!.id)).toHaveLength(1);
    expect(await stageOf(workProduct.id)).toBe(stages.get("draft"));
  });

  it("a done by a person lands the rest of the patch", async () => {
    await articleStages();
    const { openedTask } = await anArticle();
    await expect(ctx.services.tasks.patch(companyId, openedTask!.id, TaskPatch.parse({ status: "done", priority: 2 }), by())).rejects.toMatchObject({ code: "next_task_asked" });
    const [row] = await ctx.db.select().from(tasksTable).where(eq(tasksTable.id, openedTask!.id));
    expect(row).toMatchObject({ status: "todo", priority: 2 });
  });

  it("a move forward by a person passes when the task is written", async () => {
    const stages = await articleStages();
    const { workProduct } = await anArticle();
    const written = await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    const moved = await moveTo(workProduct.id, "review");
    expect(moved.openedTask?.id).toBe(written.id);
  });

  it("a done by a person passes when the task is written", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    await ctx.services.tasks.patch(companyId, openedTask!.id, TaskPatch.parse({ status: "done" }), by());
    expect(await stageOf(workProduct.id)).toBe(stages.get("review"));
  });

  it("refuses a move forward by a person when the current stage has no open task", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await ctx.db.transaction((tx) => ctx.services.tasks.cancelWithin(tx, companyId, openedTask!.id, by()));
    await expect(ctx.services.workProducts.move(companyId, workProduct.id, { stageKey: "review" }, by())).rejects.toMatchObject({ status: 409, code: "next_task_not_written", message: "Draft has no open task, and Review has no task. Reopen the last task of Draft, or stop the work product." });
    expect(await stageOf(workProduct.id)).toBe(stages.get("draft"));
  });

  it("a done by a person on a task that no agent holds says that no agent holds a task of the stage", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await ctx.db.update(tasksTable).set({ assigneeKind: "user", assigneeId: ctx.operator.id }).where(eq(tasksTable.id, openedTask!.id));
    await expect(ctx.services.tasks.patch(companyId, openedTask!.id, TaskPatch.parse({ status: "done" }), by())).rejects.toMatchObject({
      status: 409,
      code: "next_task_not_written",
      message: "No agent holds an open task of Draft, and Review has no task. Give a task of Draft to an agent, or stop the work product.",
    });
    expect((await tasksOf(workProduct.id)).find((row) => row.id === openedTask!.id)!.status).toBe("todo");
    expect(await stageOf(workProduct.id)).toBe(stages.get("draft"));
  });

  it("a move forward by a person from a stage with 2 next stages says that the work moves when the agent moves it", async () => {
    const stages = await stagesFor(
      articleTypeId,
      "two-ways-person",
      [
        { key: "triage", name: "Triage", ownerAgentId: writer.id },
        { key: "fix", name: "Fix", ownerAgentId: editor.id },
        { key: "answer", name: "Answer", ownerAgentId: editor.id },
        { key: "done", name: "Done", isTerminal: true },
      ],
      [
        ["triage", "fix"],
        ["triage", "answer"],
        ["fix", "done"],
        ["answer", "done"],
      ],
    );
    const { workProduct, openedTask } = await anArticle();
    await expect(ctx.services.workProducts.move(companyId, workProduct.id, { stageKey: "answer" }, by())).rejects.toMatchObject({
      status: 409,
      code: "next_task_asked",
      message: `Answer has no task yet. Writer was asked to write it on ${openedTask!.identifier}. Triage has 2 next stages, so the work moves when Writer moves it to Answer.`,
    });
    expect(await stageOf(workProduct.id)).toBe(stages.get("triage"));
  });

  it("refuses a done by a person with the sentence for a next stage with no owner", async () => {
    await stagesFor(articleTypeId, "no-owner-person", [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "check", name: "Fact check" }, { key: "published", name: "Published", isTerminal: true }], [["draft", "check"], ["check", "published"]]);
    const { openedTask } = await anArticle();
    await expect(ctx.services.tasks.patch(companyId, openedTask!.id, TaskPatch.parse({ status: "done" }), by())).rejects.toMatchObject({ code: "next_task_not_written", message: "Fact check has no owner, so it takes no task." });
    expect(await commentsOf(openedTask!.id)).toHaveLength(0);
  });
});

describe("a send-back moves it back", () => {
  it("moves to an earlier stage with no transition and opens the owner's task with the note", async () => {
    // No edge from Review back to Draft here.
    const stages = await stagesFor(
      articleTypeId,
      "no-way-back",
      [
        { key: "draft", name: "Draft", description: "Every number names its source.", ownerAgentId: writer.id },
        { key: "review", name: "Review", ownerAgentId: editor.id },
        { key: "published", name: "Published", isTerminal: true },
      ],
      [
        ["draft", "review"],
        ["review", "published"],
      ],
    );
    const second = await anArticle("Vector stores");
    // The prompt prints the description of the stage from the stage. The task does not hold a copy.
    expect(second.openedTask!.description).toBe(FIRST_TASK.description);
    const reviewTask = (await done(second.openedTask!.id))!.openedTask!;
    expect(reviewTask.title).toBe("Do review");

    const back = await moveTo(second.workProduct.id, "draft", "Name the source of the numbers.");
    expect(back.workProduct.stageId).toBe(stages.get("draft"));
    expect(back.openedTask).toMatchObject({ title: "Change: Vector stores", description: "Name the source of the numbers.", assignee: { kind: "agent", id: writer.id } });
    const sentBack = (await activityOf(second.workProduct.id)).filter((row) => row.kind === "sent_back");
    expect(sentBack).toEqual([expect.objectContaining({ fromStageId: stages.get("review"), toStageId: stages.get("draft"), note: "Name the source of the numbers." })]);
  });

  it("ends the open task of the stage it leaves", async () => {
    await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const reviewTask = (await done(openedTask!.id))!.openedTask!;

    await moveTo(workProduct.id, "draft", "Use the new card format.");
    const review = (await tasksOf(workProduct.id)).find((task) => task.id === reviewTask.id);
    expect(review!.status).toBe("cancelled");
  });

  /** From Draft, the next stage is Review. The task written for Published can no longer start. */
  it("a move back from Review to Draft cancels the task written for Published", async () => {
    const stages = await articleStages();
    const { workProduct } = await anArticle();
    await moveOn(workProduct.id, "review");
    const written = await aWrittenTask(workProduct.id, stages.get("published")!, editor.id);
    await moveTo(workProduct.id, "draft", "Name the source.");
    const [row] = await ctx.db.select().from(tasksTable).where(eq(tasksTable.id, written.id));
    expect(row).toMatchObject({ status: "cancelled", resolution: "The work went to Draft. This task is no longer needed." });
    expect(await taskActivityOf(written.id)).toContainEqual(expect.objectContaining({ kind: "status_changed", data: { before: "backlog", after: "cancelled" } }));
  });

  it("a move keeps the task written for the next stage of the new stage", async () => {
    const stages = await articleStages();
    const { workProduct } = await anArticle();
    const written = await aWrittenTask(workProduct.id, stages.get("published")!, editor.id);
    // Published is the next stage of Review, so the move to Review keeps the task.
    await moveOn(workProduct.id, "review");
    const [row] = await ctx.db.select().from(tasksTable).where(eq(tasksTable.id, written.id));
    expect(row).toMatchObject({ status: "backlog", waitsForStage: true });
  });

  it("a move out cancels every written task", async () => {
    const stages = await articleStages();
    const { workProduct } = await anArticle();
    await moveOn(workProduct.id, "review");
    const forDraft = await aWrittenTask(workProduct.id, stages.get("draft")!, writer.id);
    const forPublished = await aWrittenTask(workProduct.id, stages.get("published")!, editor.id);
    const out = await moveTo(workProduct.id, "published");
    expect(out.workProduct.sentOutAt).not.toBeNull();
    const rows = await ctx.db.select().from(tasksTable).where(eq(tasksTable.workProductId, workProduct.id));
    for (const id of [forDraft.id, forPublished.id]) expect(rows.find((row) => row.id === id)).toMatchObject({ status: "cancelled", resolution: "The work went to Published. This task is no longer needed." });
  });

  it("refuses a forward move with no transition", async () => {
    await articleStages();
    const { workProduct } = await anArticle();
    await expect(moveTo(workProduct.id, "published")).rejects.toThrow("Draft cannot go straight to Published");
  });
});

describe("the last stage means it is out", () => {
  it("records delivery independently of the first confirmed publication", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const review = (await done(openedTask!.id))!.openedTask!;
    const out = await done(review.id);
    expect(out!.workProduct).toMatchObject({ stageId: stages.get("published"), closedAt: null });
    expect(out!.workProduct.sentOutAt).not.toBeNull();
    expect(out!.openedTask).toBeNull();
    expect((await activityOf(workProduct.id)).map((row) => row.kind)).toEqual(["created", "moved", "moved", "sent_out"]);
    const milestones = await ctx.db.select().from(functionMilestones).where(and(eq(functionMilestones.businessFunctionId, functionId), eq(functionMilestones.key, "first_published")));
    expect(milestones).toHaveLength(0);
    await expect(moveTo(workProduct.id, "draft")).rejects.toThrow("finished");
  });

  it("sets closed_at for a TRACKS type, with no milestone", async () => {
    const stages = await stagesFor(
      ticketTypeId,
      "ticket-stages",
      [
        { key: "open", name: "Open", ownerAgentId: editor.id },
        { key: "closed", name: "Closed", isTerminal: true },
      ],
      [["open", "closed"]],
    );
    const created = await ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: ticketTypeId, title: "Login fails", source: "external", externalRef: "T-1", by: null, task: FIRST_TASK, scheduled: null }));
    expect(created.workProduct).toMatchObject({ source: "external", externalRef: "T-1" });
    const out = await done(created.openedTask!.id);
    expect(out!.workProduct).toMatchObject({ stageId: stages.get("closed"), sentOutAt: null });
    expect(out!.workProduct.closedAt).not.toBeNull();
    expect((await activityOf(created.workProduct.id)).map((row) => row.kind)).toEqual(["created", "moved", "closed"]);
    expect(await ctx.db.select().from(functionMilestones).where(eq(functionMilestones.businessFunctionId, functionId))).toHaveLength(0);
  });
});

describe("a stop closes a work product before its last stage", () => {
  const stop = (workProductId: string, reason: string) => ctx.db.transaction((tx) => ctx.services.stageMoves.stopWithin(tx, { companyId, workProductId, reason, by: by(), taskId: null }));

  it("closes it with the reason, cancels its open tasks, and it does not go out", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const review = (await done(openedTask!.id))!.openedTask!;

    const stopped = await stop(workProduct.id, "  Our page already ranks 1 for the term.  ");
    expect(stopped.workProduct).toMatchObject({ stageId: stages.get("review"), sentOutAt: null, stopReason: "Our page already ranks 1 for the term." });
    expect(stopped.workProduct.closedAt).not.toBeNull();
    expect((await tasksOf(workProduct.id)).find((task) => task.id === review.id)!.status).toBe("cancelled");
    const last = (await activityOf(workProduct.id)).at(-1)!;
    expect(last).toMatchObject({ kind: "closed", fromStageId: stages.get("review"), note: "Our page already ranks 1 for the term.", actorKind: "user" });
    expect(await ctx.db.select().from(functionMilestones).where(eq(functionMilestones.businessFunctionId, functionId))).toHaveLength(0);
  });

  it("shows as stopped in the detail, and it does not move after the stop", async () => {
    await articleStages();
    const { workProduct } = await anArticle();
    await stop(workProduct.id, "The term has no demand.");
    const detail = await ctx.services.workProducts.get(companyId, workProduct.id);
    expect(detail).toMatchObject({ stopReason: "The term has no demand.", sentOutAt: null });
    expect(detail.activity[0]).toMatchObject({ kind: "closed", note: "The term has no demand.", fromStage: { name: "Draft" } });
    await expect(moveTo(workProduct.id, "review")).rejects.toThrow("finished");
  });

  it("refuses a stop with no reason, and a second stop", async () => {
    await articleStages();
    const { workProduct } = await anArticle();
    await expect(stop(workProduct.id, "   ")).rejects.toThrow("Say why the work stops");
    await stop(workProduct.id, "No demand.");
    await expect(stop(workProduct.id, "Again.")).rejects.toThrow("finished");
  });

  it("refuses to stop a work product that went out", async () => {
    await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const review = (await done(openedTask!.id))!.openedTask!;
    await done(review.id);
    await expect(stop(workProduct.id, "Too late.")).rejects.toThrow("finished");
  });
});

/**
 * A count measure had no reading after a work product went out. Nothing called the recount.
 *
 * Every move now recounts the count measures of the function, on the move's own transaction. A measure that
 * is read on a page gets no reading from a move.
 */
describe("a move recounts the count measures of its function", () => {
  const declare = (key: string, name: string, unit: "count" | "percent", source: "count" | "browser", capability?: "deliverables_sent" | "approved_without_change") =>
    ctx.services.facts.define(
      companyId,
      functionId,
      MeasureDefine.parse({ key, name, unit, source, ...(capability && { sourceBinding: { capability } }), from: source === "count" ? "our own work items" : "Search Console", origin: source === "count" ? null : "https://search.google.com", readAtClock: null }),
    );
  const newest = async (measureId: string) => (await ctx.db.select().from(facts).where(eq(facts.measureId, measureId)).orderBy(desc(facts.readAt), desc(facts.id)))[0] ?? null;

  it("writes a new count reading when a work product goes out, with the right value", async () => {
    await articleStages();
    const published = await declare("articles-published", "Articles published", "count", "count", "deliverables_sent");
    const clean = await declare("posts-approved-with-no-change", "Posts approved with no change", "percent", "count", "approved_without_change");
    const clicks = await declare("clicks-from-search", "Clicks from search", "count", "browser");

    // The first article goes out with no change asked.
    const first = await anArticle("Agent memory");
    await done((await done(first.openedTask!.id))!.openedTask!.id);
    expect(await newest(published.id)).toMatchObject({ source: "count", recordedByKind: null, taskId: null, workProductId: null });
    expect(Number((await newest(published.id))!.value)).toBe(1);
    expect(Number((await newest(clean.id))!.value)).toBe(100);

    // The second article goes back to Draft once, then goes out.
    const second = await anArticle("Agent planning");
    await done(second.openedTask!.id);
    await moveTo(second.workProduct.id, "draft", "Name the price.");
    const redraft = (await tasksOf(second.workProduct.id)).find((task) => task.status !== "done" && task.status !== "cancelled")!;
    await done((await done(redraft.id))!.openedTask!.id);
    expect(Number((await newest(published.id))!.value)).toBe(2);
    expect(Number((await newest(clean.id))!.value)).toBe(50);

    // A number read on a page is not counted by a move.
    expect(await ctx.db.select().from(facts).where(eq(facts.measureId, clicks.id))).toEqual([]);
  });

  it("moves the work product when the function has no count measure", async () => {
    const stages = await articleStages();
    const { openedTask } = await anArticle();
    const out = await done((await done(openedTask!.id))!.openedTask!.id);
    expect(out!.workProduct.stageId).toBe(stages.get("published"));
    expect(await ctx.db.select().from(facts).where(eq(facts.businessFunctionId, functionId))).toEqual([]);
  });
});

describe("the result check", () => {
  const HOUR_MS = 3_600_000;
  const resultChecksOf = (workProductId: string) => ctx.db.select().from(tasksTable).where(eq(tasksTable.resultOfWorkProductId, workProductId));

  /** A goal of the function on the measure `readers`, and a task for that goal that made the work product. */
  async function goalAndTask(): Promise<{ goalId: string; taskId: string }> {
    const team = (await ctx.db.select({ teamId: businessFunctions.teamId }).from(businessFunctions).where(eq(businessFunctions.id, functionId)))[0]!;
    const hypothesisId = newId();
    await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId, teamId: team.teamId!, businessFunctionId: functionId, slug: "long-pages", title: "Long pages", statement: "Long pages keep readers.", measureKey: "readers", expected: {}, scope: "piece", status: "testing" });
    const goalId = newId();
    await ctx.db.insert(goals).values({ id: goalId, companyId, businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 0, target: 100, startOn: "2026-11-01", endOn: "2027-01-31", approach: "Long pages.", status: "active" });
    const task = await ctx.services.tasks.create(companyId, { title: "Write the page", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: writer.id }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, by());
    await ctx.db.update(tasksTable).set({ goalId }).where(eq(tasksTable.id, task.id));
    return { goalId, taskId: task.id };
  }

  /** The article goes through Draft and Review to Published. */
  async function sendOut(workProductId: string, firstTaskId: string) {
    const review = (await done(firstTaskId))!.openedTask!;
    const published = (await done(review.id))!.workProduct;
    expect(published.id).toBe(workProductId);
    return published;
  }

  it("schedules publication reads from the confirmed publication and dates the first milestone by observation", async () => {
    const { manualPublicationEvidence } = await import("@hindsightai/shared");
    const { installEvidencePolicy } = await import("../../src/services/work-evidence");
    const stages = await stagesFor(articleTypeId, "bulletin", [{ key: "prepare" }, { key: "transfer", isTerminal: true }], [["prepare", "transfer"]]);
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 72 }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
    await ctx.db.transaction(tx => installEvidencePolicy(tx, { companyId, businessFunctionId: functionId, typeId: articleTypeId,
      stageId: stages.get("transfer")!, expectedVersion: 0, key: "owner-report", definition: manualPublicationEvidence, reason: "The recipient publishes the copy." }));
    for (const hoursAgo of [2, 24]) {
      const { workProduct } = await anArticle("Bulletin", null);
      const { row: doc } = await ctx.db.transaction(tx => ctx.services.documents.upsertWithin(tx, companyId, {
        ownerKind: "work_product", ownerId: workProduct.id, key: "deliverable", title: "Bulletin", body: "Final text",
      }, by(), { baseRevisionId: null }));
      await moveTo(workProduct.id, "transfer");
      expect(await resultChecksOf(workProduct.id)).toEqual([]);
      const handoff = new Date(Date.now() - 96 * HOUR_MS);
      await ctx.db.update(workProducts).set({ sentOutAt: handoff }).where(eq(workProducts.id, workProduct.id));
      if (hoursAgo === 2) {
        const legacy = await ctx.services.tasks.create(companyId, { title: "Historical result check", description: "", status: "backlog", priority: 0,
          assignee: { kind: "agent", id: editor.id }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, by());
        await ctx.db.update(tasksTable).set({ status: "scheduled", startsAt: new Date(handoff.getTime() + 72 * HOUR_MS),
          resultOffsetHours: 72, resultOfWorkProductId: workProduct.id }).where(eq(tasksTable.id, legacy.id));
        expect(await ctx.services.schedule.startDue(new Date())).toBe(0);
      }
      const publishedAt = new Date(Date.now() - hoursAgo * HOUR_MS);
      const path = `/api/v1/companies/${companyId}/work-products/${workProduct.id}/confirm-publication`;
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await ctx.request("POST", path, { revisionId: doc.currentRevisionId, publishedAt: publishedAt.toISOString() });
        expect(result.status, await result.clone().text()).toBe(200);
      }
      expect((await resultChecksOf(workProduct.id)).map(check => check.startsAt?.getTime())).toEqual([publishedAt.getTime() + 72 * HOUR_MS]);
      const [first] = await ctx.db.select().from(functionMilestones).where(and(eq(functionMilestones.businessFunctionId, functionId), eq(functionMilestones.key, "first_published")));
      expect(await ctx.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, workProduct.id))).toHaveLength(1);
      expect(first?.reachedAt).toEqual(publishedAt);
      expect(first?.detail.workProductId).toBe(workProduct.id);
    }
  });

  it("a work product that goes out puts one result check on the schedule at sentOutAt plus resultAfterHours", async () => {
    await articleStages();
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 72 }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
    const { goalId, taskId } = await goalAndTask();
    const { workProduct, openedTask } = await anArticle("Long page");
    await ctx.db.update(workProducts).set({ createdByTaskId: taskId }).where(eq(workProducts.id, workProduct.id));
    const out = await sendOut(workProduct.id, openedTask!.id);
    expect(await ctx.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, workProduct.id))).toHaveLength(1);
    const checks = await resultChecksOf(workProduct.id);
    expect(checks).toHaveLength(1);
    const [check] = checks;
    expect(check).toMatchObject({ title: "Read the result of Long page", status: "scheduled", goalId, assigneeKind: "agent", assigneeId: editor.id, businessFunctionId: functionId, workProductId: null });
    expect(check!.startsAt!.getTime()).toBe(out.sentOutAt!.getTime() + 72 * HOUR_MS);
    expectFactLines(check!.description, "learning-from-results");
    expect(check!.description.split("\n")).toEqual(['- Work product: "Long page"', `- workProductId: ${workProduct.id}`, "- Offset: 72 hours after it went out (day 3)", "- Skill: learning-from-results"]);
    expect(check!.description).not.toMatch(/record_reading|The numbers of the function/);
    // A scheduled task wakes nobody. The start wakes the reader.
    expect(await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, check!.id))).toEqual([]);
  });

  it("the function's result reader gets the check before the lead", async () => {
    await articleStages();
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 2 }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id, resultReaderAgentId: writer.id }).where(eq(businessFunctions.id, functionId));
    const { workProduct, openedTask } = await anArticle();
    await sendOut(workProduct.id, openedTask!.id);
    const [check] = await resultChecksOf(workProduct.id);
    expect(check).toMatchObject({ assigneeId: writer.id, goalId: null });
  });

  it("a retired result reader does not get the check, and the lead gets it", async () => {
    await articleStages();
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 2 }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id, resultReaderAgentId: writer.id }).where(eq(businessFunctions.id, functionId));
    await ctx.db.update(agentsTable).set({ status: "retired" }).where(eq(agentsTable.id, writer.id));
    const { workProduct, openedTask } = await anArticle();
    await sendOut(workProduct.id, openedTask!.id);
    const [check] = await resultChecksOf(workProduct.id);
    expect(check).toMatchObject({ assigneeId: editor.id });
  });

  it("a result reader that left the team does not get the check, and the lead gets it", async () => {
    await articleStages();
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 2 }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id, resultReaderAgentId: writer.id }).where(eq(businessFunctions.id, functionId));
    await ctx.db.update(agentsTable).set({ teamId: null }).where(eq(agentsTable.id, writer.id));
    const { workProduct, openedTask } = await anArticle();
    await sendOut(workProduct.id, openedTask!.id);
    const [check] = await resultChecksOf(workProduct.id);
    expect(check).toMatchObject({ assigneeId: editor.id });
  });

  it("a type with no resultAfterHours puts no result check on the schedule", async () => {
    await articleStages();
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
    const { workProduct, openedTask } = await anArticle();
    await sendOut(workProduct.id, openedTask!.id);
    expect(await resultChecksOf(workProduct.id)).toEqual([]);
  });

  it("a second terminal move of the same work product puts no second check on the schedule", async () => {
    const stages = await articleStages();
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 72 }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
    const { workProduct, openedTask } = await anArticle();
    await sendOut(workProduct.id, openedTask!.id);
    // The server enters the terminal stage again, as a second "Published" event would.
    await ctx.db.update(workProducts).set({ stageId: stages.get("review")!, sentOutAt: null }).where(eq(workProducts.id, workProduct.id));
    await moveTo(workProduct.id, "published");
    expect(await resultChecksOf(workProduct.id)).toHaveLength(1);
  });

  it("a type that reads at 3 offsets puts 3 result checks on the schedule when the work product goes out", async () => {
    await articleStages();
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 168, resultReadsAtHours: [24, 72, 168] }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
    const { workProduct, openedTask } = await anArticle("Long page");
    const out = await sendOut(workProduct.id, openedTask!.id);
    const checks = (await resultChecksOf(workProduct.id)).sort((a, b) => a.startsAt!.getTime() - b.startsAt!.getTime());
    expect(checks.map((check) => check.resultOffsetHours)).toEqual([24, 72, 168]);
    expect(checks.map((check) => check.startsAt!.getTime() - out.sentOutAt!.getTime())).toEqual([24 * HOUR_MS, 72 * HOUR_MS, 168 * HOUR_MS]);
    expect(checks[1]!.description).toContain("- Offset: 72 hours after it went out (day 3). This reading is early. The result wait of this kind of work ends 168 hours after it went out");
    expect(checks[2]!.description).toContain("- Offset: 168 hours after it went out (day 7)\n");
  });

  it("records only the expected measures for this type of work on each scheduled result check", async () => {
    await articleStages();
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 72 }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
    for (const [key, subject] of [["page-readers", "work_product"], ["site-readers", "function"]] as const) {
      await ctx.db.insert(measures).values({ id: newId(), companyId, businessFunctionId: functionId, key, name: key, source: "agent",
        meaning: { subject, question: "How many readers?", reading: "cumulative_snapshot" } });
    }
    const { workProduct, openedTask } = await anArticle();
    await sendOut(workProduct.id, openedTask!.id);
    const [check] = await resultChecksOf(workProduct.id);
    const expected = await ctx.db.select({ key: measures.key, status: resultCheckMeasures.status })
      .from(resultCheckMeasures).innerJoin(measures, eq(measures.id, resultCheckMeasures.measureId))
      .where(eq(resultCheckMeasures.taskId, check!.id));
    expect(expected).toEqual([{ key: "page-readers", status: null }]);
    expect(check!.description).toContain("page-readers");
    expect(check!.description).not.toContain("site-readers");
  });

  it("a second send-out of a type with 3 offsets puts no duplicate check on the schedule", async () => {
    const stages = await articleStages();
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 168, resultReadsAtHours: [24, 72, 168] }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
    const { workProduct, openedTask } = await anArticle();
    await sendOut(workProduct.id, openedTask!.id);
    await ctx.db.update(workProducts).set({ stageId: stages.get("review")!, sentOutAt: null }).where(eq(workProducts.id, workProduct.id));
    await moveTo(workProduct.id, "published");
    expect(await resultChecksOf(workProduct.id)).toHaveLength(3);
  });

  it("a type with no offsets reads once at resultAfterHours, and the check records that offset", async () => {
    await articleStages();
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 72 }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
    const { workProduct, openedTask } = await anArticle();
    await sendOut(workProduct.id, openedTask!.id);
    const checks = await resultChecksOf(workProduct.id);
    expect(checks.map((check) => check.resultOffsetHours)).toEqual([72]);
  });

  it("a reading on the work product before the wait ends does not count in the value of its measure", async () => {
    await articleStages();
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 72 }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
    const { workProduct, openedTask } = await anArticle();
    await sendOut(workProduct.id, openedTask!.id);
    const measure = (await ctx.db.select().from(measures).where(and(eq(measures.businessFunctionId, functionId), eq(measures.key, "readers"))))[0]!;
    await ctx.db.insert(facts).values({ id: newId(), companyId, measureId: measure.id, businessFunctionId: functionId, workProductId: workProduct.id, value: "40", source: "agent", readAt: new Date() });
    const values = (await measureValues(ctx.db, companyId, functionId, "readers"))!;
    expect(valueOn(values.readings, values.combine, new Date(), (reading, settleDays) => isSettled(reading, settleDays, new Date()))).toBeNull();
  });
});

/**
 * After Short 8 on 2026-11-25. The Producer sent Short 8 back from its review task in Script, and that task
 * stayed open. Then the Producer moved the work to Script with move_work_product. The Editor's task got only the stage line.
 */
describe("the task of the next stage after a send-back and a move", () => {
  let producer: { id: string };
  const asProducer = () => ({ kind: "agent" as const, id: producer.id });

  beforeEach(async () => {
    producer = (await hireAgent(ctx, companyId, { name: "Producer", title: "P", harness: { kind: "fake", config: {} } })) as typeof producer;
  });

  /** A task of the Producer in Review, the stage the Editor owns. */
  const aProducerTaskInReview = (workProductId: string, stageId: string) =>
    ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(
        tx,
        companyId,
        { title: "Review the draft", description: "Read the draft.", status: "todo", priority: 0, assignee: { kind: "agent", id: producer.id }, parentTaskId: null, dueDate: null, businessFunctionId: functionId },
        asProducer(),
        { workProduct: { id: workProductId, stageId } },
      ),
    );

  const agentMove = (workProductId: string, toStageKey: string, extra: { note?: string; taskId?: string; task?: { title: string; description: string } } = {}) =>
    ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId, toStageKey, by: asProducer(), note: extra.note ?? null, taskId: extra.taskId ?? null, task: extra.task ?? null }));

  it("a send-back from a task of another agent than the stage owner marks that task done, and the done of the earlier stage moves the work on", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const review = (await done(openedTask!.id))!.openedTask!;
    const producerTask = await aProducerTaskInReview(workProduct.id, stages.get("review")!);
    expect((await done(review.id))?.workProduct.stageId ?? stages.get("review")).toBe(stages.get("review"));

    const back = await agentMove(workProduct.id, "draft", { note: "Name the source.", taskId: producerTask.id, task: { title: "Name the source", description: "Each number needs its source." } });
    const [sender] = await ctx.db.select().from(tasksTable).where(eq(tasksTable.id, producerTask.id));
    expect(sender).toMatchObject({ status: "done", resolution: "Sent the work back to Draft. Name the source." });
    expect(back.workProduct.stageId).toBe(stages.get("draft"));

    const forward = await done(back.openedTask!.id);
    expect(forward?.workProduct.stageId).toBe(stages.get("review"));
    expect(forward?.openedTask?.assignee).toEqual({ kind: "agent", id: editor.id });
  });

  it("a send-back from the task of the stage owner marks that task done, and the done of the earlier stage moves the work on", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    const review = (await done(openedTask!.id))!.openedTask!;
    const back = await ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: workProduct.id, toStageKey: "draft", by: { kind: "agent", id: editor.id }, note: "The prices are wrong.", taskId: review.id, task: { title: "Draft again", description: "Read the price page." } }));
    expect((await tasksOf(workProduct.id)).find((row) => row.id === review.id)).toMatchObject({ status: "done", resolution: "Sent the work back to Draft. The prices are wrong." });
    await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    const again = await done(back.openedTask!.id);
    expect(again!.workProduct.stageId).toBe(stages.get("review"));
    expect((await tasksOf(workProduct.id)).filter((row) => row.workProductStageId === stages.get("review") && row.status === "todo")).toHaveLength(1);
  });

  it("a move back opens the task that the agent gives when the earlier stage has an open task", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    // A person moves the work on while the Draft task is open. The Review task is the written one.
    await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    const review = (await moveTo(workProduct.id, "review")).openedTask!;
    const back = await ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: workProduct.id, toStageKey: "draft", by: { kind: "agent", id: editor.id }, note: "The prices are wrong.", taskId: review.id, task: { title: "Draft again", description: "Read the price page." } }));
    expect(back.openedTask).toMatchObject({ title: "Draft again", description: "Read the price page." });
    expect(back.openedTask!.id).not.toBe(openedTask!.id);
  });

  it("a send-back inside the stage marks the sender's task done, and the done of the owner's task moves the work on", async () => {
    const { stages, workProduct, own } = await aReviewInDraft();
    const back = await agentMove(workProduct.id, "draft", { note: "The title is wrong.", taskId: own.id, task: { title: "Write the title again", description: "1. Read the brief." } });
    expect((await tasksOf(workProduct.id)).find((row) => row.id === own.id)).toMatchObject({ status: "done", resolution: "Sent the work back to Draft. The title is wrong." });
    await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    const on = await done(back.openedTask!.id);
    expect(on!.workProduct.stageId).toBe(stages.get("review"));
  });

  it("a done of a task of another stage does not move the work", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const stray = await aProducerTaskInReview(workProduct.id, stages.get("review")!);
    await ctx.db.update(tasksTable).set({ status: "cancelled" }).where(eq(tasksTable.id, openedTask!.id));
    expect(await done(stray.id)).toBeNull();
    const [row] = await ctx.db.select().from(workProducts).where(eq(workProducts.id, workProduct.id));
    expect(row!.stageId).toBe(stages.get("draft"));
  });

  it("an agent's move forward opens the task it wrote, with its text and no more", async () => {
    await articleStages();
    const { workProduct } = await anArticle();
    const moved = await agentMove(workProduct.id, "review", { task: { title: "Review the draft of Agent memory", description: "1. Check each number against its source." } });
    expect(moved.openedTask).toMatchObject({ title: "Review the draft of Agent memory", assignee: { kind: "agent", id: editor.id } });
    expect(moved.openedTask!.description).toBe("1. Check each number against its source.");
  });

  it("an agent's move forward with no task is refused, and the work stays", async () => {
    const stages = await articleStages();
    const { workProduct } = await anArticle();
    await expect(agentMove(workProduct.id, "review")).rejects.toMatchObject({ status: 400, message: "The server did not move the work. Review has an owner and no task, and the call gave no title and description of a task." });
    const [row] = await ctx.db.select().from(workProducts).where(eq(workProducts.id, workProduct.id));
    expect(row!.stageId).toBe(stages.get("draft"));
  });

  it("an agent's move back with no task is refused, and the work stays", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    const review = (await done(openedTask!.id))!.openedTask!;
    const back = () => ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: workProduct.id, toStageKey: "draft", by: { kind: "agent", id: editor.id }, note: "The prices are wrong.", taskId: review.id }));
    await expect(back()).rejects.toMatchObject({ status: 400, message: "The server did not move the work. Draft has an owner and no task, and the call gave no title and description of a task." });
    expect((await ctx.db.select().from(workProducts).where(eq(workProducts.id, workProduct.id)))[0]!.stageId).toBe(stages.get("review"));
  });

  it("an agent's move back opens the task it wrote, with its text and no more, and keeps the note in the history", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    const review = (await done(openedTask!.id))!.openedTask!;
    const back = await ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: workProduct.id, toStageKey: "draft", by: { kind: "agent", id: editor.id }, note: "The prices are wrong.", taskId: review.id, task: { title: "Draft again: the prices", description: "1. Read the price page again." } }));
    expect(back.openedTask).toMatchObject({ title: "Draft again: the prices", description: "1. Read the price page again.", assignee: { kind: "agent", id: writer.id } });
    expect((await activityOf(workProduct.id)).filter((row) => row.kind === "sent_back").map((row) => row.note)).toEqual(["The prices are wrong."]);
  });

  /** The Producer reviews the draft inside Draft, from its own task there. The Writer owns Draft. */
  const aReviewInDraft = async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const own = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Read the draft", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: producer.id }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, asProducer(), { workProduct: { id: workProduct.id, stageId: stages.get("draft")! } }),
    );
    await ctx.db.update(tasksTable).set({ status: "done", completedAt: new Date() }).where(eq(tasksTable.id, openedTask!.id));
    return { stages, workProduct, own };
  };

  it("an agent's send-back inside the stage with no task is refused, and nothing is written", async () => {
    const { workProduct, own } = await aReviewInDraft();
    await expect(agentMove(workProduct.id, "draft", { note: "The title is wrong.", taskId: own.id })).rejects.toMatchObject({ status: 400, message: "The server did not move the work. Draft has an owner and no task, and the call gave no title and description of a task." });
    expect((await activityOf(workProduct.id)).filter((row) => row.kind === "sent_back")).toHaveLength(0);
    expect((await tasksOf(workProduct.id)).filter((row) => row.status === "todo").map((row) => row.id)).toEqual([own.id]);
  });

  it("an agent's send-back inside the stage opens the task it wrote, with its text and no more", async () => {
    const { workProduct, own } = await aReviewInDraft();
    const back = await agentMove(workProduct.id, "draft", { note: "The title is wrong.", taskId: own.id, task: { title: "Write the title again", description: "1. Read the brief." } });
    expect(back.openedTask).toMatchObject({ title: "Write the title again", description: "1. Read the brief.", assignee: { kind: "agent", id: writer.id } });
    expect((await activityOf(workProduct.id)).filter((row) => row.kind === "sent_back").map((row) => row.note)).toEqual(["The title is wrong."]);
  });

  it("an agent's move forward needs no task when one was written for the stage, and refuses a second", async () => {
    const stages = await articleStages();
    const { workProduct } = await anArticle();
    const written = await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    await expect(agentMove(workProduct.id, "review", { task: { title: "Again", description: "Again." } })).rejects.toThrow(`The task of Review is written: ${written.identifier}.`);
    const moved = await agentMove(workProduct.id, "review");
    expect(moved.openedTask?.id).toBe(written.id);
  });
});

it.each([false, true])("resumes the next stage coordinator once and records every cause (dependency %s)", async (dependency) => {
  const stages = await articleStages();
  const { workProduct, openedTask } = await anArticle();
  const next = await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
  await ctx.services.tasks.patch(companyId, openedTask!.id, { parentTaskId: next.id }, by());
  if (dependency) await ctx.services.tasks.addRelation(companyId, openedTask!.id, { kind: "blocks", relatedTaskId: next.id }, by());
  const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${openedTask!.id}`, { status: "done" });
  expect(res.status, await res.clone().text()).toBe(200);
  expect(await wakesOf(next.id)).toHaveLength(1);
  expect((await taskActivityOf(next.id)).map(a => a.data)).toContainEqual(expect.objectContaining({
    childTaskId: openedTask!.id, reasons: dependency ? ["stage", "dependency", "children_completed"] : ["stage", "children_completed"],
  }));
});

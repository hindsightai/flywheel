import { eq } from "drizzle-orm";
import { pipelineStages, tasks as tasksTable, workProducts } from "@hindsight-os/db";
import { TaskPatch } from "@hindsight-os/shared";
import type { TestContext } from "../support/harness";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();
let ctx: TestContext, companyId: string, writer: { id: string }, editor: { id: string }, functionId: string, articleTypeId: string;
beforeEach(() => ({ ctx, companyId, writer, editor, functionId, articleTypeId } = t));
const { by, stagesFor, articleStages, anArticle, tasksOf, aWrittenTask } = t;

describe("a done waits for the task of the next stage", () => {
  const asWriter = () => ({ kind: "agent" as const, id: writer.id });
  const patchDone = (taskId: string, actor: { kind: "agent" | "user"; id: string } = asWriter()) => ctx.services.tasks.patch(companyId, taskId, TaskPatch.parse({ status: "done", resolution: "The draft is written." }), actor);
  const stageOf = async (workProductId: string) => (await ctx.db.select().from(workProducts).where(eq(workProducts.id, workProductId)))[0]!;

  it("refuses an agent's done on the last open task of a stage when the next stage has an owner and no task", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await expect(patchDone(openedTask!.id)).rejects.toMatchObject({
      status: 409,
      code: "next_task_not_written",
      message: `Review has no task yet. Write it with create_task: workProductId ${workProduct.id}, stageKey "review".`,
      details: expect.objectContaining({ workProductId: workProduct.id, stageKey: "review", stageName: "Review" }),
    });
    const [row] = await ctx.db.select().from(tasksTable).where(eq(tasksTable.id, openedTask!.id));
    expect(row!.status).not.toBe("done");
    expect((await stageOf(workProduct.id)).stageId).toBe(stages.get("draft"));
  });

  it("passes the done when the task of the next stage is written, and starts that task", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const written = await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    await patchDone(openedTask!.id);
    const rows = await tasksOf(workProduct.id);
    expect(rows.find((row) => row.id === written.id)).toMatchObject({ status: "todo", waitsForStage: false, description: "1. Read the draft." });
    expect(rows.filter((row) => row.workProductStageId === stages.get("review"))).toHaveLength(1);
  });

  it("asks nothing when the next stage is the last stage and has no owner: the done sends the work out", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    await aWrittenTask(workProduct.id, stages.get("review")!, editor.id);
    await patchDone(openedTask!.id);
    const review = (await tasksOf(workProduct.id)).find((row) => row.workProductStageId === stages.get("review"))!;
    await patchDone(review.id, { kind: "agent", id: editor.id });
    expect((await stageOf(workProduct.id)).sentOutAt).not.toBeNull();
  });

  it("asks nothing on the last stage with an owner: the done sends the work out", async () => {
    await stagesFor(articleTypeId, "owned-end", [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "publish", name: "Publish", ownerAgentId: editor.id, isTerminal: true }], [["draft", "publish"]]);
    const { workProduct, openedTask } = await anArticle();
    const stages = new Map((await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.companyId, companyId))).map((stage) => [stage.key, stage.id]));
    await aWrittenTask(workProduct.id, stages.get("publish")!, editor.id);
    await patchDone(openedTask!.id);
    const publish = (await tasksOf(workProduct.id)).find((row) => row.workProductStageId === stages.get("publish"))!;
    await patchDone(publish.id, { kind: "agent", id: editor.id });
    expect((await stageOf(workProduct.id)).sentOutAt).not.toBeNull();
  });

  it("asks nothing on a stage with 2 next stages: the done moves nothing", async () => {
    const stages = await stagesFor(
      articleTypeId,
      "two-ways-done",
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
    await patchDone(openedTask!.id);
    expect((await tasksOf(workProduct.id)).find((row) => row.id === openedTask!.id)!.status).toBe("done");
    expect((await stageOf(workProduct.id)).stageId).toBe(stages.get("triage"));
  });

  it("refuses with the sentence for a next stage with no owner that is not the last stage", async () => {
    await stagesFor(articleTypeId, "no-owner", [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "check", name: "Fact check" }, { key: "published", name: "Published", isTerminal: true }], [["draft", "check"], ["check", "published"]]);
    const { openedTask } = await anArticle();
    await expect(patchDone(openedTask!.id)).rejects.toMatchObject({ code: "next_task_not_written", message: "Fact check has no owner. Ask the lead of the team to give it an owner." });
  });

  it("asks nothing while another task of the work product is open", async () => {
    const stages = await articleStages();
    const { workProduct, openedTask } = await anArticle();
    const step = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Check the numbers", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: editor.id }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, by(), { workProduct: { id: workProduct.id, stageId: null } }),
    );
    await patchDone(openedTask!.id);
    const rows = await tasksOf(workProduct.id);
    expect(rows.find((row) => row.id === openedTask!.id)!.status).toBe("done");
    expect(rows.find((row) => row.id === step.id)!.status).toBe("todo");
    expect((await stageOf(workProduct.id)).stageId).toBe(stages.get("draft"));
  });
});

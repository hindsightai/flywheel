import { eq } from "drizzle-orm";
import { agentWakeupRequests, deliverableTypes, taskActivity, taskComments, tasks as tasksTable } from "@hindsightai/db";
import type { PipelineStageCreate } from "@hindsightai/shared";
import { aWrittenNextTask, aWrittenTask as aTaskWrittenFor, FIRST_TASK, createBusinessFunction, createCompany, createTeam, hireAgent } from "./fixtures";
import { createTestContext, type TestContext } from "./harness";
import * as stageGraph from "../../src/services/stage-graph";
import type { WorkProductOutcome } from "../../src/services/stage-moves";
import { listWorkProductActivity } from "../../src/repos/work-products";

/** The team, the function and the 2 types that the tests of the work products use. The hooks fill the object before each test. */
export function setUpArticleStages(createContext = createTestContext) {
  let ctx: TestContext;
  let companyId: string;
  let writer: { id: string };
  let editor: { id: string };
  let functionId: string;
  let articleTypeId: string;
  let ticketTypeId: string;

  const by = () => ({ kind: "user" as const, id: ctx.operator.id });

  beforeAll(async () => {
    ctx = await createContext({}, { runtime: "manual" });
  });
  beforeEach(async () => {
    await ctx.reset();
    companyId = (await createCompany(ctx)).id;
    writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })) as typeof writer;
    editor = (await hireAgent(ctx, companyId, { name: "Editor", title: "E", harness: { kind: "fake", config: {} } })) as typeof editor;
    const teamId = (await createTeam(ctx, companyId, { name: "Articles", slug: "articles-team", agentIds: [writer.id, editor.id] })).id;
    const made = await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Articles",
      slug: "articles",
      deliverableTypes: [
        { key: "article", label: "Article", isDeliverable: true, fields: [{ name: "term", kind: "text", required: true }] },
        { key: "ticket", label: "Ticket", isDeliverable: false, fields: [] },
      ],
    });
    functionId = made.id;
    articleTypeId = made.deliverableTypes.find((type) => type.key === "article")!.id;
    ticketTypeId = made.deliverableTypes.find((type) => type.key === "ticket")!.id;
  });
  afterAll(() => ctx.close());

  /** A pipeline for one type: the stages in order, and the edges by stage key. */
  async function stagesFor(typeId: string, key: string, stages: Array<Partial<PipelineStageCreate> & { key: string }>, edges: Array<[string, string]>): Promise<Map<string, string>> {
    const pipeline = await ctx.services.pipelines.createPipeline(
      companyId,
      {
        key,
        name: key,
        description: "",
        intakeForm: [],
        stages: stages.map((stage, index) => ({ name: stage.key, description: "", ownerAgentId: null, isTerminal: false, slaMinutes: null, ...stage, position: index })),
      },
      by(),
    );
    const ids = new Map(pipeline.stages.map((stage) => [stage.key, stage.id]));
    await ctx.services.pipelines.putTransitions(companyId, pipeline.id, edges.map(([from, to]) => ({ fromStageId: ids.get(from)!, toStageId: ids.get(to)! })));
    await ctx.db.update(deliverableTypes).set({ pipelineId: pipeline.id }).where(eq(deliverableTypes.id, typeId));
    return ids;
  }

  /** Draft (Writer), Review (Editor), Published. Review can go back to Draft. */
  const articleStages = () =>
    stagesFor(
      articleTypeId,
      "article-stages",
      [
        { key: "draft", name: "Draft", ownerAgentId: writer.id },
        { key: "review", name: "Review", ownerAgentId: editor.id },
        { key: "published", name: "Published", isTerminal: true },
      ],
      [
        ["draft", "review"],
        ["review", "published"],
        ["review", "draft"],
      ],
    );

  /** `task` is null for a type whose first stage has no owner. */
  const anArticle = (title = "Agent memory", task: typeof FIRST_TASK | null = FIRST_TASK) =>
    ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: articleTypeId, title, fields: { term: "agent memory" }, source: "person", by: by(), task, scheduled: null }));

  const moveTo = (workProductId: string, toStageKey: string, note: string | null = null) => ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId, toStageKey, by: by(), note }));

  /** A person moves the work product forward. The task of the stage is written first, as the agent of the stage before writes it. */
  const moveOn = async (workProductId: string, toStageKey: string) => {
    await aTaskWrittenFor(ctx, companyId, workProductId, toStageKey);
    return moveTo(workProductId, toStageKey);
  };

  const tasksOf = (workProductId: string) => ctx.db.select().from(tasksTable).where(eq(tasksTable.workProductId, workProductId));
  /** The activity in the order a person sees it. A select with no order gives the rows in any order. */
  const activityOf = (workProductId: string) => listWorkProductActivity(ctx.db, workProductId);

  /** The task is done, as the task service will mark it. Then the done can move the work. Nobody wrote the task of the next stage. */
  async function doneWithNoNextTask(taskId: string): Promise<WorkProductOutcome | null> {
    return ctx.db.transaction(async (tx) => {
      const [row] = await tx.update(tasksTable).set({ status: "done", completedAt: new Date() }).where(eq(tasksTable.id, taskId)).returning();
      return ctx.services.stageMoves.afterTaskDoneWithin(tx, row!, by());
    });
  }

  /** The same done, after the task of the next stage is written, as the agent that finishes a stage writes it. */
  async function done(taskId: string): Promise<WorkProductOutcome | null> {
    const [row] = await ctx.db.select({ workProductId: tasksTable.workProductId }).from(tasksTable).where(eq(tasksTable.id, taskId));
    if (row?.workProductId) await aWrittenNextTask(ctx, companyId, row.workProductId);
    return doneWithNoNextTask(taskId);
  }

  /** The task an agent wrote for a later stage. It waits in backlog with the mark, and nobody is woken. */
  const aWrittenTask = (workProductId: string, stageId: string, assigneeId: string) =>
    ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(
        tx,
        companyId,
        { title: "Review the draft", description: "1. Read the draft.", status: "backlog", priority: 0, assignee: { kind: "agent", id: assigneeId }, parentTaskId: null, dueDate: null, businessFunctionId: functionId },
        { kind: "agent", id: writer.id },
        { workProduct: { id: workProductId, stageId }, silentAssign: true, waitsForStage: true },
      ),
    );

  const wakesOf = (taskId: string) => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId));
  const taskActivityOf = (taskId: string) => ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, taskId));
  const commentsOf = (taskId: string) => ctx.db.select().from(taskComments).where(eq(taskComments.taskId, taskId));

  const wouldSendOut = (taskId: string) =>
    ctx.db.transaction(async (tx) => {
      const [row] = await tx.select().from(tasksTable).where(eq(tasksTable.id, taskId));
      return stageGraph.wouldSendOut(tx, row!);
    });

  return {
    get ctx() {
      return ctx;
    },
    get companyId() {
      return companyId;
    },
    get writer() {
      return writer;
    },
    get editor() {
      return editor;
    },
    get functionId() {
      return functionId;
    },
    get articleTypeId() {
      return articleTypeId;
    },
    get ticketTypeId() {
      return ticketTypeId;
    },
    by,
    stagesFor,
    articleStages,
    anArticle,
    moveTo,
    moveOn,
    tasksOf,
    activityOf,
    doneWithNoNextTask,
    done,
    aWrittenTask,
    wakesOf,
    taskActivityOf,
    commentsOf,
    wouldSendOut,
  };
}

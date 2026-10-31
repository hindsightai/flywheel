import { eq, sql } from "drizzle-orm";
import { cases as casesTable } from "@hindsight-os/db";
import { boundAgent, createBusinessFunction, createCompany, createTask, createTeam, finishRun, hireAgent, startRun, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import type { ActivityRow } from "../repos/task-activity";
import type { CommentRow } from "../repos/task-comments";
import { mergeThread, normalizeRelation } from "./tasks";

const comment = (id: string, at: number): CommentRow => ({
  id,
  companyId: "c",
  taskId: "t",
  authorKind: "user",
  authorId: "u",
  body: `body ${id}`,
  sourceTrust: null,
  createdAt: new Date(at),
  updatedAt: new Date(at),
  editedAt: null,
});
const activity = (id: string, at: number, kind: ActivityRow["kind"] = "status_changed"): ActivityRow => ({
  id,
  companyId: "c",
  taskId: "t",
  actorKind: "user",
  actorId: "u",
  kind,
  data: {},
  createdAt: new Date(at),
});
// `mergeThread` merges comments and activity only; Task 5 adds the `interaction` member of the union, which never comes from here.
const describeItems = (items: ReturnType<typeof mergeThread>) =>
  items.map((item) => (item.type === "comment" ? `comment:${item.comment.id}` : item.type === "activity" ? `activity:${item.activity.id}` : `interaction:${item.interaction.id}`));

describe("mergeThread", () => {
  it("orders by time ascending and breaks a same-timestamp tie by id ascending across both kinds", () => {
    // "00" is newest by time but lowest by id: time wins; the three rows at 1000 fall back to id order.
    const items = mergeThread([comment("02", 1000), comment("00", 2000)], [activity("03", 1000), activity("01", 1000)]);
    expect(describeItems(items)).toEqual(["activity:01", "comment:02", "activity:03", "comment:00"]);
  });

  it("suppresses commented rows because the comment itself is rendered", () => {
    const items = mergeThread([comment("02", 1000)], [activity("01", 1000, "created"), activity("03", 1000, "commented")]);
    expect(describeItems(items)).toEqual(["activity:01", "comment:02"]);
  });
});

describe("normalizeRelation", () => {
  it("never swaps the ends of a directional blocks relation", () => {
    expect(normalizeRelation("b", "a", "blocks")).toEqual({ taskId: "b", relatedTaskId: "a" });
    expect(normalizeRelation("a", "b", "blocks")).toEqual({ taskId: "a", relatedTaskId: "b" });
  });

  it("stores symmetric kinds once with the lower id first", () => {
    for (const kind of ["relates_to", "duplicates"] as const) {
      expect(normalizeRelation("b", "a", kind)).toEqual({ taskId: "a", relatedTaskId: "b" });
      expect(normalizeRelation("a", "b", kind)).toEqual({ taskId: "a", relatedTaskId: "b" });
    }
  });
});

/**
 * Run three: the Analyst approved the cards by marking the Writer's task done. Nothing woke the Writer, so nobody
 * sent the cards on. And the BEGINS work item stayed open after its task was done.
 */
describe("closing a task finishes its work item and wakes the filer", () => {
  let ctx: TestContext;
  let companyId: string;
  let base: string;
  let functionId: string;
  let typeId: string;
  let writer: { id: string; apiKey: { token: string } };
  let analyst: { id: string; apiKey: { token: string } };
  let analystKey: Record<string, string>;
  beforeAll(async () => {
    ctx = await createTestContext({}, { runtime: "manual" });
  });
  beforeEach(async () => {
    await ctx.reset();
    companyId = (await createCompany(ctx)).id;
    base = `/api/v1/companies/${companyId}`;
    const teamId = (await createTeam(ctx, companyId)).id;
    const made = await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Battlecards",
      slug: "battlecards",
      traits: { reviewableOutput: true },
      deliverableTypes: [{ key: "battlecard", label: "Battlecard", fields: [{ name: "competitor", kind: "text", required: true }] }],
    });
    functionId = made.id;
    typeId = made.deliverableTypes[0]!.id;
    writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as typeof writer;
    analyst = (await hireAgent(ctx, companyId, { role: "engineer", name: "Analyst" })) as typeof analyst;
    const analystTask = (await createTask(ctx, companyId, { title: "Review the cards", assignee: { kind: "agent", id: analyst.id } })) as { id: string };
    analystKey = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, analystTask.id)).id);
  });
  afterAll(() => ctx.close());

  const writerTask = async () => (await createTask(ctx, companyId, { title: "Write the cards", assignee: { kind: "agent", id: writer.id } })) as { id: string; identifier: string };
  const fileCard = async (headers: Record<string, string>, competitor: string) => {
    const res = await ctx.request("POST", `${base}/cases`, { title: `${competitor} battlecard`, businessFunctionId: functionId, deliverableTypeId: typeId, fields: { competitor } }, headers);
    expect(res.status).toBe(201);
    return (await res.json()) as { id: string; identifier: string; title: string };
  };
  const close = async (taskId: string, headers?: Record<string, string>) => {
    const res = await ctx.request("PATCH", `${base}/tasks/${taskId}`, { status: "done" }, headers);
    expect(res.status).toBe(200);
  };
  // The Writer's assignment wake is still pending, so the closed-task wake folds into it. Count the survivor only.
  const closedWakes = async () => (await wakesFor(ctx, companyId, writer.id)).filter((w) => w.reason === "task_closed_by_other" && w.status !== "coalesced");
  const caseRow = async (caseId: string) => (await ctx.db.select().from(casesTable).where(eq(casesTable.id, caseId)))[0]!;

  it("a done task resolves the work item it does, with the task named in the resolution", async () => {
    const task = await writerTask();
    const work = (await (await ctx.request("POST", `${base}/cases`, { title: "Write the first cards", businessFunctionId: functionId })).json()) as { id: string };
    expect((await ctx.request("PUT", `${base}/cases/${work.id}/tasks`, { taskId: task.id, role: "work" })).status).toBe(200);
    await close(task.id);
    expect(await caseRow(work.id)).toMatchObject({ status: "resolved", resolution: `Finished on ${task.identifier}.` });
  });

  it("a done task leaves a pipeline work item open, because the stage moves it", async () => {
    const task = await writerTask();
    const pipeline = (await (await ctx.request("POST", `${base}/pipelines`, { key: "support", name: "Support", stages: [{ key: "triage", name: "Triage", position: 0 }] })).json()) as { id: string };
    const work = (await (await ctx.request("POST", `${base}/pipelines/${pipeline.id}/cases`, { title: "The printer is on fire", businessFunctionId: functionId })).json()) as { id: string };
    expect((await ctx.request("PUT", `${base}/cases/${work.id}/tasks`, { taskId: task.id, role: "work" })).status).toBe(200);
    await close(task.id, analystKey);
    expect((await caseRow(work.id)).status).toBe("open");
  });

  /** The guardrails replaced the hold on any change. A rule holds what goes out, and this work item stays inside. */
  it("an agent's done task resolves its work item, and no rule holds it", async () => {
    const task = await writerTask();
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
    const work = (await (await ctx.request("POST", `${base}/cases`, { title: "Write the first cards", businessFunctionId: functionId })).json()) as { id: string };
    expect((await ctx.request("PUT", `${base}/cases/${work.id}/tasks`, { taskId: task.id, role: "work" })).status).toBe(200);
    await close(task.id, analystKey);
    expect(await caseRow(work.id)).toMatchObject({ status: "resolved", resolution: `Finished on ${task.identifier}.` });
  });

  it("a work item that fails to resolve does not fail the close of the task", async () => {
    const task = await writerTask();
    const work = (await (await ctx.request("POST", `${base}/cases`, { title: "Write the first cards", businessFunctionId: functionId })).json()) as { id: string };
    expect((await ctx.request("PUT", `${base}/cases/${work.id}/tasks`, { taskId: task.id, role: "work" })).status).toBe(200);
    await ctx.db.execute(sql.raw(`create or replace function hindsight_os.refuse_resolve() returns trigger language plpgsql as $$ begin if new.status = 'resolved' then raise exception 'refused for the test'; end if; return new; end $$`));
    await ctx.db.execute(sql.raw(`create trigger refuse_resolve before update on hindsight_os.cases for each row execute function hindsight_os.refuse_resolve()`));
    try {
      await close(task.id);
      expect((await caseRow(work.id)).status).toBe("open");
    } finally {
      await ctx.db.execute(sql.raw(`drop trigger refuse_resolve on hindsight_os.cases`));
    }
  });

  it("a done task never resolves a deliverable linked to it", async () => {
    const task = await writerTask();
    const card = await fileCard({}, "Mem0");
    expect((await ctx.request("PUT", `${base}/cases/${card.id}/tasks`, { taskId: task.id, role: "work" })).status).toBe(200);
    await close(task.id);
    expect((await caseRow(card.id)).status).toBe("open");
  });

  it("wakes the Writer when the Analyst closes its task while a card it filed from that task is open", async () => {
    const task = await writerTask();
    const run = await startRun(ctx, companyId, writer.id, task.id);
    const card = await fileCard(boundAgent(writer.apiKey.token, run.id), "Mem0");
    await finishRun(ctx, run.id);
    await close(task.id, analystKey);
    const wakes = await closedWakes();
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ taskId: task.id, payload: { openDeliverables: [{ identifier: card.identifier, title: card.title }] } });
  });

  it("wakes the Writer for an open card linked to the task", async () => {
    const task = await writerTask();
    const card = await fileCard({}, "Zep");
    expect((await ctx.request("PUT", `${base}/cases/${card.id}/tasks`, { taskId: task.id, role: "output" })).status).toBe(200);
    await close(task.id, analystKey);
    expect((await closedWakes()).map((w) => w.taskId)).toEqual([task.id]);
  });

  it("does not wake the Writer for a card that already waits on the person's approval", async () => {
    const task = await writerTask();
    const card = await fileCard({}, "Letta");
    expect((await ctx.request("PUT", `${base}/cases/${card.id}/tasks`, { taskId: task.id, role: "output" })).status).toBe(200);
    await ctx.services.approvals.create(companyId, { title: `Publish: ${card.identifier}`, rationale: "", payload: {}, subject: { kind: "task_action", action: "Publish", taskIdentifier: card.identifier, taskTitle: card.title, taskId: null }, taskIds: [], effect: { kind: "publish_deliverable", caseId: card.id } }, { kind: "agent", id: writer.id });
    await close(task.id, analystKey);
    expect(await closedWakes()).toEqual([]);
  });

  it("does not wake the Writer when no open card came from the task", async () => {
    const task = await writerTask();
    const other = await writerTask();
    // A card the Writer filed from another task does not count.
    const run = await startRun(ctx, companyId, writer.id, other.id);
    await fileCard(boundAgent(writer.apiKey.token, run.id), "Mem0");
    await finishRun(ctx, run.id);
    await close(task.id, analystKey);
    expect(await closedWakes()).toEqual([]);
  });

  it("does not wake the Writer when it closes its own task", async () => {
    const task = await writerTask();
    const run = await startRun(ctx, companyId, writer.id, task.id);
    const key = boundAgent(writer.apiKey.token, run.id);
    await fileCard(key, "Mem0");
    await close(task.id, key);
    expect(await closedWakes()).toEqual([]);
  });
});

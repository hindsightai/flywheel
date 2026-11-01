import { eq } from "drizzle-orm";
import { cases as casesTable } from "@hindsight-os/db";
import { boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun, wakesFor } from "../test/fixtures";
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
 * Task 3.3: a done task no longer resolves a case, and no longer wakes the filer of a case.
 *
 * A deliverable is a task now. Its own done sends it out, and a rule may hold that. Cases stay until Task 3.19.
 */
describe("closing a task leaves cases alone", () => {
  let ctx: TestContext;
  let companyId: string;
  let base: string;
  let functionId: string;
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
    functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Battlecards", slug: "battlecards", traits: { reviewableOutput: true } })).id;
    writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as typeof writer;
    analyst = (await hireAgent(ctx, companyId, { role: "engineer", name: "Analyst" })) as typeof analyst;
    const analystTask = (await createTask(ctx, companyId, { title: "Review the cards", assignee: { kind: "agent", id: analyst.id } })) as { id: string };
    analystKey = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, analystTask.id)).id);
  });
  afterAll(() => ctx.close());

  const caseRow = async (caseId: string) => (await ctx.db.select().from(casesTable).where(eq(casesTable.id, caseId)))[0]!;

  it("a done task leaves the work item it does open, and wakes nobody to send a card on", async () => {
    const task = (await createTask(ctx, companyId, { title: "Write the cards", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const work = (await (await ctx.request("POST", `${base}/cases`, { title: "Write the first cards", businessFunctionId: functionId })).json()) as { id: string };
    expect((await ctx.request("PUT", `${base}/cases/${work.id}/tasks`, { taskId: task.id, role: "work" })).status).toBe(200);
    expect((await ctx.request("PATCH", `${base}/tasks/${task.id}`, { status: "done" }, analystKey)).status).toBe(200);
    expect((await caseRow(work.id)).status).toBe("open");
    expect((await wakesFor(ctx, companyId, writer.id)).filter((w) => w.reason === "task_closed_by_other")).toEqual([]);
  });
});

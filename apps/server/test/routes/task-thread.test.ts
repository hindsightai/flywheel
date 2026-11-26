import { asc, eq } from "drizzle-orm";
import { taskActivity } from "@hindsight-os/db";
import { createCompany, createTask, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;

async function comment(taskId: string, body: Record<string, unknown>) {
  const res = await ctx.request("POST", `${base()}/tasks/${taskId}/comments`, body);
  return { res, body: await res.json() };
}

type Item = { type: "comment"; comment: { body: string } } | { type: "activity"; activity: { kind: string } };
const summarize = (items: Item[]) => items.map((item) => (item.type === "comment" ? ["comment", item.comment.body] : ["activity", item.activity.kind]));

describe("POST .../tasks/{id}/comments", () => {
  it("creates a comment by the current user and writes a commented activity row", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    const { res, body } = await comment(task.id, { body: "  Looks good  " });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ companyId, taskId: task.id, author: { kind: "user", id: ctx.operator.id }, body: "Looks good", editedAt: null });
    const rows = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, task.id));
    expect(rows.map((row) => [row.kind, row.data])).toContainEqual(["commented", { commentId: body.id }]);
  });

  it("404s for an unknown task or a task of another company and 400s on a blank body", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    expect((await comment(UNKNOWN_ID, { body: "x" })).res.status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("POST", `/api/v1/companies/${other.id}/tasks/${task.id}/comments`, { body: "x" })).status).toBe(404);
    expect((await comment(task.id, { body: "   " })).res.status).toBe(400);
    expect((await comment(task.id, {})).res.status).toBe(400);
  });
});

describe("PATCH and DELETE .../comments/{id}", () => {
  it("edits the body and stamps edited_at; rejects a blank body, an author field, and an unknown comment", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    const created = (await comment(task.id, { body: "v1" })).body;
    const res = await ctx.request("PATCH", `${base()}/comments/${created.id}`, { body: "v2" });
    expect(res.status).toBe(200);
    const edited = await res.json();
    expect(edited).toMatchObject({ id: created.id, body: "v2", author: created.author });
    expect(typeof edited.editedAt).toBe("string");
    // Both timestamps come from the database's clock, so this compares two readings of one clock rather than one
    // of Postgres against one of this process. It failed twice when they were different clocks, by 7 ms and 14 ms.
    expect(new Date(edited.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(created.updatedAt).getTime());
    expect(new Date(edited.editedAt as string).getTime()).toBeGreaterThanOrEqual(new Date(created.createdAt).getTime());
    expect((await ctx.request("PATCH", `${base()}/comments/${created.id}`, { body: " " })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/comments/${created.id}`, { body: "x", author: null })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/comments/${UNKNOWN_ID}`, { body: "x" })).status).toBe(404);
  });

  it("deletes the comment, keeps the commented activity row, and 404s afterwards and across companies", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    const created = (await comment(task.id, { body: "bye" })).body;
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("DELETE", `/api/v1/companies/${other.id}/comments/${created.id}`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/comments/${created.id}`)).status).toBe(204);
    expect((await ctx.request("DELETE", `${base()}/comments/${created.id}`)).status).toBe(404);
    expect((await ctx.request("PATCH", `${base()}/comments/${created.id}`, { body: "x" })).status).toBe(404);
    const rows = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, task.id)).orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
    expect(rows.map((row) => row.kind)).toEqual(["created", "commented"]);
  });
});

describe("GET .../tasks/{id}/thread", () => {
  it("merges comments and activity ascending and suppresses commented rows", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { status: "in_progress" });
    const first = (await comment(task.id, { body: "Looks good" })).body;
    await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { priority: 1 });
    await comment(task.id, { body: "Ship it" });
    const res = await ctx.request("GET", `${base()}/tasks/${task.id}/thread`);
    expect(res.status).toBe(200);
    const thread = await res.json();
    expect(summarize(thread.items)).toEqual([
      ["activity", "created"],
      ["activity", "status_changed"],
      ["comment", "Looks good"],
      ["activity", "priority_changed"],
      ["comment", "Ship it"],
    ]);
    expect(thread.items[2].comment).toEqual(first);
    expect(thread.items[1].activity).toMatchObject({ taskId: task.id, actor: { kind: "user", id: ctx.operator.id }, data: { before: "todo", after: "in_progress" } });
    expect((await ctx.request("GET", `${base()}/tasks/${UNKNOWN_ID}/thread`)).status).toBe(404);
  });
});

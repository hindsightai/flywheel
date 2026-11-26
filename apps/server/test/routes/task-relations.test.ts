import { asc, eq } from "drizzle-orm";
import { taskActivity, taskRelations } from "@hindsight-os/db";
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

async function relate(taskId: string, body: Record<string, unknown>) {
  const res = await ctx.request("POST", `${base()}/tasks/${taskId}/relations`, body);
  return { res, body: await res.json() };
}

const detail = async (taskId: string) => (await ctx.request("GET", `${base()}/tasks/${taskId}`)).json();

/** Activity rows after the `created` row, as [kind, data] pairs. */
async function activity(taskId: string) {
  const rows = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, taskId)).orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
  return rows.slice(1).map((row) => [row.kind, row.data]);
}

describe("POST .../tasks/{id}/relations", () => {
  it("stores blocks as given, shows it on both tasks, and writes relation_added on each", async () => {
    const a = await createTask(ctx, companyId, { title: "a" });
    const b = await createTask(ctx, companyId, { title: "b" });
    const { res, body: relation } = await relate(a.id, { relatedTaskId: b.id, kind: "blocks" });
    expect(res.status).toBe(201);
    expect(relation).toMatchObject({ companyId, taskId: a.id, relatedTaskId: b.id, kind: "blocks" });
    // The reverse direction is a different relation (b blocks a) and is allowed.
    const reverse = await relate(b.id, { relatedTaskId: a.id, kind: "blocks" });
    expect(reverse.res.status).toBe(201);
    for (const id of [a.id, b.id]) {
      expect((await detail(id)).relations.map((r: { id: string }) => r.id).sort()).toEqual([relation.id, reverse.body.id].sort());
    }
    const data = { relationId: relation.id, kind: "blocks", taskId: a.id, relatedTaskId: b.id };
    const reverseData = { relationId: reverse.body.id, kind: "blocks", taskId: b.id, relatedTaskId: a.id };
    expect(await activity(a.id)).toEqual([["relation_added", data], ["relation_added", reverseData]]);
    expect(await activity(b.id)).toEqual([["relation_added", data], ["relation_added", reverseData]]);
  });

  it("normalizes relates_to and duplicates so the lower id comes first and rejects the pair again from either side", async () => {
    const a = await createTask(ctx, companyId, { title: "a" });
    const b = await createTask(ctx, companyId, { title: "b" });
    const [lo, hi] = [a.id, b.id].sort() as [string, string];
    const { res, body } = await relate(hi, { relatedTaskId: lo, kind: "relates_to" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ taskId: lo, relatedTaskId: hi, kind: "relates_to" });
    expect((await relate(lo, { relatedTaskId: hi, kind: "relates_to" })).res.status).toBe(409);
    expect((await relate(hi, { relatedTaskId: lo, kind: "relates_to" })).res.status).toBe(409);
    const dup = await relate(hi, { relatedTaskId: lo, kind: "duplicates" });
    expect(dup.res.status).toBe(201);
    expect(dup.body).toMatchObject({ taskId: lo, relatedTaskId: hi, kind: "duplicates" });
    const rows = await ctx.db.select().from(taskRelations);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.taskId < row.relatedTaskId)).toBe(true);
  });

  it("rejects a self-relation or unknown kind with 400 and an unknown or foreign task with 404", async () => {
    const a = await createTask(ctx, companyId, { title: "a" });
    const self = await relate(a.id, { relatedTaskId: a.id, kind: "blocks" });
    expect(self.res.status).toBe(400);
    expect(self.body.error.details.fields[0].path).toBe("relatedTaskId");
    expect((await relate(a.id, { relatedTaskId: UNKNOWN_ID, kind: "parent" })).res.status).toBe(400);
    expect((await relate(UNKNOWN_ID, { relatedTaskId: a.id, kind: "blocks" })).res.status).toBe(404);
    const unknown = await relate(a.id, { relatedTaskId: UNKNOWN_ID, kind: "blocks" });
    expect(unknown.res.status).toBe(404);
    expect(unknown.body.error.details.field).toBe("relatedTaskId");
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await createTask(ctx, other.id, { title: "f" });
    expect((await relate(a.id, { relatedTaskId: foreign.id, kind: "relates_to" })).res.status).toBe(404);
    expect(await ctx.db.select().from(taskRelations)).toHaveLength(0);
  });
});

describe("DELETE .../relations/{id}", () => {
  it("removes the relation from both tasks with relation_removed on each, is company-scoped, and 404s afterwards", async () => {
    const a = await createTask(ctx, companyId, { title: "a" });
    const b = await createTask(ctx, companyId, { title: "b" });
    const relation = (await relate(a.id, { relatedTaskId: b.id, kind: "blocks" })).body;
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("DELETE", `/api/v1/companies/${other.id}/relations/${relation.id}`)).status).toBe(404);
    const res = await ctx.request("DELETE", `${base()}/relations/${relation.id}`);
    expect(res.status).toBe(204);
    expect((await detail(a.id)).relations).toEqual([]);
    expect((await detail(b.id)).relations).toEqual([]);
    const data = { relationId: relation.id, kind: "blocks", taskId: a.id, relatedTaskId: b.id };
    expect(await activity(b.id)).toEqual([["relation_added", data], ["relation_removed", data]]);
    expect((await ctx.request("DELETE", `${base()}/relations/${relation.id}`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/relations/nope`)).status).toBe(400);
  });
});

describe("a blocks relation on a task that waits", () => {
  /**
   * The speed check of 2026-11-02, F2. An agent made a task that waits on three others. The relations were added one
   * at a time, and the task's sentence named only the first. The card said "After SPEEDC-4" and left out 5 and 6.
   */
  it("a blocker added to a task that already waits on one restates the sentence with every open blocker", async () => {
    const first = await createTask(ctx, companyId, { title: "first" });
    const second = await createTask(ctx, companyId, { title: "second" });
    const after = await createTask(ctx, companyId, { title: "after" });
    await relate(first.id, { relatedTaskId: after.id, kind: "blocks" });
    await ctx.services.blockers.block(null, { companyId, taskId: after.id, cause: "dependency", params: { agent: "Writer", blocker: first.identifier } });
    await relate(second.id, { relatedTaskId: after.id, kind: "blocks" });
    const reason = (await detail(after.id)).blockedReason;
    expect(reason.code).toBe("dependency");
    expect(reason.params).toEqual({ agent: "Writer", blocker: [first, second].sort((x, y) => x.id.localeCompare(y.id)).map((t) => t.identifier).join(", ") });
  });

  /** 2026-11-19: the Producer moved MYORGA-431 from MYORGA-428 to MYORGA-463, which was already done. MYORGA-431 stayed blocked on MYORGA-428. */
  it("releases the task when its open blocker is swapped for one that is already done", async () => {
    const old = await createTask(ctx, companyId, { title: "old review" });
    const finished = await createTask(ctx, companyId, { title: "new review" });
    const after = await createTask(ctx, companyId, { title: "sign off" });
    await ctx.request("PATCH", `${base()}/tasks/${finished.id}`, { status: "done" });
    const { body: relation } = await relate(old.id, { relatedTaskId: after.id, kind: "blocks" });
    // As admission leaves it: blocked, with the dependency sentence.
    await ctx.request("PATCH", `${base()}/tasks/${after.id}`, { status: "blocked" });
    await ctx.services.blockers.block(null, { companyId, taskId: after.id, cause: "dependency", params: { agent: "Producer", blocker: old.identifier } });
    expect((await detail(after.id)).blockedReason.code).toBe("dependency");

    await ctx.request("DELETE", `${base()}/relations/${relation.id}`);
    // The old blocker is gone and nothing else blocks it yet: the task is free.
    let now = await detail(after.id);
    expect(now.blockedReason).toBeNull();
    expect(now.status).not.toBe("blocked");

    // A blocker that is already done does not block it again.
    await relate(finished.id, { relatedTaskId: after.id, kind: "blocks" });
    now = await detail(after.id);
    expect(now.blockedReason).toBeNull();
    expect(now.status).not.toBe("blocked");
  });
});

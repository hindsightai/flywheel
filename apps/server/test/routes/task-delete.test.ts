import { asc, eq } from "drizzle-orm";
import { documentRevisions, documents, hindsightLinks, newId, taskActivity, taskComments, taskRelations } from "@hindsight-os/db";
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

async function link(entityKind: "task" | "comment" | "document", entityId: string) {
  await ctx.db.insert(hindsightLinks).values({ id: newId(), companyId, entityKind, entityId, bankId: "hos-acme", hindsightKind: "document", hindsightId: `hs-${entityId}` });
}

describe("DELETE .../tasks/{id}", () => {
  it("cascades comments, activity, relations, documents with revisions, and links in one step; children keep their rows with no parent", async () => {
    const doomed = await createTask(ctx, companyId, { title: "Doomed" });
    const child = await createTask(ctx, companyId, { title: "Child", parentTaskId: doomed.id });
    const survivor = await createTask(ctx, companyId, { title: "Survivor" });
    const doomedComment = await (await ctx.request("POST", `${base()}/tasks/${doomed.id}/comments`, { body: "bye" })).json();
    const survivorComment = await (await ctx.request("POST", `${base()}/tasks/${survivor.id}/comments`, { body: "hi" })).json();
    const relation = await (await ctx.request("POST", `${base()}/tasks/${doomed.id}/relations`, { relatedTaskId: survivor.id, kind: "blocks" })).json();
    const doomedDoc = await (await ctx.request("POST", `${base()}/documents`, { ownerKind: "task", ownerId: doomed.id, title: "Script", body: "v1" })).json();
    await ctx.request("PUT", `${base()}/documents/${doomedDoc.id}`, { body: "v2" });
    const survivorDoc = await (await ctx.request("POST", `${base()}/documents`, { ownerKind: "task", ownerId: survivor.id, title: "Notes" })).json();
    await link("task", doomed.id);
    await link("comment", doomedComment.id);
    await link("document", doomedDoc.id);
    await link("task", survivor.id);

    const missionDocId = (await ctx.services.documents.list(companyId, "company", companyId)).find((doc) => doc.key === "mission")?.id;
    const res = await ctx.request("DELETE", `${base()}/tasks/${doomed.id}`);
    expect(res.status).toBe(204);
    expect((await ctx.request("GET", `${base()}/tasks/${doomed.id}`)).status).toBe(404);
    expect((await (await ctx.request("GET", `${base()}/tasks/${child.id}`)).json()).parentTaskId).toBeNull();

    expect((await ctx.db.select().from(taskComments)).map((row) => row.id)).toEqual([survivorComment.id]);
    expect(await ctx.db.select().from(taskRelations)).toHaveLength(0);
    // The organization's mission document is in every organization. Only the task documents count here.
    const taskDocs = (await ctx.db.select().from(documents).where(eq(documents.ownerKind, "task"))).map((row) => row.id);
    expect(taskDocs).toEqual([survivorDoc.id]);
    expect((await ctx.db.select().from(documentRevisions)).map((row) => row.documentId).filter((id) => id !== missionDocId)).toEqual([survivorDoc.id]);
    expect((await ctx.db.select().from(hindsightLinks)).map((row) => row.entityId)).toEqual([survivor.id]);
    expect(await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, doomed.id))).toHaveLength(0);
    // The surviving end of the relation learns about the removal in its own thread.
    const survivorActivity = await ctx.db
      .select()
      .from(taskActivity)
      .where(eq(taskActivity.taskId, survivor.id))
      .orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
    expect(survivorActivity.map((row) => row.kind)).toEqual(["created", "commented", "relation_added", "relation_removed"]);
    expect(survivorActivity[3]?.data).toEqual({ relationId: relation.id, kind: "blocks", taskId: doomed.id, relatedTaskId: survivor.id });
  });

  it("404s for an unknown task or a task of another company and 400s on a malformed id", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    expect((await ctx.request("DELETE", `${base()}/tasks/${UNKNOWN_ID}`)).status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("DELETE", `/api/v1/companies/${other.id}/tasks/${task.id}`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/tasks/nope`)).status).toBe(400);
    expect((await ctx.request("GET", `${base()}/tasks/${task.id}`)).status).toBe(200);
  });

  it("never reuses a deleted identifier", async () => {
    const first = await createTask(ctx, companyId, { title: "first" });
    expect(first.identifier).toBe("ACME-1");
    expect((await ctx.request("DELETE", `${base()}/tasks/${first.id}`)).status).toBe(204);
    expect((await createTask(ctx, companyId, { title: "second" })).identifier).toBe("ACME-2");
  });
});

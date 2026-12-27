import { sql } from "drizzle-orm";
import { newId } from "@hindsightai/db";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { deleteDocument, deleteDocumentsByOwner } from "../../src/repos/documents";
import { deleteTask, updateTask } from "../../src/repos/tasks";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(async () => { await ctx.reset(); });
afterAll(() => ctx.close());

it.each(["single", "owner"])("preserves a pinned first delivery on %s deletion", async mode => {
  const { id } = await createCompany(ctx);
  const doc = await ctx.services.documents.create(id, { ownerKind: "company", ownerId: id, key: "proof", title: "Proof", body: "Original" }, { kind: "user", id: ctx.operator.id });
  await expect(ctx.db.transaction(async tx => {
    // Reproduce the future FK without installing the future schema on this reader.
    await tx.execute(sql`create table flywheel.rollback_pin (revision uuid constraint work_products_first_delivered_revision_id_document_revisions_id_fk references flywheel.document_revisions(id))`);
    await tx.execute(sql`insert into flywheel.rollback_pin values (${doc.currentRevision.id})`);
    if (mode === "single") await deleteDocument(tx, id, doc.id);
    else await deleteDocumentsByOwner(tx, id, "company", id);
  })).rejects.toMatchObject({ code: "conflict" });
  expect((await ctx.services.documents.get(id, doc.id)).currentRevision.body).toBe("Original");
  await ctx.services.documents.remove(id, doc.id);
});

it("keeps a bound child attached when older code changes or deletes its parent", async () => {
  const { id } = await createCompany(ctx);
  const parent = newId(), child = newId();
  await ctx.db.transaction(async tx => {
    await tx.execute(sql`alter table flywheel.tasks add column if not exists return_mode text default 'record'`);
    await tx.execute(sql`insert into flywheel.tasks (id,company_id,identifier,title,parent_task_id,return_mode) values
      (${parent},${id},'QA-1','Parent',null,'record'),(${child},${id},'QA-2','Child',${parent},'parent')`);
    await expect(updateTask(tx,id,child,{parentTaskId:null})).rejects.toMatchObject({code:"conflict"});
    await expect(deleteTask(tx,id,parent)).rejects.toMatchObject({code:"conflict"});
  });
});

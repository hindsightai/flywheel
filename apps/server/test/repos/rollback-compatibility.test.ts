import { deliverableTypes, newId, workProducts } from "@hindsightai/db";
import { createBusinessFunction, createCompany, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { deleteDocument, deleteDocumentsByOwner } from "../../src/repos/documents";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(async () => { await ctx.reset(); });
afterAll(() => ctx.close());

it.each(["single", "owner"])("preserves a pinned first delivery on %s deletion", async mode => {
  const { id } = await createCompany(ctx);
  const doc = await ctx.services.documents.create(id, { ownerKind: "company", ownerId: id, key: "proof", title: "Proof", body: "Original" }, { kind: "user", id: ctx.operator.id });
  const team = await createTeam(ctx, id);
  const fn = await createBusinessFunction(ctx, id, { teamId: team.id, name: "Analysis", slug: "analysis" });
  const typeId = newId();
  await ctx.db.insert(deliverableTypes).values({ id: typeId, companyId: id, businessFunctionId: fn.id, key: "report", label: "Report", fields: [] });
  await expect(ctx.db.transaction(async tx => {
    await tx.insert(workProducts).values({
      id: newId(), typeId, companyId: id, businessFunctionId: fn.id, title: "Report", source: "person",
      firstDeliveredRevisionId: doc.currentRevision.id, firstDeliveredAt: new Date(),
    });
    if (mode === "single") await deleteDocument(tx, id, doc.id);
    else await deleteDocumentsByOwner(tx, id, "company", id);
  })).rejects.toMatchObject({ code: "conflict" });
  expect((await ctx.services.documents.get(id, doc.id)).currentRevision.body).toBe("Original");
  await ctx.services.documents.remove(id, doc.id);
});

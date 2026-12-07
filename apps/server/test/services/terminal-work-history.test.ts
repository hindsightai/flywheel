import { setUpArticleStages } from "../support/article-stages";
import { refreshWorkMemoryWithin } from "../../src/services/work-product-memory";

const t = setUpArticleStages();

it("keeps a stopped work product searchable without a nomination or a lookback", async () => {
  await t.articleStages();
  const { workProduct } = await t.anArticle("How refrigerated trains changed shipping");
  await t.ctx.db.transaction((tx) =>
    t.ctx.services.stageMoves.stopWithin(tx, {
      companyId: t.companyId,
      workProductId: workProduct.id,
      reason: "Private editorial discussion",
      by: t.by(),
      taskId: null,
    }),
  );
  await t.ctx.services.workMemoryDelivery.deliverPending();
  const documents = [...t.ctx.hindsight.documents.values()].flatMap((bank) => [...bank.values()]);
  expect(documents).toHaveLength(1);
  expect(documents[0]?.documentId).toBe(`work_product:${workProduct.id}`);
  expect(documents[0]?.content).toContain(workProduct.title);
  expect(documents[0]?.tags).toContain("outcome:stopped");
  expect(documents[0]?.content).not.toContain("Private editorial discussion");
  await t.ctx.db.transaction((tx) => refreshWorkMemoryWithin(tx, workProduct.id));
  expect(await t.ctx.services.workMemoryDelivery.deliverPending()).toBe(0);
});

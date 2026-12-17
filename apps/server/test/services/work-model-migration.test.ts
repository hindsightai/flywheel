import { setUpArticleStages } from "../support/article-stages";
import { workModelMigration } from "../../src/services/work-model-migration";

const t = setUpArticleStages();
it("rehearses conversion without changing a custom team's history and rejects a stale manifest", async () => {
  await t.articleStages();
  const { workProduct } = await t.anArticle();
  const inspect = () => workModelMigration(t.ctx.db, "rehearsal", t.companyId, "inventory");
  const before = await inspect();
  expect(before.products).toEqual(expect.arrayContaining([expect.objectContaining({
    id: workProduct.id, decision: "no current evidence", observationId: null,
  })]));
  expect(before.manifest).not.toHaveProperty("youtube_publications");
  expect((await workModelMigration(t.ctx.db, "rehearsal", t.companyId, "dry-run")).digest).toBe(before.digest);
  await t.anArticle("Another proposal");
  await expect(workModelMigration(t.ctx.db, "rehearsal", t.companyId, "apply", before.digest)).rejects.toThrow(/changed/i);
  const next = await inspect();
  const applied = await workModelMigration(t.ctx.db, "rehearsal", t.companyId, "apply", next.digest);
  expect(applied.imported).toBe(0);
  expect((await inspect()).digest).toBe(next.digest);
});

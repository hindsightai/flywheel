import { eq } from "drizzle-orm";
import { deliverableTypes } from "@hindsight-os/db";
import type { TestContext } from "../support/harness";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();
let ctx: TestContext, companyId: string, functionId: string, articleTypeId: string;
beforeEach(() => ({ ctx, companyId, functionId, articleTypeId } = t));
const { by, articleStages } = t;

describe("a new work product", () => {
  it("refuses fields the type does not declare", async () => {
    await articleStages();
    await expect(
      ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: articleTypeId, title: "X", fields: { term: "x", colour: "red" }, source: "person", by: by(), task: null, scheduled: null })),
    ).rejects.toThrow("colour is not a field of this type");
  });
});

describe("a type of a team installed while a type could wait for a document", () => {
  it("makes a work product although the stored document is not written", async () => {
    await ctx.db.update(deliverableTypes).set({ needsDocument: "content-strategy" }).where(eq(deliverableTypes.key, "article"));
    const made = await ctx.services.workProducts.create(companyId, { functionId, typeId: articleTypeId, title: "First", fields: { term: "a" } }, { kind: "user", id: ctx.operator.id });
    expect(made.title).toBe("First");
  });
});

/** Part 3, Task 3.6: only a function whose entry has a pilot step holds its work to the pilot. */
describe("a function whose entry has no pilot step", () => {
  it("takes work products from an agent as before", async () => {
    await articleStages();
    const make = (term: string) => ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: articleTypeId, title: `About ${term}`, fields: { term }, source: "agent", by: by(), task: { title: `Write about ${term}`, description: "Write the article." }, scheduled: null }));
    await make("a");
    await make("b");
    const { items } = await ctx.services.workProducts.list(companyId, { functionId, limit: 50 } as never);
    expect(items).toHaveLength(2);
  });
});

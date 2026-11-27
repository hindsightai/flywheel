import { eq } from "drizzle-orm";
import { businessFunctions, deliverableTypes, pipelines } from "@hindsight-os/db";
import type { TestContext } from "../support/harness";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();
let ctx: TestContext, companyId: string, functionId: string, articleTypeId: string, ticketTypeId: string;
beforeEach(() => ({ ctx, companyId, functionId, articleTypeId, ticketTypeId } = t));
const { by, articleStages } = t;

describe("a new work product", () => {
  it("refuses fields the type does not declare", async () => {
    await articleStages();
    await expect(
      ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: articleTypeId, title: "X", fields: { term: "x", colour: "red" }, source: "person", by: by(), task: null, scheduled: null })),
    ).rejects.toThrow("colour is not a field of this type");
  });
});

describe("a type that needs a written document", () => {
  const actor = () => ({ kind: "user" as const, id: ctx.operator.id });

  /** The function gets a pipeline that owns a document, as the install makes it. Revision 1 is the template. */
  async function withDocument(typeKey: string) {
    const pipelineId = (
      await ctx.db
        .insert(pipelines)
        .values({ id: crypto.randomUUID(), companyId, key: "strategy-pipeline", name: "Strategy", description: "", intakeForm: [], businessFunctionId: functionId })
        .returning()
    )[0]!.id;
    await ctx.db.update(businessFunctions).set({ pipelineId }).where(eq(businessFunctions.id, functionId));
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "pipeline", ownerId: pipelineId, key: "content-strategy", title: "Content strategy", body: "# Template", summary: "Started" }, actor());
    await ctx.db.update(deliverableTypes).set({ needsDocument: "content-strategy" }).where(eq(deliverableTypes.key, typeKey));
    return doc.id;
  }
  const create = () => ctx.services.workProducts.create(companyId, { functionId, typeId: articleTypeId, title: "First", fields: { term: "a" } }, actor());

  it("refuses a work product of a type that needs a document until the document is written", async () => {
    const documentId = await withDocument("article");
    await expect(create()).rejects.toMatchObject({ status: 409, message: "Write the Content strategy document first." });
    await ctx.services.documents.revise(companyId, documentId, { body: "# Written by the team", summary: "Written" }, actor());
    const made = await create();
    expect(made.title).toBe("First");
  });

  it("leaves a type with no needsDocument as it was", async () => {
    await withDocument("article");
    const made = await ctx.services.workProducts.create(companyId, { functionId, typeId: ticketTypeId, title: "Free", fields: {} }, actor());
    expect(made.title).toBe("Free");
  });

  it("stores needsDocument when a type is declared with it", async () => {
    const added = await ctx.services.businessFunctions.addDeliverableType(companyId, functionId, { key: "guide", label: "Guide", fields: [], completedBy: null, deliverableMedia: null, maxBytes: null, needsDocument: "content-strategy", isDeliverable: true, resultAfterHours: null }, actor());
    const row = (await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, added.id))).find((type) => type.key === "guide");
    expect(row?.needsDocument).toBe("content-strategy");
  });
});

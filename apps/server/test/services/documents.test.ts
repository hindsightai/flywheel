import { createCompany } from "../support/fixtures";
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

describe("appending to a document", () => {
  it("writes one revision with the text under the old body, and the summary names it", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "answers", title: "Answers", body: "# Answers" }, actor);
    await ctx.db.transaction((tx) => ctx.services.documents.appendWithin(tx, companyId, doc.id, "## Who we compete with\nHindsight.", "Answered: Who we compete with", actor));
    const after = await ctx.services.documents.get(companyId, doc.id);
    expect(after.currentRevision.revisionNumber).toBe(2);
    expect(after.currentRevision.body).toBe("# Answers\n\n## Who we compete with\nHindsight.");
    expect(after.currentRevision.summary).toBe("Answered: Who we compete with");
  });

  it("writes exactly the text when the body is empty, with no blank lines in front", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "answers", title: "Answers", body: "" }, actor);
    await ctx.db.transaction((tx) => ctx.services.documents.appendWithin(tx, companyId, doc.id, "## Who we compete with\nHindsight.", "Answered: Who we compete with", actor));
    const after = await ctx.services.documents.get(companyId, doc.id);
    expect(after.currentRevision.revisionNumber).toBe(2);
    expect(after.currentRevision.body).toBe("## Who we compete with\nHindsight.");
  });
});

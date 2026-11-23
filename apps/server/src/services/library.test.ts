import { createCompany, createTeam } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * Plan Task E1: the team's library, in the HOS database. A search finds a document by the stem of a word, and it
 * finds only the documents of the team it names. The texts here are placeholders about no domain.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let otherTeamId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "library" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId, { name: "One", slug: "one" })).id;
  otherTeamId = (await createTeam(ctx, companyId, { name: "Two", slug: "two" })).id;
});
afterAll(() => ctx.close());

const library = () => ctx.services.library;

describe("the library", () => {
  it("a stemmed match finds the document", async () => {
    await library().write({ companyId, teamId, kind: "research", title: "Notes on widgets", body: "The widget counts went up after the change.", sourceRef: "task:a" });
    const found = await library().search(companyId, teamId, "counting widget", 5);
    expect(found.map((doc) => doc.title)).toEqual(["Notes on widgets"]);
    expect(found[0]!.kind).toBe("research");
    expect(typeof found[0]!.createdAt).toBe("string");
  });

  it("does not find a document of another team", async () => {
    await library().write({ companyId, teamId: otherTeamId, kind: "lookback", title: "Widgets", body: "The widget counts went down.", sourceRef: "task:b" });
    expect(await library().search(companyId, teamId, "widget", 5)).toEqual([]);
    expect((await library().search(companyId, otherTeamId, "widget", 5)).map((doc) => doc.title)).toEqual(["Widgets"]);
  });

  it("a second write from the same source replaces the first", async () => {
    await library().write({ companyId, teamId, kind: "lookback", title: "First", body: "widget", sourceRef: "lookback:x" });
    await library().write({ companyId, teamId, kind: "lookback", title: "Second", body: "widget", sourceRef: "lookback:x" });
    expect((await library().search(companyId, teamId, "widget", 5)).map((doc) => doc.title)).toEqual(["Second"]);
  });

  it("an empty query and a query of stop words find nothing and do not fail", async () => {
    await library().write({ companyId, teamId, kind: "research", title: "Widgets", body: "widget", sourceRef: "task:c" });
    expect(await library().search(companyId, teamId, "", 5)).toEqual([]);
    expect(await library().search(companyId, teamId, "the and of", 5)).toEqual([]);
  });

  it("anyWords finds a document that holds one word of many, and returns at most the limit", async () => {
    for (const n of [1, 2, 3]) await library().write({ companyId, teamId, kind: "research", title: `Widget report ${n}`, body: "widget", sourceRef: `task:${n}` });
    expect(await library().search(companyId, teamId, "widget gadget sprocket", 5)).toEqual([]);
    expect(await library().search(companyId, teamId, "widget gadget sprocket", 2, { anyWords: true })).toHaveLength(2);
  });
});

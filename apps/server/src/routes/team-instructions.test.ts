import type { TeamInstruction, TeamInstructionList } from "@hindsight-os/shared";
import { asAgent, createCompany, createTeam, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * Plan Task B4: the team's instructions. A person lists, adds, edits and removes a line. A line keeps the person's
 * quote, the person and the date. A viewer reads and writes nothing. An agent key writes nothing. The texts are
 * placeholders. They say nothing about how any team works.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "teaminstructions" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => ctx.close());

const path = (team = teamId, company = companyId) => `/api/v1/companies/${company}/teams/${team}/instructions`;
const list = async () => ((await (await ctx.request("GET", path())).json()) as TeamInstructionList).items;
const add = async (text: string) => {
  const res = await ctx.request("POST", path(), { text });
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as TeamInstruction;
};

describe("the team's instructions", () => {
  it("adds a line with the person and the date, and lists the lines oldest first", async () => {
    const first = await add("Line one");
    await add("Line two");
    expect(first).toMatchObject({ teamId, text: "Line one", quote: null, personName: ctx.operator.displayName, link: null });
    expect(Date.parse(first.createdAt)).toBeGreaterThan(Date.now() - 60_000);
    expect((await list()).map((line) => line.text)).toEqual(["Line one", "Line two"]);
  });

  it("edits the text, and keeps the quote and the date", async () => {
    // Task C5 adds a line from a comment, with the person's words as its quote.
    const line = await ctx.services.teamInstructions.add(companyId, teamId, { text: "Line one", quote: "The words of the person" }, ctx.operator.id);
    const res = await ctx.request("PATCH", `${path()}/${line.id}`, { text: "Line one, changed" });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ ...line, text: "Line one, changed" });
  });

  it("removes a line, so no read shows it", async () => {
    const line = await add("Line one");
    expect((await ctx.request("DELETE", `${path()}/${line.id}`)).status).toBe(204);
    expect(await list()).toEqual([]);
    expect(await ctx.services.teamInstructions.activeTexts(companyId, teamId)).toEqual([]);
    expect((await ctx.request("PATCH", `${path()}/${line.id}`, { text: "again" })).status).toBe(404);
  });

  it("refuses an empty line", async () => {
    expect((await ctx.request("POST", path(), { text: " " })).status).toBe(400);
  });

  it("keeps the lines of one team apart from another", async () => {
    const other = (await createTeam(ctx, companyId, { name: "Other", slug: "other" })).id;
    const line = await add("Line one");
    expect(((await (await ctx.request("GET", path(other))).json()) as TeamInstructionList).items).toEqual([]);
    expect((await ctx.request("PATCH", `${path(other)}/${line.id}`, { text: "changed" })).status).toBe(404);
  });

  it("is not found for an unknown team or another organization", async () => {
    expect((await ctx.request("GET", path(UNKNOWN_ID))).status).toBe(404);
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await ctx.request("GET", path(teamId, other))).status).toBe(404);
  });

  it("lets a viewer read and write nothing", async () => {
    const line = await add("Line one");
    vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("viewer");
    expect((await ctx.request("GET", path())).status).toBe(200);
    expect((await ctx.request("POST", path(), { text: "Line two" })).status).toBe(403);
    expect((await ctx.request("PATCH", `${path()}/${line.id}`, { text: "changed" })).status).toBe(403);
    expect((await ctx.request("DELETE", `${path()}/${line.id}`)).status).toBe(403);
    vi.restoreAllMocks();
    expect((await list()).map((row) => row.text)).toEqual(["Line one"]);
  });

  it("lets an agent key write nothing", async () => {
    const agent = (await hireAgent(ctx, companyId, { name: "Writer" })) as { apiKey: { token: string } };
    const res = await ctx.request("POST", path(), { text: "Line one" }, asAgent(agent.apiKey.token));
    expect([401, 403]).toContain(res.status);
    expect(await list()).toEqual([]);
  });
});

import { asAgent, createBusinessFunction, createCompany, createTeam, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Part 5, Task 5.6: what the team learned, on the team page.
 *
 * A person reads the team's models and corrects one in their own words. The correction is kept as
 * `kind:correction` with the model's tags, and the model is refreshed. An agent key reads and corrects nothing.
 */
let ctx: TestContext;
let companyId: string;
let functionId: string;
/** Part A: the bank of the team that owns the function. */
const bankId = "hos-acme-battlecards-team";

beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team" })).id;
  functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Battlecards", slug: "battlecards" })).id;
});
afterAll(() => ctx.close());

const listPath = (company = companyId, fn = functionId) => `/api/v1/companies/${company}/business-functions/${fn}/learned`;
const correctPath = (company = companyId) => `/api/v1/companies/${company}/learned/corrections`;
const trigger = { refreshAfterConsolidation: true };

/** The three kinds of model, as Task 5.5 creates them, each with content. */
async function models() {
  const whatWorks = `what-works-${functionId}`;
  const mem0 = `entity-${functionId}-mem0`;
  const mine = `person-${ctx.operator.id}`;
  await ctx.hindsight.createMentalModel(bankId, { id: whatWorks, name: "What works", sourceQuery: "q", tags: ["fn:battlecards"], maxTokens: 1500, trigger });
  await ctx.hindsight.createMentalModel(bankId, { id: mem0, name: "What we know about Mem0", sourceQuery: "q", tags: ["fn:battlecards", "competitor:mem0"], maxTokens: 1500, trigger });
  await ctx.hindsight.createMentalModel(bankId, { id: mine, name: "What Chris sends back, and why", sourceQuery: "q", tags: [`person:${ctx.operator.id}`], maxTokens: 1500, trigger });
  // Another person's model, and another team's model. Neither belongs on this page for this person.
  await ctx.hindsight.createMentalModel(bankId, { id: `person-${UNKNOWN_ID}`, name: "What Sam sends back, and why", sourceQuery: "q", tags: [`person:${UNKNOWN_ID}`], maxTokens: 1500, trigger });
  await ctx.hindsight.createMentalModel(bankId, { id: "what-works-other", name: "What works", sourceQuery: "q", tags: ["fn:channel"], maxTokens: 1500, trigger });
  ctx.hindsight.setMentalModelContent(bankId, whatWorks, "Cards that name the pricing pass.");
  ctx.hindsight.setMentalModelContent(bankId, mem0, "Mem0 raised its price in October.");
  ctx.hindsight.setMentalModelContent(bankId, mine, "Chris sends back cards with no source.");
  return { whatWorks, mem0, mine };
}

describe("GET .../business-functions/{id}/learned", () => {
  it("lists What works, the entity models and the caller's own model, with content and refresh time", async () => {
    const { whatWorks, mem0, mine } = await models();
    const res = await ctx.request("GET", listPath());
    expect(res.status, await res.clone().text()).toBe(200);
    const { items } = (await res.json()) as { items: Array<{ id: string; name: string; content: string; lastRefreshedAt: string | null }> };
    expect(items.map((m) => m.id)).toEqual([whatWorks, mem0, mine]);
    expect(items[0]).toMatchObject({ name: "What works", content: "Cards that name the pricing pass." });
    expect(items[0]!.lastRefreshedAt).toEqual(expect.any(String));
  });

  it("shows only the template's What works, not refreshed yet, for a new function", async () => {
    const res = await ctx.request("GET", listPath());
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as { items: Array<{ id: string; name: string; content: string; lastRefreshedAt: string | null }> };
    expect(items).toEqual([expect.objectContaining({ id: `what-works-${functionId}`, name: "What works", content: "", lastRefreshedAt: null })]);
  });

  it("refuses an agent key", async () => {
    await models();
    const agent = await hireAgent(ctx, companyId, { name: "Writer" });
    expect((await ctx.request("GET", listPath(), undefined, asAgent(agent.apiKey.token))).status).toBe(403);
  });

  it("is not found in another organization, and for an unknown function", async () => {
    await models();
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await ctx.request("GET", listPath(other))).status).toBe(404);
    expect((await ctx.request("GET", listPath(companyId, UNKNOWN_ID))).status).toBe(404);
  });
});

describe("POST .../learned/corrections", () => {
  it("retains the person's words as kind:correction with the team's and the model's tags, then refreshes the model", async () => {
    const { mem0 } = await models();
    const refreshesBefore = ctx.hindsight.banks.get(bankId)!.models.get(mem0)!.refreshes;
    const res = await ctx.request("POST", correctPath(), { businessFunctionId: functionId, modelId: mem0, text: "Mem0 cut its price again in November." });
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as { documentId: string; modelId: string };
    expect(body.modelId).toBe(mem0);
    expect(body.documentId).toMatch(/^correction:[0-9a-f-]{36}$/);
    const item = ctx.hindsight.retained(bankId).find((i) => i.documentId === body.documentId);
    expect(item).toMatchObject({ content: "Boss (the person) wrote:\nMem0 cut its price again in November.", scopes: [["fn:battlecards"]], metadata: { authority: "person", speaker: "Boss" } });
    expect(item!.tags).toEqual(expect.arrayContaining(["fn:battlecards", "competitor:mem0", "kind:correction"]));
    expect(ctx.hindsight.banks.get(bankId)!.models.get(mem0)!.refreshes).toBe(refreshesBefore + 1);
  });

  it("a second correction is kept beside the first", async () => {
    const { whatWorks } = await models();
    for (const text of ["Name the source.", "Name the date of the price."]) {
      expect((await ctx.request("POST", correctPath(), { businessFunctionId: functionId, modelId: whatWorks, text })).status).toBe(201);
    }
    expect(ctx.hindsight.retained(bankId).filter((i) => i.documentId?.startsWith("correction:"))).toHaveLength(2);
  });

  it("refuses an agent key, and retains nothing", async () => {
    const { whatWorks } = await models();
    const agent = await hireAgent(ctx, companyId, { name: "Writer" });
    expect((await ctx.request("POST", correctPath(), { businessFunctionId: functionId, modelId: whatWorks, text: "Agents write well." }, asAgent(agent.apiKey.token))).status).toBe(403);
    expect(ctx.hindsight.retained(bankId).filter((i) => i.documentId?.startsWith("correction:"))).toHaveLength(0);
  });

  it("is not found in another organization, for another team's model and for another person's model", async () => {
    const { whatWorks } = await models();
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await ctx.request("POST", correctPath(other), { businessFunctionId: functionId, modelId: whatWorks, text: "x" })).status).toBe(404);
    expect((await ctx.request("POST", correctPath(), { businessFunctionId: functionId, modelId: "what-works-other", text: "x" })).status).toBe(404);
    expect((await ctx.request("POST", correctPath(), { businessFunctionId: functionId, modelId: `person-${UNKNOWN_ID}`, text: "x" })).status).toBe(404);
    expect(ctx.hindsight.retained(bankId).filter((i) => i.documentId?.startsWith("correction:"))).toHaveLength(0);
  });

  it("refuses an empty correction", async () => {
    const { whatWorks } = await models();
    expect((await ctx.request("POST", correctPath(), { businessFunctionId: functionId, modelId: whatWorks, text: "   " })).status).toBe(400);
  });
});

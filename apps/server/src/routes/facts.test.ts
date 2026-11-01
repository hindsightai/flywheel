import { MeasureDefine } from "@hindsight-os/shared";
import { asAgent, createBusinessFunction, createCompany, createTeam, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
let functionId: string;
let measureId: string;
let agentKey: Record<string, string>;

beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const team = await createTeam(ctx, companyId);
  functionId = (await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Generated Genius AI", slug: "generated-genius-ai" })).id;
  const measure = await ctx.services.facts.define(
    companyId,
    functionId,
    MeasureDefine.parse({ key: "video-views", name: "Video views", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAtClock: "07:00" }),
  );
  measureId = measure.id;
  const agent = (await hireAgent(ctx, companyId, { role: "general", name: "Publisher" })) as { apiKey: { token: string } };
  agentKey = asAgent(agent.apiKey.token);
});
afterAll(() => ctx.close());

const post = async (body: Record<string, unknown>, headers = agentKey) => {
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/facts`, body, headers);
  return { res, body: (await res.json()) as Record<string, unknown> };
};

const reading = (over: Record<string, unknown> = {}) => ({ measureId, value: 22_140, readAt: "2026-10-28T12:04:00.000Z", ...over });

describe("POST .../facts", () => {
  it("writes the reading, and says when the number was true and who wrote it", async () => {
    const { res, body } = await post(reading());
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      measureId,
      businessFunctionId: functionId,
      value: 22_140,
      readAt: "2026-10-28T12:04:00.000Z",
      source: "agent",
      recordedBy: { kind: "agent" },
      taskId: null,
      sampleSize: null,
    });
  });

  /**
   * The rule the old model had no way to keep.
   *
   * An agent may write a number and may not say a connector read it. The source comes from who wrote the fact,
   * so the tile can say "an agent's word" and show the number as unverified.
   */
  it("gives an agent that posts source connector a row saying agent", async () => {
    const { res, body } = await post(reading({ source: "connector" }));
    expect(res.status).toBe(201);
    expect(body.source).toBe("agent");
  });

  it("keeps two readings of one measure, and neither edits the other", async () => {
    const first = await post(reading({ value: 21_000, readAt: "2026-10-27T12:00:00.000Z" }));
    const second = await post(reading({ value: 22_140, readAt: "2026-10-28T12:00:00.000Z" }));
    expect(first.body.id).not.toBe(second.body.id);
    const stored = await ctx.services.facts.listFacts(companyId, measureId);
    expect(stored.map((fact) => fact.value)).toEqual([22_140, 21_000]);
  });

  /** The gate for P3: nobody types the number into a form. No web form writes a fact. */
  it("refuses the operator, because no web form writes a fact", async () => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/facts`, reading());
    expect(res.status).toBe(401);
    expect(await ctx.services.facts.listFacts(companyId, measureId)).toEqual([]);
  });

  it("refuses a measure this company does not have", async () => {
    const { res, body } = await post(reading({ measureId: UNKNOWN_ID }));
    expect(res.status).toBe(404);
    expect(body).toMatchObject({ error: { details: { field: "measureId" } } });
  });

  it("refuses a reading with no time beside it", async () => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/facts`, { measureId, value: 1 }, agentKey);
    expect(res.status).toBe(400);
  });
});

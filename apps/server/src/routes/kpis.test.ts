import { KpiDefine, MeasureDefine } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
let functionId: string;
let measureId: string;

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
  await ctx.services.kpis.define(companyId, functionId, KpiDefine.parse({ key: "video-views", name: "Video views", measureId, windowDays: 30 }));
});
afterAll(() => ctx.close());

const kpis = async () => {
  const res = await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${functionId}/kpis`);
  return { res, body: (await res.json()) as { items: Array<Record<string, unknown>> } };
};

describe("GET .../business-functions/{id}/kpis", () => {
  it("fills a tile in one request: the name, the unit, what supplies it, and what it reads", async () => {
    await ctx.services.facts.record(companyId, { measureId, taskId: null, value: 22_140, dimensions: {}, sampleSize: null, readAt: new Date().toISOString() }, { kind: "user", id: ctx.operator.id }, "browser");
    const { res, body } = await kpis();
    expect(res.status).toBe(200);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      measureKey: "video-views",
      measureName: "Video views",
      unit: "count",
      from: "YouTube Studio",
      // What is meant to read it, so a tile with no reading says what would fill it without a second request.
      measureSource: "browser",
      kpi: { name: "Video views", windowDays: 30, combine: "latest", target: null, position: 0 },
      reading: { value: 22_140, source: "browser", verified: true, factCount: 1 },
    });
    expect(body.items[0]!.reading).toMatchObject({ readAt: expect.any(String) });
  });

  it("answers null and a count of zero for a number nothing has read", async () => {
    const { res, body } = await kpis();
    expect(res.status).toBe(200);
    // Never zero. The screen says this number has never been read.
    expect(body.items[0]!.reading).toEqual({ value: null, readAt: null, source: null, verified: false, factCount: 0 });
    // The tile still says what would fill it: a page in the browser.
    expect(body.items[0]!.measureSource).toBe("browser");
  });

  it("answers an empty list for a function that reports nothing, and 404 for a company that does not exist", async () => {
    const other = await createBusinessFunction(ctx, companyId, { teamId: (await createTeam(ctx, companyId, { name: "Second", slug: "second" })).id, name: "Keep the site up", slug: "keep-the-site-up" });
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${other.id}/kpis`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [] });
    const missing = await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/business-functions/${functionId}/kpis`);
    expect(missing.status).toBe(404);
  });

  it("names the measures the function reports, and what reads each one", async () => {
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${functionId}/measures`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ items: [{ key: "video-views", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAtClock: "07:00" }] });
  });
});

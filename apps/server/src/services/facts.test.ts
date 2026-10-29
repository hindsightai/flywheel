import { eq } from "drizzle-orm";
import { facts } from "@hindsight-os/db";
import { MeasureDefine, type MeasureDefineInput } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
let functionId: string;
let operator: { kind: "user"; id: string };

beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const team = await createTeam(ctx, companyId);
  functionId = (await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Generated Genius AI", slug: "generated-genius-ai" })).id;
  operator = { kind: "user", id: ctx.operator.id };
});
afterAll(() => ctx.close());

const videoViews = (over: Partial<MeasureDefineInput> = {}): MeasureDefineInput => ({
  key: "video-views",
  name: "Video views",
  unit: "count",
  source: "browser",
  from: "YouTube Studio",
  readAtClock: "07:00",
  timezone: "America/Chicago",
  ...over,
});

/** Through the shape the route parses, so a test gets the defaults a request would get. */
const define = (over: Partial<MeasureDefineInput> = {}) => ctx.services.facts.define(companyId, functionId, MeasureDefine.parse(videoViews(over)));

describe("defining a measure", () => {
  it("keeps the name, the unit, what reads it and the time of day", async () => {
    const measure = await define();
    expect(measure).toMatchObject({
      companyId,
      businessFunctionId: functionId,
      key: "video-views",
      name: "Video views",
      unit: "count",
      source: "browser",
      from: "YouTube Studio",
      readAtClock: "07:00",
      timezone: "America/Chicago",
    });
  });

  it("names each measure once per function", async () => {
    await define();
    await expect(define({ name: "Video views again" })).rejects.toMatchObject({ status: 409 });
  });

  it("refuses a company that does not exist", async () => {
    await expect(ctx.services.facts.define(UNKNOWN_ID, functionId, MeasureDefine.parse(videoViews()))).rejects.toMatchObject({ status: 404 });
  });
});

describe("recording a fact", () => {
  it("keeps the value, the time the number was true and who wrote it", async () => {
    const measure = await define();
    const fact = await ctx.services.facts.record(companyId, { measureId: measure.id, caseId: null, value: 22_140, dimensions: {}, sampleSize: null, readAt: "2026-10-28T12:04:00.000Z" }, operator, "browser");
    expect(fact).toMatchObject({
      measureId: measure.id,
      businessFunctionId: functionId,
      value: 22_140,
      source: "browser",
      readAt: "2026-10-28T12:04:00.000Z",
      recordedBy: { kind: "user", id: ctx.operator.id },
    });
    // `createdAt` is when we wrote it, which is now, and `readAt` is when the number was true.
    expect(new Date(fact.createdAt).getTime()).toBeGreaterThan(new Date(fact.readAt).getTime());
  });

  /** The rule the old model had no way to keep. The server decides the source; the writer only says the number. */
  it("writes the source the server decided and ignores the one in the body", async () => {
    const measure = await define();
    const fact = await ctx.services.facts.record(companyId, { measureId: measure.id, caseId: null, value: 1, dimensions: {}, sampleSize: null, readAt: "2026-10-28T12:00:00.000Z", source: "connector" }, operator, "agent");
    expect(fact.source).toBe("agent");
  });

  it("keeps two readings of one measure, and neither edits the other", async () => {
    const measure = await define();
    const older = await ctx.services.facts.record(companyId, { measureId: measure.id, caseId: null, value: 21_000, dimensions: {}, sampleSize: null, readAt: "2026-10-27T12:00:00.000Z" }, operator, "browser");
    const newer = await ctx.services.facts.record(companyId, { measureId: measure.id, caseId: null, value: 22_140, dimensions: {}, sampleSize: null, readAt: "2026-10-28T12:00:00.000Z" }, operator, "browser");
    const rows = await ctx.db.select().from(facts).where(eq(facts.measureId, measure.id));
    expect(rows).toHaveLength(2);
    expect(await ctx.services.facts.listFacts(companyId, measure.id)).toMatchObject([{ id: newer.id, value: 22_140 }, { id: older.id, value: 21_000 }]);
  });

  it("carries a label and a sample size, which an A/B test needs and nothing else does yet", async () => {
    const measure = await define({ key: "signups", name: "Signups", source: "count", from: "signup rows", readAtClock: null });
    const fact = await ctx.services.facts.record(companyId, { measureId: measure.id, caseId: null, value: 2.8, dimensions: { variant: "B" }, sampleSize: 4_120, readAt: "2026-10-28T12:00:00.000Z" }, operator, "count");
    expect(fact).toMatchObject({ value: 2.8, dimensions: { variant: "B" }, sampleSize: 4_120 });
  });

  it("refuses a measure from another company, naming the field", async () => {
    await expect(
      ctx.services.facts.record(companyId, { measureId: UNKNOWN_ID, caseId: null, value: 1, dimensions: {}, sampleSize: null, readAt: "2026-10-28T12:00:00.000Z" }, operator, "agent"),
    ).rejects.toMatchObject({ status: 404, details: { field: "measureId" } });
  });
});

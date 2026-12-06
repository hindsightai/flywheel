import { eq } from "drizzle-orm";
import { kpis, resultCheckMeasures, tasks, workProducts } from "@hindsight-os/db";
import { MeasureDefine } from "@hindsight-os/shared";
import { aWorkProduct, asAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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
  functionId = (await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Example channel", slug: "example-channel" })).id;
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

const DAY_MS = 24 * 60 * 60 * 1000;
/** A read time `days` days before now, on the whole minute. The server refuses a time in the future. */
const daysAgo = (days: number): string => new Date(Math.floor((Date.now() - days * DAY_MS) / 60_000) * 60_000).toISOString();
const ONE_DAY_AGO = daysAgo(1);
const TWO_DAYS_AGO = daysAgo(2);

const reading = (over: Record<string, unknown> = {}) => ({ measureId, value: 22_140, readAt: ONE_DAY_AGO, ...over });

describe("POST .../facts", () => {
  it("writes the reading, and says when the number was true and who wrote it", async () => {
    const { res, body } = await post(reading());
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      measureId,
      businessFunctionId: functionId,
      value: 22_140,
      readAt: ONE_DAY_AGO,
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
    const first = await post(reading({ value: 21_000, readAt: TWO_DAYS_AGO }));
    const second = await post(reading({ value: 22_140, readAt: ONE_DAY_AGO }));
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

  it("refuses a reading more than five minutes in the future", async () => {
    const { res, body } = await post(reading({ readAt: new Date(Date.now() + 10 * 60_000).toISOString() }));
    expect(res.status).toBe(400);
    expect(body).toMatchObject({ error: { message: "A reading cannot be in the future." } });
  });

  it("refuses a reading with no time beside it", async () => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/facts`, { measureId, value: 1 }, agentKey);
    expect(res.status).toBe(400);
  });

  it("takes 1 and 0 for a yes/no number, and refuses any other value", async () => {
    const indexed = await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "page-in-index", name: "Page in the search index", unit: "yes_no", source: "agent", from: "An agent of the team" }));
    expect((await post(reading({ measureId: indexed.id, value: 1 }))).res.status).toBe(201);
    expect((await post(reading({ measureId: indexed.id, value: 0, readAt: TWO_DAYS_AGO }))).res.status).toBe(201);
    for (const value of [2, 0.5, -1]) {
      const { res, body } = await post(reading({ measureId: indexed.id, value }));
      expect(res.status).toBe(400);
      expect(body).toMatchObject({ error: { message: "Page in the search index is a yes/no number. Give the value 1 for yes or 0 for no." } });
    }
  });
});

/**
 * Part 4: `record_reading`. An agent records a number for one deliverable, by the measure's key.
 *
 * The server copies the deliverable's choices into the fact's dimensions. The agent sends none.
 */
describe("POST /api/v1/agents/me/facts", () => {
  let readerId: string;
  let videoTypeId: string;
  let videoId: string;
  let videoWorkProductId: string;
  let readerKey: Record<string, string>;
  let otherTaskId: string;

  beforeEach(async () => {
    const reader = (await hireAgent(ctx, companyId, { role: "general", name: "Analyst" })) as { id: string; apiKey: { token: string } };
    readerId = reader.id;
    readerKey = asAgent(reader.apiKey.token);
    const team = await createTeam(ctx, companyId, { name: "Channel", slug: "channel", agentIds: [reader.id] });
    const fn = await createBusinessFunction(ctx, companyId, {
      teamId: team.id,
      name: "Channel",
      slug: "channel",
      deliverableTypes: [
        {
          key: "short-video",
          label: "Short video",
          fields: [
            { name: "title", kind: "text", required: true },
            { name: "hook", kind: "text", required: true, choice: true },
            { name: "topic", kind: "text", required: true, choice: true },
            { name: "thumbnail-style", kind: "text", choice: true },
          ],
        },
      ],
    });
    await ctx.services.facts.define(
      companyId,
      fn.id,
      MeasureDefine.parse({ key: "video-views", name: "Video views", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAtClock: "07:00" }),
    );
    const typeId = fn.deliverableTypes[0]!.id;
    videoTypeId = typeId;
    const video = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId, title: "Why the sky is blue", fields: { title: "Why the sky is blue", hook: "A question", topic: "Light" }, task: {} });
    videoId = video.task!.id;
    videoWorkProductId = video.workProduct.id;
    // The first describe's function belongs to another team. A task of it is not this agent's work.
    otherTaskId = ((await createTask(ctx, companyId, { title: "Another team's work", businessFunctionId: functionId })) as { id: string }).id;
  });

  const record = async (body: Record<string, unknown>, headers = readerKey) => {
    const res = await ctx.request("POST", "/api/v1/agents/me/facts", body, headers);
    return { res, body: (await res.json()) as Record<string, unknown> };
  };

  it("persists a partial check, permits retry and accepts the eventual measured fact", async () => {
    const first = await record({ measureKey: "video-views", value: 0, taskId: videoId, readAt: ONE_DAY_AGO });
    const expected = { measureId: String(first.body.measureId), businessFunctionId: String(first.body.businessFunctionId), companyId, taskId: videoId };
    await ctx.db.update(tasks).set({ resultOfWorkProductId: videoWorkProductId, assigneeKind: "agent", assigneeId: readerId }).where(eq(tasks.id, videoId));
    await ctx.db.insert(resultCheckMeasures).values(expected);
    const report = (outcome: object) => ctx.request("POST", "/api/v1/agents/me/result-checks", { taskId: videoId, measureKey: "video-views", ...outcome }, readerKey);
    const missed = { status: "source_unavailable", reason: "Studio is signed out." };
    expect((await report(missed)).status).toBe(200);
    const [before] = await ctx.db.select().from(resultCheckMeasures);
    expect((await report(missed)).status).toBe(200);
    expect(await ctx.db.select().from(resultCheckMeasures)).toEqual([before]);
    expect((await report({ status: "recorded", factId: first.body.id })).status).toBe(200);
    expect((await report(missed)).status).toBe(409);
    expect(await ctx.db.select().from(resultCheckMeasures)).toMatchObject([{ status: "recorded", factId: first.body.id }]);
  });

  it("rejects a day-30 lifetime observation for a scheduled day-seven check", async () => {
    const observed = await record({ measureKey: "video-views", value: 5000, workProductId: videoWorkProductId, readAt: ONE_DAY_AGO });
    const measureId = String(observed.body.measureId);
    const sentAt = new Date(Date.parse(ONE_DAY_AGO) - 30 * DAY_MS);
    await ctx.db.update(workProducts).set({ sentOutAt: sentAt }).where(eq(workProducts.id, videoWorkProductId));
    await ctx.db.update(kpis).set({ calculation: { kind: "checkpoint_median", checkpointHours: 168, toleranceHours: 24, timezone: "UTC", unit: "count" } }).where(eq(kpis.measureId,measureId));
    await ctx.db.update(tasks).set({ resultOfWorkProductId: videoWorkProductId, resultOffsetHours: 168, startsAt: new Date(+sentAt + 7 * DAY_MS), assigneeKind: "agent", assigneeId: readerId }).where(eq(tasks.id, videoId));
    await ctx.db.insert(resultCheckMeasures).values({ companyId, businessFunctionId: String(observed.body.businessFunctionId), taskId: videoId, measureId });
    const report = (factId: unknown) => ctx.request("POST", "/api/v1/agents/me/result-checks", { taskId: videoId, measureKey: "video-views", status: "recorded", factId }, readerKey);
    expect((await report(observed.body.id)).status).toBe(400);
    const within = await record({ measureKey: "video-views", value: 4000, workProductId: videoWorkProductId, readAt: new Date(+sentAt + 7.5 * DAY_MS).toISOString() });
    expect((await report(within.body.id)).status).toBe(200);
  });

  it("requires team membership for work-product writes through the compatible company route", async () => {
    const saved = await record({ measureKey: "video-views", value: 1, workProductId: videoWorkProductId, readAt: TWO_DAYS_AGO });
    const response = await ctx.request("POST", `/api/v1/companies/${companyId}/facts`, {
      measureId: saved.body.measureId, workProductId: videoWorkProductId, value: 2, readAt: ONE_DAY_AGO,
    }, agentKey);
    expect(response.status).toBe(403);
  });

  it("rejects a generic fact linking a task to another subject in the same function", async () => {
    const saved = await record({ measureKey: "video-views", value: 1, workProductId: videoWorkProductId, readAt: TWO_DAYS_AGO });
    const other = await aWorkProduct(ctx, companyId, { functionId: String(saved.body.businessFunctionId), typeId: videoTypeId, title: "Another subject", fields: { title: "Example", hook: "Example", topic: "Example" } });
    const response = await ctx.request("POST", `/api/v1/companies/${companyId}/facts`, {
      measureId: saved.body.measureId, taskId: videoId, workProductId: other.workProduct.id, value: 2, readAt: ONE_DAY_AGO,
    }, readerKey);
    expect(response.status).toBe(400);
  });

  it("records 1,200 views for a video, with the video's choices as dimensions", async () => {
    const { res, body } = await record({ measureKey: "video-views", value: 1200, taskId: videoId, readAt: TWO_DAYS_AGO });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ taskId: videoId, value: 1200, source: "agent", readAt: TWO_DAYS_AGO, recordedBy: { kind: "agent" } });
    // The empty thumbnail style is left out. The title is not a choice.
    expect(body.dimensions).toEqual({ hook: "A question", topic: "Light" });
  });

  it("refuses a second reading of the same video and number at the same time", async () => {
    const reading = { measureKey: "video-views", value: 1200, taskId: videoId, readAt: TWO_DAYS_AGO };
    expect((await record(reading)).res.status).toBe(201);
    const again = await record({ ...reading, value: 1300 });
    expect(again.res.status).toBe(409);
    expect(again.body).toMatchObject({ error: { message: "That reading is already recorded." } });
    // A later read time is a new reading.
    expect((await record({ ...reading, readAt: ONE_DAY_AGO })).res.status).toBe(201);
  });

  /** Migration 0045: the reading is once per work product. A second task of the same video cannot count it again. */
  it("refuses the same reading of the video from another task of the video", async () => {
    expect((await record({ measureKey: "video-views", value: 1200, taskId: videoId, readAt: TWO_DAYS_AGO })).res.status).toBe(201);
    const second = (await createTask(ctx, companyId, { title: "Read the views again", workProductId: videoWorkProductId })) as { id: string };
    const again = await record({ measureKey: "video-views", value: 1200, taskId: second.id, readAt: TWO_DAYS_AGO });
    expect(again.res.status).toBe(409);
  });

  it("refuses a task of another business function", async () => {
    const { res, body } = await record({ measureKey: "video-views", value: 1200, taskId: otherTaskId, readAt: TWO_DAYS_AGO });
    expect(res.status).toBe(400);
    expect(body).toMatchObject({ error: { message: "That task belongs to another business function.", details: { field: "taskId" } } });
  });

  it("records a number for the whole function with no task and no dimensions", async () => {
    const { res, body } = await record({ measureKey: "video-views", value: 50_000, readAt: TWO_DAYS_AGO });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ taskId: null, dimensions: {} });
  });

  it("refuses a measure key the function does not report", async () => {
    const { res, body } = await record({ measureKey: "subscribers", value: 1, taskId: videoId, readAt: TWO_DAYS_AGO });
    expect(res.status).toBe(404);
    expect(body).toMatchObject({ error: { details: { field: "measureKey" } } });
  });

  it("refuses a reading more than five minutes in the future", async () => {
    const { res, body } = await record({ measureKey: "video-views", value: 1, readAt: new Date(Date.now() + 10 * 60_000).toISOString() });
    expect(res.status).toBe(400);
    expect(body).toMatchObject({ error: { message: "A reading cannot be in the future.", details: { field: "readAt" } } });
    // A clock one minute fast is not refused.
    expect((await record({ measureKey: "video-views", value: 1, readAt: new Date(Date.now() + 60_000).toISOString() })).res.status).toBe(201);
  });

  it("refuses a reading more than 400 days old", async () => {
    const { res, body } = await record({ measureKey: "video-views", value: 1, readAt: daysAgo(401) });
    expect(res.status).toBe(400);
    expect(body).toMatchObject({ error: { details: { field: "readAt" } } });
  });

  it("refuses a reading on a task from an agent on no team", async () => {
    // The Publisher is on no team.
    const { res, body } = await record({ measureKey: "video-views", value: 1200, taskId: otherTaskId, readAt: ONE_DAY_AGO }, agentKey);
    expect(res.status).toBe(403);
    expect(body).toMatchObject({ error: { message: "Join a team before you record a reading on its work." } });
  });

  it("refuses the operator", async () => {
    const res = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "video-views", value: 1, readAt: TWO_DAYS_AGO });
    expect(res.status).toBe(401);
  });
});

import { MeasureDefine } from "@hindsight-os/shared";
import { eq } from "drizzle-orm";
import { measures } from "@hindsight-os/db";
import { asAgent, createBusinessFunction, createTask, createCompany, createTeam, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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
  functionId = (await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Example channel", slug: "example-channel" })).id;
  const measure = await ctx.services.facts.define(
    companyId,
    functionId,
    MeasureDefine.parse({ key: "video-views", name: "Video views", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAtClock: "07:00" }),
  );
  // Declaring the measure makes its KPI: latest over thirty days.
  measureId = measure.id;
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

/**
 * Part 6, Task 6.2: a team from nothing, its lead's key, and an agent that is not the lead.
 *
 * The lead is the one agent the entry hires. The other agent is hired by hand and leads no team.
 */
async function aTeamFromNothing(ctx: TestContext, companyId: string) {
  const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "From nothing", variables: {}, want: "Sort the mail each morning.", harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
  const leadId = made.agentIds[0]!;
  const lead = asAgent((await ctx.services.keys.issueForAgent(companyId, leadId, "test", "standing")).token);
  const other = (await hireAgent(ctx, companyId, { role: "general", name: "Not the lead" })) as { id: string; apiKey: { token: string } };
  return { made, leadId, lead, otherId: other.id, other: asAgent(other.apiKey.token) };
}

describe("the lead of a team declares a measure", () => {
  const declare = (businessFunctionId: string, body: Record<string, unknown>, headers?: Record<string, string>) =>
    ctx.request("POST", `/api/v1/companies/${companyId}/business-functions/${businessFunctionId}/measures`, body, headers);
  const views = { key: "summaries-read", name: "Summaries read", source: "agent", from: "An agent of the team", reason: "The person wants to know who reads them." };

  it("answers 201 for the lead, keeps the reason, and the function reports the number", async () => {
    const { made, leadId, lead } = await aTeamFromNothing(ctx, companyId);
    const res = await declare(made.businessFunctionId, views, lead);
    expect(res.status).toBe(201);
    const measure = await res.json();
    expect(measure).toMatchObject({ key: "summaries-read", name: "Summaries read", source: "agent" });
    const [row] = await ctx.db.select().from(measures).where(eq(measures.id, measure.id));
    expect(row).toMatchObject({ reason: "The person wants to know who reads them.", createdByKind: "agent", createdById: leadId });
    expect((await ctx.services.facts.listMeasures(companyId, made.businessFunctionId)).map((item) => item.key)).toEqual(["summaries-read"]);
  });

  it("answers 403 for an agent that does not lead the function's team, and 400 for the lead with no reason", async () => {
    const { made, lead, other } = await aTeamFromNothing(ctx, companyId);
    const refused = await declare(made.businessFunctionId, views, other);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.message).toBe("Only the team lead shapes the team's work.");
    const { reason: _reason, ...withoutReason } = views;
    expect((await declare(made.businessFunctionId, withoutReason, lead)).status).toBe(400);
    expect(await ctx.services.facts.listMeasures(companyId, made.businessFunctionId)).toEqual([]);
  });

  it("refuses a browser number with no page, and a key the function already reports", async () => {
    const { made, lead } = await aTeamFromNothing(ctx, companyId);
    expect((await declare(made.businessFunctionId, { ...views, source: "browser" }, lead)).status).toBe(400);
    expect((await declare(made.businessFunctionId, views, lead)).status).toBe(201);
    expect((await declare(made.businessFunctionId, views, lead)).status).toBe(409);
  });
});

describe("a team from nothing declares a number and sets its target", () => {
  it("declares a measure, which makes its KPI, then records a reading and sets the target", async () => {
    const { made, leadId, lead } = await aTeamFromNothing(ctx, companyId);
    const fn = made.businessFunctionId;
    const declared = await ctx.request("POST", `/api/v1/companies/${companyId}/business-functions/${fn}/measures`, { key: "clicks-from-search", name: "Clicks from search", source: "agent", from: "An agent of the team", reason: "The plan reads clicks." }, lead);
    expect(declared.status).toBe(201);
    const measure = await declared.json();
    const tiles = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${fn}/kpis`)).json()) as { items: Array<Record<string, unknown>> };
    expect(tiles.items).toHaveLength(1);
    expect(tiles.items[0]).toMatchObject({ measureKey: "clicks-from-search", kpi: { name: "Clicks from search", windowDays: 30, combine: "latest", target: null, position: 0 } });
    await ctx.services.facts.record(companyId, { measureId: measure.id, taskId: null, value: 631, dimensions: {}, sampleSize: null, readAt: new Date(Date.now() - 86_400_000).toISOString() }, { kind: "agent", id: leadId }, "agent");
    const set = await ctx.request("POST", "/api/v1/agents/me/kpi-targets", { businessFunctionId: fn, measureKey: "clicks-from-search", target: 1000, targetBy: "2027-02-01", reason: "Up from 631 a week" }, lead);
    expect(set.status).toBe(200);
    expect((await set.json()).kpi).toMatchObject({ key: "clicks-from-search", target: 1000, baseline: 631 });
  });
});

describe("POST /api/v1/agents/me/kpi-targets", () => {
  const setTarget = (body: Record<string, unknown>, headers: Record<string, string>) => ctx.request("POST", "/api/v1/agents/me/kpi-targets", body, headers);

  /** A team from nothing with one number, "clicks-from-search", its KPI, and a reading of it on a given day. */
  async function withClicks(read: { value: number; readAt: string; taskId?: string } | null, timezone = "UTC") {
    const team = await aTeamFromNothing(ctx, companyId);
    const measure = await ctx.services.facts.define(
      companyId,
      team.made.businessFunctionId,
      MeasureDefine.parse({ key: "clicks-from-search", name: "Clicks from search", source: "agent", from: "An agent of the team", timezone }),
    );
    if (read) await ctx.services.facts.record(companyId, { measureId: measure.id, taskId: read.taskId ?? null, value: read.value, dimensions: {}, sampleSize: null, readAt: read.readAt }, { kind: "agent", id: team.leadId }, "agent");
    return { ...team, measureId: measure.id };
  }
  const target = (businessFunctionId: string, extra: Record<string, unknown> = {}) => ({
    businessFunctionId,
    measureKey: "clicks-from-search",
    target: 1000,
    targetBy: "2027-02-01",
    reason: "Up from 631 a week",
    ...extra,
  });
  const yesterday = () => new Date(Date.now() - 86_400_000).toISOString();

  it("the lead sets the target, the start value and the day", async () => {
    const { made, lead } = await withClicks({ value: 631, readAt: yesterday() });
    const res = await setTarget(target(made.businessFunctionId), lead);
    expect(res.status).toBe(200);
    expect((await res.json()).kpi).toMatchObject({ key: "clicks-from-search", target: 1000, targetBy: "2027-02-01", baseline: 631 });
  });

  it("takes the start value from the newest reading when none is given", async () => {
    const readAt = yesterday();
    const { made, lead } = await withClicks({ value: 631, readAt });
    const body = (await (await setTarget(target(made.businessFunctionId), lead)).json()) as { kpi: { baseline: number; baselineAt: string } };
    expect(body.kpi.baseline).toBe(631);
    expect(body.kpi.baselineAt).toBe(readAt.slice(0, 10));
  });

  it("refuses a start value read only for one work product", async () => {
    const { made, lead, measureId: id, leadId } = await withClicks(null);
    await ctx.services.facts.record(companyId, { measureId: id, taskId: null, value: 5, dimensions: { variant: "B" }, sampleSize: null, readAt: yesterday() }, { kind: "agent", id: leadId }, "agent");
    const res = await setTarget(target(made.businessFunctionId), lead);
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe("Read the number before you set a target.");
  });

  it("takes a reading recorded on a task, when it names no work product", async () => {
    const task = (await createTask(ctx, companyId, { title: "Read search performance" })) as { id: string };
    const { made, lead } = await withClicks({ value: 640, readAt: yesterday(), taskId: task.id });
    const res = await setTarget(target(made.businessFunctionId), lead);
    expect(res.status).toBe(200);
    expect((await res.json()).kpi).toMatchObject({ baseline: 640 });
  });

  it("names the day in the measure's time zone", async () => {
    const utcDay = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const { made, lead } = await withClicks({ value: 631, readAt: `${utcDay}T23:30:00.000Z` }, "Pacific/Auckland");
    const body = (await (await setTarget(target(made.businessFunctionId), lead)).json()) as { kpi: { baselineAt: string } };
    const next = new Date(`${utcDay}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    expect(body.kpi.baselineAt).toBe(next.toISOString().slice(0, 10));
  });

  it("refuses a day on or before the day the start value was read", async () => {
    const { made, lead } = await withClicks({ value: 631, readAt: yesterday() });
    const res = await setTarget(target(made.businessFunctionId, { targetBy: yesterday().slice(0, 10) }), lead);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Choose a day after the start value was read.");
  });

  it("refuses an agent that is not the lead", async () => {
    const { made, other } = await withClicks({ value: 631, readAt: yesterday() });
    const res = await setTarget(target(made.businessFunctionId), other);
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Only the team lead shapes the team's work.");
  });

  it("refuses a target when the function has no reading of the number", async () => {
    const { made, lead } = await withClicks(null);
    const res = await setTarget(target(made.businessFunctionId), lead);
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toBe("Read the number before you set a target.");
  });

  it("answers 404 for a number the function does not report", async () => {
    const { made, lead } = await withClicks({ value: 631, readAt: yesterday() });
    const res = await setTarget(target(made.businessFunctionId, { measureKey: "no-such-number" }), lead);
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("This function does not report that number.");
  });

  it("answers 400 for a day that is not a date", async () => {
    const { made, lead } = await withClicks({ value: 631, readAt: yesterday() });
    expect((await setTarget(target(made.businessFunctionId, { targetBy: "next spring" }), lead)).status).toBe(400);
  });
});

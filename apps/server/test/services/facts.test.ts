import { eq } from "drizzle-orm";
import { facts, newId, workProductActivity, workProducts } from "@hindsightai/db";
import { MeasureDefine, TaskCreate, TaskPatch, type MeasureDefineInput } from "@hindsightai/shared";
import { aWorkProduct, createBusinessFunction, createCompany, createTeam, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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
  functionId = (await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Example channel", slug: "example-channel" })).id;
  operator = { kind: "user", id: ctx.operator.id };
});
afterAll(() => ctx.close());

const videoViews = (over: Partial<MeasureDefineInput> = {}): MeasureDefineInput => ({
  key: "video-views",
  name: "Video views",
  unit: "count",
  source: "browser",
  from: "YouTube Studio",
  origin: "https://studio.youtube.com",
  readAtClock: "07:00",
  timezone: "America/Chicago",
  ...over,
});

/** Through the shape the route parses, so a test gets the defaults a request would get. */
const define = (over: Partial<MeasureDefineInput> = {}) => ctx.services.facts.define(companyId, functionId, MeasureDefine.parse(videoViews(over)));

/** One task of a function, for the counts that leave it out. */
const taskIn = (title: string, work: { businessFunctionId?: string }) => TaskCreate.parse({ title, ...work });

/** One work product of a type. Its type has no stages here, so it opens no task. */
const aCard = async (functionId: string, typeId: string, title: string) => (await aWorkProduct(ctx, companyId, { functionId, typeId, title })).workProduct;

/**
 * The work product went out. The moves that send one out are tested in `work-products.test.ts`, so the counts here
 * write the row. `days` puts the create that many days before the send-out.
 */
async function sendOut(id: string, days = 0) {
  const sentOutAt = new Date();
  await ctx.db.update(workProducts).set({ sentOutAt, createdAt: new Date(sentOutAt.getTime() - days * 86_400_000) }).where(eq(workProducts.id, id));
}

/** A change asked: the work product went back a stage once. */
const sendBack = (id: string) => ctx.db.insert(workProductActivity).values({ id: newId(), companyId, workProductId: id, kind: "sent_back", note: "Name the price." });

/** A function with one deliverable type, and the type's id. */
async function aFunctionWithADeliverable(key: string, label: string) {
  const team = await createTeam(ctx, companyId, { name: `Team ${key}`, slug: `team-${key}` });
  const made = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: `Make ${label}`, slug: `make-${key}`, deliverableTypes: [{ key, label }] });
  return { functionId: made.id, typeId: made.deliverableTypes[0]!.id };
}

const markDone = (taskId: string, actor: { kind: "user"; id: string }) => ctx.services.tasks.patch(companyId, taskId, TaskPatch.parse({ status: "done" }), actor);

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
      origin: "https://studio.youtube.com",
      readAtClock: "07:00",
      timezone: "America/Chicago",
    });
  });

  /**
   * What keeps `browser` provable.
   *
   * The server grants `browser` by comparing the page the measure names to the origin the agent's browser is
   * on. A measure that declares `browser` and names no page could never be checked, so three places refuse
   * it: the shape, this service, and the table's own check.
   */
  it("refuses a number read in the browser that names no page", async () => {
    expect(MeasureDefine.safeParse(videoViews({ origin: null })).success).toBe(false);
    await expect(
      ctx.services.facts.define(companyId, functionId, { ...MeasureDefine.parse(videoViews()), origin: null }),
    ).rejects.toMatchObject({ status: 400, details: { field: "origin" } });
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
    const fact = await ctx.services.facts.record(companyId, { measureId: measure.id, taskId: null, value: 22_140, dimensions: {}, sampleSize: null, readAt: "2026-10-28T12:04:00.000Z" }, operator, "browser");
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
    const fact = await ctx.services.facts.record(companyId, { measureId: measure.id, taskId: null, value: 1, dimensions: {}, sampleSize: null, readAt: "2026-10-28T12:00:00.000Z", source: "connector" }, operator, "agent");
    expect(fact.source).toBe("agent");
  });

  it("keeps two readings of one measure, and neither edits the other", async () => {
    const measure = await define();
    const older = await ctx.services.facts.record(companyId, { measureId: measure.id, taskId: null, value: 21_000, dimensions: {}, sampleSize: null, readAt: "2026-10-27T12:00:00.000Z" }, operator, "browser");
    const newer = await ctx.services.facts.record(companyId, { measureId: measure.id, taskId: null, value: 22_140, dimensions: {}, sampleSize: null, readAt: "2026-10-28T12:00:00.000Z" }, operator, "browser");
    const rows = await ctx.db.select().from(facts).where(eq(facts.measureId, measure.id));
    expect(rows).toHaveLength(2);
    expect(await ctx.services.facts.listFacts(companyId, measure.id)).toMatchObject([{ id: newer.id, value: 22_140 }, { id: older.id, value: 21_000 }]);
  });

  it("carries a label and a sample size, which an A/B test needs and nothing else does yet", async () => {
    const measure = await define({ key: "signups", name: "Signups", source: "count", from: "signup rows", origin: null, readAtClock: null });
    const fact = await ctx.services.facts.record(companyId, { measureId: measure.id, taskId: null, value: 2.8, dimensions: { variant: "B" }, sampleSize: 4_120, readAt: "2026-10-28T12:00:00.000Z" }, operator, "count");
    expect(fact).toMatchObject({ value: 2.8, dimensions: { variant: "B" }, sampleSize: 4_120 });
  });

  it("counts our own rows and says a count read it", async () => {
    const shorts = await aFunctionWithADeliverable("short", "Short");
    const measure = await ctx.services.facts.define(
      companyId,
      shorts.functionId,
      MeasureDefine.parse({ sourceBinding: { capability: "deliverables_sent" }, key: "work-items-resolved", name: "Work items resolved", unit: "count", source: "count", from: "our own work items", origin: null, readAtClock: null }),
    );
    const first = await aCard(shorts.functionId, shorts.typeId, "The Tuesday short");
    await aCard(shorts.functionId, shorts.typeId, "The Wednesday short");
    await sendOut(first.id);
    const fact = await ctx.services.facts.recount(companyId, measure.id);
    // One of the two work products went out, and nobody is behind the number: the server counted it.
    expect(fact).toMatchObject({ measureId: measure.id, value: 1, source: "count", recordedBy: null });
  });

  /**
   * A function counts only the work products of a type it sends out.
   *
   * Setup questions are done tasks of the function. They are not battlecards, so they do not count.
   */
  it("counts only the work products of a deliverable type that went out", async () => {
    const team = await createTeam(ctx, companyId, { name: "Sales", slug: "sales" });
    const watching = await createBusinessFunction(ctx, companyId, {
      teamId: team.id,
      name: "Watch competitors",
      slug: "watch-competitors",
      deliverableTypes: [{ key: "battlecard", label: "Battlecard" }],
    });
    const battlecard = watching.deliverableTypes[0]!.id;
    const measure = await ctx.services.facts.define(
      companyId,
      watching.id,
      MeasureDefine.parse({ sourceBinding: { capability: "deliverables_sent" }, key: "battlecards-published", name: "Battlecards published", unit: "count", source: "count", from: "our own work items", origin: null, readAtClock: null }),
    );
    for (const title of ["Which competitors?", "Where do the cards go?"]) {
      const question = await ctx.services.tasks.create(companyId, taskIn(title, { businessFunctionId: watching.id }), operator);
      await markDone(question.id, operator);
    }
    for (const title of ["Umbrella", "Acme", "Globex"]) await sendOut((await aCard(watching.id, battlecard, title)).id);
    // A battlecard still open is not counted.
    await aCard(watching.id, battlecard, "Initech");
    expect(await ctx.services.facts.recount(companyId, measure.id)).toMatchObject({ value: 3, source: "count" });
  });

  /**
   * The share of the type's sent-out work products that went out with no change asked.
   *
   * Three cards are out. One went out at once. One was sent back for a change and then went out. One went back and
   * still waits, so it is not in the share. One of the two that went out had no change asked: the share is half.
   * The old "no human touch" key reads the same count, so a function picked before the rename still counts.
   */
  it("counts the share of sent-out work products that went out with no change asked", async () => {
    const team = await createTeam(ctx, companyId, { name: "Sales", slug: "sales" });
    const watching = await createBusinessFunction(ctx, companyId, {
      teamId: team.id,
      name: "Watch competitors",
      slug: "watch-competitors",
      deliverableTypes: [{ key: "battlecard", label: "Battlecard" }],
    });
    const battlecard = watching.deliverableTypes[0]!.id;
    const share = (key: string, name: string) =>
      ctx.services.facts.define(companyId, watching.id, MeasureDefine.parse({ sourceBinding: { capability: "approved_without_change" }, key, name, unit: "percent", source: "count", from: "battlecard rows", origin: null, readAtClock: null }));
    const renamed = await share("battlecards-approved-with-no-change", "Battlecards approved with no change");
    const old = await share("battlecards-published-with-no-human-touch", "Battlecards published with no human touch");
    const clean = await aCard(watching.id, battlecard, "Initech");
    const changed = await aCard(watching.id, battlecard, "Acme");
    const waiting = await aCard(watching.id, battlecard, "Globex");
    await sendOut(clean.id);
    await sendBack(changed.id);
    await sendOut(changed.id);
    await sendBack(waiting.id);
    expect(await ctx.services.facts.recount(companyId, renamed.id)).toMatchObject({ value: 50, source: "count", recordedBy: null });
    expect(await ctx.services.facts.recount(companyId, old.id)).toMatchObject({ value: 50, source: "count" });
  });

  /**
   * The median days from creating a work product to sending it out. One deal that took a month leaves it where it is.
   *
   * The dates are written straight onto the rows, because the service stamps both of them with the clock and a
   * test cannot wait two days.
   */
  it("counts the median days from creating a work product to sending it out", async () => {
    const invoices = await aFunctionWithADeliverable("invoice", "Invoice");
    const measure = await ctx.services.facts.define(
      companyId,
      invoices.functionId,
      MeasureDefine.parse({ sourceBinding: { capability: "median_days_to_delivery" }, key: "days-from-close-to-cash", name: "Days from close to cash", unit: "count", source: "count", from: "deal rows", origin: null, readAtClock: null }),
    );
    for (const [index, days] of [2, 10, 30].entries()) await sendOut((await aCard(invoices.functionId, invoices.typeId, `Invoice 204${index}`)).id, days);
    // A work product still open has no send-out, so it is not in the median.
    await aCard(invoices.functionId, invoices.typeId, "Invoice 2049");
    expect(await ctx.services.facts.recount(companyId, measure.id)).toMatchObject({ value: 10, source: "count" });
  });

  /** Never a zero. A zero reads as "nothing happened" when the truth is "nobody counted". */
  it("refuses a recount of a measure it has no count for, with a sentence", async () => {
    const measure = await define({ key: "amount-outstanding", name: "Amount outstanding", source: "count", from: "deal rows", origin: null, readAtClock: null });
    await expect(ctx.services.facts.recount(companyId, measure.id)).rejects.toMatchObject({
      status: 400,
      message: "This server has no count for amount-outstanding, so there is no number to write",
    });
    expect(await ctx.services.facts.listFacts(companyId, measure.id)).toEqual([]);
  });

  it("refuses a recount of a number that is read on a page", async () => {
    const measure = await define();
    await expect(ctx.services.facts.recount(companyId, measure.id)).rejects.toMatchObject({
      status: 400,
      message: "Video views is read from YouTube Studio, so this server does not count it",
    });
  });

  it("refuses a measure from another company, naming the field", async () => {
    await expect(
      ctx.services.facts.record(companyId, { measureId: UNKNOWN_ID, taskId: null, value: 1, dimensions: {}, sampleSize: null, readAt: "2026-10-28T12:00:00.000Z" }, operator, "agent"),
    ).rejects.toMatchObject({ status: 404, details: { field: "measureId" } });
  });
});

/**
 * Work that went out before a move recounted has no count reading. The boot counts each count measure once.
 * A second boot on the same day with no change writes nothing. A number read on a page is left alone.
 */
describe("the recount at boot", () => {
  it("writes a reading for each count measure, once a day, and leaves a page number alone", async () => {
    const team = await createTeam(ctx, companyId, { name: "Sales", slug: "sales" });
    const watching = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Watch competitors", slug: "watch-competitors", deliverableTypes: [{ key: "battlecard", label: "Battlecard" }] });
    const battlecard = watching.deliverableTypes[0]!.id;
    const count = (key: string, name: string, unit: "count" | "percent", capability?: string) =>
      ctx.services.facts.define(companyId, watching.id, MeasureDefine.parse({ key, name, unit, ...(capability && { sourceBinding: { capability } }), source: "count", from: "our own work items", origin: null, readAtClock: null }));
    const published = await count("battlecards-published", "Battlecards published", "count", "deliverables_sent");
    const clean = await count("battlecards-approved-with-no-change", "Battlecards approved with no change", "percent", "approved_without_change");
    const days = await count("days-from-a-change-to-a-published-card", "Days from a change to a published card", "count", "median_days_to_delivery");
    const uncounted = await count("amount-committed", "Amount committed", "count");
    const views = await define();
    const changed = await aCard(watching.id, battlecard, "Acme");
    await sendBack(changed.id);
    await sendOut(changed.id, 4);
    await sendOut((await aCard(watching.id, battlecard, "Globex")).id, 2);

    expect(await ctx.services.facts.recountOnBoot()).toBe(3);
    const valueOf = async (id: string) => (await ctx.services.facts.listFacts(companyId, id)).map((fact) => ({ value: fact.value, source: fact.source }));
    expect(await valueOf(published.id)).toEqual([{ value: 2, source: "count" }]);
    expect(await valueOf(clean.id)).toEqual([{ value: 50, source: "count" }]);
    expect(await valueOf(days.id)).toEqual([{ value: 3, source: "count" }]);
    expect(await valueOf(uncounted.id)).toEqual([]);
    expect(await valueOf(views.id)).toEqual([]);

    // The same day, nothing changed: no second reading.
    expect(await ctx.services.facts.recountOnBoot()).toBe(0);
    // A third card went out since: only the numbers that changed get a reading.
    await sendOut((await aCard(watching.id, battlecard, "Initech")).id, 2);
    expect(await ctx.services.facts.recountOnBoot()).toBe(3);
    expect((await ctx.services.facts.listFacts(companyId, published.id))[0]).toMatchObject({ value: 3 });
  });
});

describe("source observation identity", () => {
  it("replays concurrent payment deliveries once, keeps a correction, and rejects conflicting replays", async () => {
    const measure = await define({ key: "payments", unit: "money_cents", meaning: { subject: "function", reading: "event", question: "How much settled?" }, calculation: { kind: "period_sum", timezone: "UTC", unit: "money_cents", currency: "USD" } });
    const record = { measureId: measure.id, taskId: null, value: 4000, dimensions: {}, sampleSize: null, readAt: "2026-11-01T12:00:00.000Z", currency: "USD", effectiveDate: "2026-10-30", observationKey: "masked-payment" };
    const write = (revision: number, value = 4000) => ctx.services.facts.record(companyId, { ...record, revision, value }, operator, "connector");
    const [first, retry] = await Promise.all([write(1), write(1)]);
    expect(retry.id).toBe(first.id);
    expect(await write(2, 0)).toMatchObject({ value: 0, revision: 2, observationKey: record.observationKey });
    await expect(write(2, 5)).rejects.toMatchObject({ status: 409 });
    expect((await ctx.services.facts.listFacts(companyId, measure.id))).toHaveLength(2);
    expect(measure.meaning?.reading).toBe("event");
  });
  it("corrects a snapshot at the original instant and preserves the old writer's duplicate guard", async () => {
    const scope = await aFunctionWithADeliverable("video", "Video");
    const product = await aCard(scope.functionId, scope.typeId, "Example");
    const measure = await ctx.services.facts.define(companyId, scope.functionId, MeasureDefine.parse(videoViews({
      meaning: { question: "How many views?", subject: "work_product", reading: "cumulative_snapshot" },
    })));
    const input = { measureId: measure.id, workProductId: product.id, taskId: null, readAt: "2026-12-02T12:00:00.000Z", value: 2100, dimensions: {}, sampleSize: null };
    await ctx.services.facts.record(companyId, { ...input, observationKey: "video-observation", revision: 1 }, operator, "browser");
    expect(await ctx.services.facts.record(companyId, { ...input, value: 2110, observationKey: "video-observation", revision: 2 }, operator, "browser")).toMatchObject({ revision: 2, value: 2110, readAt: input.readAt });
    const legacyWrite = (at: string) => ctx.sql`insert into flywheel.facts (id,company_id,business_function_id,measure_id,work_product_id,value,source,read_at)
      values (${newId()},${companyId},${scope.functionId},${measure.id},${product.id},11,'agent',${at})`;
    await expect(legacyWrite(input.readAt)).rejects.toMatchObject({ code: "23505" });
    await legacyWrite("2026-12-03T12:00:00.000Z");
    await expect(legacyWrite("2026-12-03T12:00:00.000Z")).rejects.toMatchObject({ code: "23505" });
  });
  it("refuses a reporting date after the observed day in the source timezone on the DST boundary", async () => {
    const measure = await define({ timezone: "America/Los_Angeles", meaning: { subject: "function", reading: "period_total", question: "How many visits?" } });
    const record = { measureId: measure.id, taskId: null, dimensions: {}, sampleSize: null, value: 0, observationKey: "visits-day", readAt: "2026-11-02T07:30:00.000Z" };
    await expect(ctx.services.facts.record(companyId, { ...record, effectiveDate: "2026-11-02" }, operator, "browser")).rejects.toMatchObject({ status: 400, details: { field: "effectiveDate" } });
    const fact = await ctx.services.facts.record(companyId, { ...record, effectiveDate: "2026-11-01" }, operator, "browser");
    expect(fact).toMatchObject({ effectiveDate: "2026-11-01", readAt: record.readAt, value: 0 });
  });
  it("refuses an additive KPI over a balance and rejects generic agent claims about confirmed money", async () => {
    const meaning = { subject: "function", reading: "dated_balance", question: "How much was owed?" } as const;
    await expect(define({ meaning, calculation: { kind: "period_sum", unit: "count", timezone: "UTC" } })).rejects.toMatchObject({ status: 400 });
    const measure = await define({ meaning, unit: "money_cents", calculation: { kind: "latest", unit: "money_cents", timezone: "UTC" } });
    await expect(ctx.services.facts.recordByAgent(companyId, { measureId: measure.id, currency: "USD", taskId: null, value: 25, dimensions: {}, sampleSize: null, readAt: new Date().toISOString() }, operator)).rejects.toMatchObject({ status: 400, details: { field: "source" } });
  });
  it("refuses a subject in another function on the generic fact path", async () => {
    const measure = await define();
    const other = await aFunctionWithADeliverable("example", "Example");
    const subject = await aCard(other.functionId, other.typeId, "Other work");
    await expect(ctx.services.facts.record(companyId, { measureId: measure.id, workProductId: subject.id, taskId: null, value: 1, dimensions: {}, sampleSize: null, readAt: new Date().toISOString() }, operator, "agent")).rejects.toMatchObject({ status: 400 });
  });
});

it("serializes unscoped agent totals and identifies the revision to correct", async () => {
  const measure = await define({ meaning: { subject: "function", reading: "period_total", question: "How many visits?" } });
  const input = { measureId: measure.id, taskId: null, dimensions: {}, sampleSize: null, readAt: "2026-11-02T12:00:00.000Z", effectiveDate: "2026-11-01", value: 10 };
  const write = (observationKey: string, revision = 1) => ctx.services.facts.record(companyId, { ...input, observationKey, revision, value: revision * 10 }, operator, "agent");
  const attempts = await Promise.allSettled([write("first"), write("second")]);
  expect(attempts.filter(a => a.status === "fulfilled")).toHaveLength(1);
  const key = attempts[0].status === "fulfilled" ? "first" : "second";
  expect(await write(key)).toMatchObject({ value: 10 });
  expect(await write(key, 2)).toMatchObject({ value: 20 });
  await expect(write("third")).rejects.toThrow(new RegExp(key + ".*revision 3"));
  for (const extra of [{ sourceSubjectId: "other" }, { effectiveDate: "2026-11-02" }, { dimensions: { market: "West" } }]) {
    await ctx.services.facts.record(companyId, { ...input, ...extra, observationKey: JSON.stringify(extra) }, operator, "agent");
  }
  const events = await define({ key: "sessions", meaning: { subject: "function", reading: "event", question: "Who visited?" } });
  for (const observationKey of ["a", "b"]) await ctx.services.facts.record(companyId, { ...input, measureId: events.id, observationKey }, operator, "agent");
});

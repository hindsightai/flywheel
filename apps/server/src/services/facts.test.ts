import { eq } from "drizzle-orm";
import { deliverableTypes, facts, tasks } from "@hindsight-os/db";
import { MeasureDefine, TaskCreate, TaskPatch, type MeasureDefineInput } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, hireAgent, UNKNOWN_ID } from "../test/fixtures";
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
  origin: "https://studio.youtube.com",
  readAtClock: "07:00",
  timezone: "America/Chicago",
  ...over,
});

/** Through the shape the route parses, so a test gets the defaults a request would get. */
const define = (over: Partial<MeasureDefineInput> = {}) => ctx.services.facts.define(companyId, functionId, MeasureDefine.parse(videoViews(over)));

/** One task, for the count `recount` takes from our own rows. A type alone names its function. */
const taskIn = (title: string, work: { businessFunctionId?: string; deliverableTypeId?: string }) => TaskCreate.parse({ title, ...work });

/**
 * One task that carries a type, as tasks did before work products. The counts still read the type on the task until
 * Task 7 of the work products plan moves them, and a task create refuses a type, so the row is written here.
 */
async function typedTask(title: string, typeId: string, actor: Parameters<typeof ctx.services.tasks.create>[2]) {
  const [type] = await ctx.db.select({ functionId: deliverableTypes.businessFunctionId }).from(deliverableTypes).where(eq(deliverableTypes.id, typeId));
  const task = await ctx.services.tasks.create(companyId, taskIn(title, { businessFunctionId: type!.functionId }), actor);
  await ctx.db.update(tasks).set({ deliverableTypeId: typeId }).where(eq(tasks.id, task.id));
  return task;
}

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
      MeasureDefine.parse({ key: "work-items-resolved", name: "Work items resolved", unit: "count", source: "count", from: "our own work items", origin: null, readAtClock: null }),
    );
    const first = await typedTask("Publish the Tuesday short", shorts.typeId, operator);
    await typedTask("Publish the Wednesday short", shorts.typeId, operator);
    await markDone(first.id, operator);
    const fact = await ctx.services.facts.recount(companyId, measure.id);
    // One of the two deliverable tasks is done, and nobody is behind the number: the server counted it.
    expect(fact).toMatchObject({ measureId: measure.id, value: 1, source: "count", recordedBy: null });
  });

  /**
   * A function that declares a deliverable type counts only tasks of that type.
   *
   * Setup questions are done tasks of the function too. They are not battlecards, so they do not count.
   */
  it("counts only the done tasks of a declared deliverable type", async () => {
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
      MeasureDefine.parse({ key: "battlecards-published", name: "Battlecards published", unit: "count", source: "count", from: "our own work items", origin: null, readAtClock: null }),
    );
    for (const title of ["Which competitors?", "Where do the cards go?"]) {
      const question = await ctx.services.tasks.create(companyId, taskIn(title, { businessFunctionId: watching.id }), operator);
      await markDone(question.id, operator);
    }
    for (const title of ["Paperclip", "Acme", "Globex"]) {
      const card = await typedTask(title, battlecard, operator);
      await markDone(card.id, operator);
    }
    // A battlecard still open is not counted.
    await typedTask("Initech", battlecard, operator);
    expect(await ctx.services.facts.recount(companyId, measure.id)).toMatchObject({ value: 3, source: "count" });
  });

  /**
   * The share of the type's send-out requests a person approved with no change asked.
   *
   * Three cards go to the person. One is approved at once. One is sent back for a change and then approved.
   * One still waits, so it is not in the share. One of the two approvals had no change asked: the share is half.
   * The old "no human touch" key reads the same count, so a function picked before the rename still counts.
   */
  it("counts the share of approvals a person approved with no change asked", async () => {
    const team = await createTeam(ctx, companyId, { name: "Sales", slug: "sales" });
    const watching = await createBusinessFunction(ctx, companyId, {
      teamId: team.id,
      name: "Watch competitors",
      slug: "watch-competitors",
      deliverableTypes: [{ key: "battlecard", label: "Battlecard" }],
    });
    const battlecard = watching.deliverableTypes[0]!.id;
    const share = (key: string, name: string) =>
      ctx.services.facts.define(companyId, watching.id, MeasureDefine.parse({ key, name, unit: "percent", source: "count", from: "battlecard rows", origin: null, readAtClock: null }));
    const renamed = await share("battlecards-approved-with-no-change", "Battlecards approved with no change");
    const old = await share("battlecards-published-with-no-human-touch", "Battlecards published with no human touch");
    const hired = (await hireAgent(ctx, companyId, { role: "general", name: "Writer" })) as { id: string };
    const writer = { kind: "agent", id: hired.id } as const;
    const sendToThePerson = async (title: string) => {
      const card = await typedTask(title, battlecard, writer);
      return ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, card.id, { title: `Send out: ${card.identifier}`, effect: { kind: "send_out", taskId: card.id } }, writer));
    };
    const clean = await sendToThePerson("Paperclip");
    const changed = await sendToThePerson("Acme");
    await sendToThePerson("Globex");
    await ctx.services.interactions.accept(companyId, clean.id, {}, operator);
    await ctx.services.interactions.requestChange(companyId, changed.id, { note: "Name the price." }, operator);
    await ctx.db.transaction((tx) => ctx.services.interactions.reopenWithin(tx, companyId, changed.id));
    await ctx.services.interactions.accept(companyId, changed.id, {}, operator);
    expect(await ctx.services.facts.recount(companyId, renamed.id)).toMatchObject({ value: 50, source: "count", recordedBy: null });
    expect(await ctx.services.facts.recount(companyId, old.id)).toMatchObject({ value: 50, source: "count" });
  });

  /**
   * The median days from creating a deliverable task to marking it done. One deal that took a month leaves it
   * where it is.
   *
   * The dates are written straight onto the rows, because the service stamps both of them with the clock and a
   * test cannot wait two days.
   */
  it("counts the median days from creating a deliverable task to marking it done", async () => {
    const invoices = await aFunctionWithADeliverable("invoice", "Invoice");
    const measure = await ctx.services.facts.define(
      companyId,
      invoices.functionId,
      MeasureDefine.parse({ key: "days-from-close-to-cash", name: "Days from close to cash", unit: "count", source: "count", from: "deal rows", origin: null, readAtClock: null }),
    );
    const day = 86_400_000;
    for (const [index, days] of [2, 10, 30].entries()) {
      const filed = await typedTask(`Invoice 204${index}`, invoices.typeId, operator);
      await markDone(filed.id, operator);
      const createdAt = new Date(Date.now() - days * day);
      await ctx.db.update(tasks).set({ createdAt, completedAt: new Date(createdAt.getTime() + days * day) }).where(eq(tasks.id, filed.id));
    }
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

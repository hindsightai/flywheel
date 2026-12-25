import type { FunctionProgress } from "@hindsightai/shared";
import { and, eq } from "drizzle-orm";
import { deliverableTypes, facts, newId, workProducts } from "@hindsightai/db";
import { asAgent, createCompany } from "../support/fixtures";
import { syntheticOpportunity, syntheticPayments, videoObservations } from "../support/metric-observations";
import { createTestContext, type TestContext } from "../support/harness";
import { metricSeries } from "../../src/services/metric-series";
import { listKpis, listMeasures } from "../../src/repos/facts";

let ctx: TestContext;
let org: string;
let currentRow: unknown;
let connected: boolean;
let qualificationCriterion: string;
let headers: Record<string, string>;
beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "sources", metricSourceFor: async () => connected ? ({
    accountId: "masked", balanceLedgerForCurrency: { USD: "ledger-a" }, qualificationCriterion, read: async () => currentRow ? [currentRow] : [],
  }) : null });
  // The replay uses short-lived observations. Pin their database receipt time as well as the application clock.
  await ctx.sql`alter table flywheel.facts alter column created_at set default timestamptz '2026-12-06 11:00:00+00'`;
}, 120000);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());
beforeEach(async () => { connected = true; qualificationCriterion = "Sales accepted"; currentRow = null; await ctx.reset(); org = (await createCompany(ctx)).id; });
afterAll(async () => {
  await ctx.sql`alter table flywheel.facts alter column created_at set default now()`;
  await ctx.close();
});
async function install(key: string) {
  const made = await ctx.services.solutions.instantiate(org, key, { name: "Test function", variables: {}, want: "Generate qualified pipeline." }, { kind: "user", id: ctx.operator.id });
  headers = asAgent((await ctx.services.keys.issueForAgent(org, made.agentIds[0]!, "test", "standing")).token);
  return made.businessFunctionId;
}
async function collect(fn: string, data: { kind: string; [field: string]: unknown }) {
  currentRow = data;
  const key = data.kind === "payment" ? "cash-received" : data.kind === "qualified_opportunity" ? "qualified-pipeline" : "amount-outstanding";
  const measure = (await listMeasures(ctx.db, org, fn)).find(m => m.key === key)!;
  const res = await ctx.request("POST", "/api/v1/agents/me/collect-metric", { measureId: measure.id }, headers);
  expect(res.status, await res.text()).toBe(200);
}
async function series(fn: string, key: string, options: { currency?: string; campaign?: string } = {}) {
  const measure = (await listMeasures(ctx.db, org, fn)).find((m) => m.key === key)!;
  const kpi = (await listKpis(ctx.db, org, fn)).find((k) => k.key === key)!;
  const result = await metricSeries(ctx.db, measure, kpi, { companyId: org, functionId: fn, from: "2026-11-28", to: "2026-12-05", asOf: new Date(), ...options });
  return { ...result.metric, points: result.points };
}

it("ingests reconciled balances and confirmed payment IDs, including partial payments, replay, void and another currency", async () => {
  const fn = await install("order-to-cash");
  const readAt = "2026-12-04T18:00:00.000Z";
  const ledger = { kind: "reconciled_balance", ledgerId: "ledger-a", currency: "USD", reconciled: true, revision: 1, readAt } as const;
  for (const [date, amountCents] of [["2026-11-29", 10000], ["2026-11-30", 6000], ["2026-12-02", 0]] as const) {
    await collect(fn, { ...ledger, date, amountCents });
  }
  const [partial, final] = syntheticPayments;
  const payment = { kind: "payment", state: "confirmed", revision: 1, readAt } as const;
  for (const p of [partial, partial, final]) await collect(fn, { ...payment, ...p });
  await collect(fn, { ...payment, ...partial, id: "payment-e", currency: "EUR" });
  const balance = await series(fn, "amount-outstanding", { currency: "USD" });
  expect(balance.points.filter(p => p.value !== null).map(p => p.value)).toEqual([10000, 6000, 0]);
  expect((await series(fn, "cash-received", { currency: "USD" })).headline?.value).toBe(10000);
  expect((await series(fn, "cash-received", { currency: "EUR" })).headline?.value).toBe(4000);
  await collect(fn, { ...payment, ...partial, revision: 2, state: "void" });
  expect((await series(fn, "cash-received", { currency: "USD" })).headline?.value).toBe(6000);
  expect(await ctx.db.select().from(facts).where(and(eq(facts.companyId, org), eq(facts.observationKey, "masked/" + partial.id)))).toHaveLength(2);
});

it("requires an adapter receipt for a monetary observation marked as connector data", async () => {
  const fn = await install("order-to-cash");
  const measure = (await listMeasures(ctx.db, org, fn)).find(row => row.key === "cash-received")!;
  await ctx.db.insert(facts).values({
    id: newId(), companyId: org, businessFunctionId: fn, measureId: measure.id, source: "connector",
    value: "9900", currency: "USD", effectiveDate: "2026-12-02", readAt: new Date("2026-12-04T18:00:00Z"),
    observationKey: "unverified-payment", recordedByKind: "user", recordedById: ctx.operator.id,
  });
  expect((await series(fn, measure.key, { currency: "USD" })).headline).toBeNull();
});

it("books no pipeline from a meeting and credits a qualified opportunity once on its qualification date", async () => {
  const fn = await install("book-qualified-meetings");
  const envelope = { kind: "qualified_opportunity", revision: 1, ...syntheticOpportunity, readAt: syntheticOpportunity.receivedAt, creditedCampaigns: ["campaign-a"] } as const;
  expect((await series(fn, "qualified-pipeline")).headline).toBeNull();
  for (const row of [envelope, envelope, { ...envelope, id: "unlinked", creditedCampaigns: [] }, { ...envelope, id: "multi", creditedCampaigns: ["c1", "c2"] }]) {
    await collect(fn, row);
  }
  const first = await series(fn, "qualified-pipeline", { campaign: "campaign-a", currency: "USD" });
  expect(first.points.find(p => p.day === "2026-12-03")?.value).toBe(500000);
  expect(first.coverage.unattributed).toBe(2);
  await collect(fn, { ...envelope, revision: 2, amountCents: 400000 });
  expect((await series(fn, "qualified-pipeline", { campaign: "campaign-a" })).points.find(p => p.day === "2026-12-03")?.value).toBe(400000);
});

it("reads median days from deal creation to closure and leaves an empty sample unread", async () => {
  const fn = await install("order-to-cash");
  const duration = (await listMeasures(ctx.db, org, fn)).find(m => m.key === "days-from-deal-creation-to-closure")!;
  await expect(ctx.services.facts.recount(org, duration.id)).rejects.toThrow(/sample/);
  const [type] = await ctx.db.select().from(deliverableTypes)
    .where(and(eq(deliverableTypes.businessFunctionId, fn), eq(deliverableTypes.key, "deal")));
  for (const days of [2, 4, 21]) {
    await ctx.db.insert(workProducts).values({ id: newId(), companyId: org, businessFunctionId: fn, typeId: type!.id, source: "person", title: "Synthetic deal", createdAt: new Date("2026-11-01T12:00:00Z"), closedAt: new Date(Date.UTC(2026, 10, 1 + days, 12)) });
  }
  expect((await ctx.services.facts.recount(org, duration.id)).value).toBe(4);
});

it("reads a video's Dec 2–3 history after backdating publication, with a separate channel day and a waiting comparison", async () => {
  const fn = await install("run-a-youtube-channel");
  const [type] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, fn));
  const vending = newId();
  for (const [workProductId, title, rows] of [[vending, "Vending", videoObservations.vending], [newId(), "Toll roads", [videoObservations.toll]]] as const) {
    await ctx.db.insert(workProducts).values({ id: workProductId, companyId: org, businessFunctionId: fn, typeId: type!.id, title, source: "person" });
    for (const row of rows) {
      const res = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "video-views", workProductId, ...row }, headers);
      expect(res.status, await res.text()).toBe(201);
    }
    await ctx.db.update(workProducts).set({ sentOutAt: new Date(videoObservations.publishedAt) }).where(eq(workProducts.id, workProductId));
  }
  async function progress(key: string, item?: string) {
    const query = new URLSearchParams({ metricKey: key, from: "2026-12-02", to: "2026-12-03", ...(item && { workProductId: item }) });
    const res = await ctx.request("GET", `/api/v1/companies/${org}/business-functions/${fn}/progress?${query}`, undefined, headers);
    const body = await res.json() as FunctionProgress;
    expect(res.status).toBe(200);
    return body.measures.find(m => m.metric && m.key === key) ?? body.measures[0]!;
  }
  expect((await progress("video-views", vending)).points.map(p => p.value)).toEqual([2100, 3098]);
  expect((await progress("channel-daily-views")).points.map(p => p.value)).toEqual([null, null]);
  expect((await progress("first-week-video-views")).metric?.headline).toBeNull();
  const posted = await ctx.request("POST", "/api/v1/agents/me/facts", {
    measureKey: "channel-daily-views", sourceSubjectId: "masked-channel", observationKey: "masked-channel/2026-12-02",
    effectiveDate: "2026-12-02", readAt: "2026-12-04T14:00:00Z", value: 814,
  }, headers);
  expect(posted.status, await posted.text()).toBe(201);
  expect((await progress("channel-daily-views")).points.map(p => p.value)).toEqual([814, null]);
});

it("marks a connected empty ledger as awaiting data and detects disconnection on collection", async () => {
  const fn = await install("order-to-cash");
  const measure = (await listMeasures(ctx.db, org, fn)).find(m => m.key === "cash-received")!;
  const request = () => ctx.request("POST", "/api/v1/agents/me/collect-metric", { measureId: measure.id }, headers);
  expect((await request()).status).toBe(200);
  expect((await series(fn, "cash-received")).status).toBe("no_reading");
  connected = false;
  expect((await request()).status).toBe(400);
  expect((await series(fn, "cash-received")).status).toBe("source_not_configured");
});

it("accepts balances only from the configured consolidated ledger for that currency", async () => {
  const fn = await install("order-to-cash");
  const measure = (await listMeasures(ctx.db, org, fn)).find(m => m.key === "amount-outstanding")!;
  currentRow = { kind: "reconciled_balance", ledgerId: "component-ledger", currency: "USD", date: "2026-12-02", amountCents: 3000, reconciled: true, revision: 1, readAt: "2026-12-04T14:00:00Z" };
  const res = await ctx.request("POST", "/api/v1/agents/me/collect-metric", { measureId: measure.id }, headers);
  expect(res.status).toBe(400);
  expect((await series(fn, "amount-outstanding")).headline).toBeNull();
});

it("drops the eighth reporting day from the cash-received API even though that day had a confirmed payment", async () => {
  const fn = await install("order-to-cash");
  const payment = { kind: "payment", state: "confirmed", currency: "USD", revision: 1, readAt: "2026-12-05T18:00:00Z" };
  for (const [date, amountCents] of [["2026-11-28", 2500], ["2026-11-30", 4000], ["2026-12-04", 1000], ["2026-12-05", 1000]] as const) {
    await collect(fn, { ...payment, id: "paid-on-" + date, date, amountCents });
  }
  const response = await ctx.request("GET", `/api/v1/companies/${org}/business-functions/${fn}/progress?metricKey=cash-received&currency=USD&from=2026-12-04&to=2026-12-05`, undefined, headers);
  expect(response.status).toBe(200);
  const week = ((await response.json()) as FunctionProgress).measures.find(m => m.key === "cash-received")!;
  expect(week.points.find(p => p.day === "2026-12-04")?.value).toBe(7500);
  expect(week.points.find(p => p.day === "2026-12-05")?.value).toBe(6000);
});

it("keeps pipeline unconfigured until the source binding supplies the team's qualification rule", async () => {
  const fn = await install("book-qualified-meetings");
  qualificationCriterion = "";
  const measure = (await listMeasures(ctx.db, org, fn)).find(m => m.key === "qualified-pipeline")!;
  const response = await ctx.request("POST", "/api/v1/agents/me/collect-metric", { measureId: measure.id }, headers);
  expect(response.status).toBe(400);
  expect((await series(fn, "qualified-pipeline")).status).toBe("source_not_configured");
});

it("collects a custom function's renamed measure through its bound account and field mapping", async () => {
  const fn = await install("start-from-nothing");
  const res = await ctx.request("POST", `/api/v1/companies/${org}/business-functions/${fn}/measures`, {
    key: "accepted-deals", name: "Accepted deals", unit: "money_cents", source: "connector", from: "CRM",
    meaning: { question: "What value did Sales accept?", subject: "function", reading: "event" },
    sourceBinding: { capability: "qualified_opportunity", accountId: "masked", fieldMap: { qualifiedOn: "acceptedDate" }, qualificationCriterion: "Sales accepted" },
    reason: "Track our accepted pipeline.",
  }, headers);
  expect(res.status).toBe(201);
  const { id } = await res.json() as { id: string };
  currentRow = { kind: "qualified_opportunity", id: "op-1", criterion: "Sales accepted", currency: "USD", amountCents: 1250000,
    acceptedDate: "2026-12-03", readAt: "2026-12-04T18:00:00Z", revision: 1, creditedCampaigns: [] };
  const collected = await ctx.request("POST", "/api/v1/agents/me/collect-metric", { measureId: id }, headers);
  expect(collected.status, await collected.clone().text()).toBe(200);
  expect(await collected.json()).toMatchObject({ items: [{ value: 1250000, effectiveDate: "2026-12-03", source: "connector" }] });
});

it("reads a renamed settlement date in EUR only from the function's permitted account, and preserves a series across a label edit", async () => {
  const fn = await install("start-from-nothing");
  const url = `/api/v1/companies/${org}/business-functions/${fn}/measures`;
  const input = {
    key: "settlements", name: "Settlements", unit: "money_cents", source: "connector", from: "Bank",
    meaning: { question: "What settled today?", subject: "function", reading: "event" },
    sourceBinding: { capability: "payment", accountId: "wrong-account", fieldMap: { date: "settledDate" } },
    reason: "Count bank postings.",
  };
  const created = await ctx.request("POST", url, input, headers);
  expect(created.status).toBe(201);
  const { id } = await created.json() as { id: string };
  const collect = () => ctx.request("POST", "/api/v1/agents/me/collect-metric", { measureId: id }, headers);
  const binding = { ...input.sourceBinding, accountId: "masked" };
  currentRow = { kind: "payment", id: "p-3", state: "confirmed", currency: "EUR", amountCents: 2400,
    settledDate: "2026-12-03", readAt: "2026-12-04T18:00:00Z", revision: 1 };
  expect((await collect()).status).toBe(400);
  expect(await ctx.services.facts.listFacts(org, id)).toHaveLength(0);
  const configure = (accountId: string) => ctx.request("PATCH", url, { measureId: id, sourceBinding: { ...binding, accountId }, reason: "Use the settlement account." }, headers);
  expect((await configure("masked")).status).toBe(200);
  expect(await (await collect()).json()).toMatchObject({ items: [{ measureId: id, value: 2400, currency: "EUR", effectiveDate: "2026-12-03" }] });
  expect((await configure("other")).status).toBe(409);
  expect(await (await ctx.request("PATCH", url, { measureId: id, name: "Posted cash", reason: "Clarify the label." }, headers)).json()).toMatchObject({ id, name: "Posted cash" });
  const next = await ctx.request("POST", url, { ...input, predecessorMeasureId: id, key: "settlements-v2", name: "All receipts", sourceBinding: binding }, headers);
  expect(await next.json()).toMatchObject({ predecessorMeasureId: id, definitionVersion: 2 });
  expect(await ctx.services.facts.listFacts(org, id)).toHaveLength(1);
  const override = await ctx.request("POST", "/api/v1/agents/me/facts", {
    measureKey: input.key, value: 4200, readAt: "2026-12-04T18:00:00Z", observationKey: "masked/p-4", effectiveDate: "2026-12-03", currency: "EUR",
  }, headers);
  expect(override.status).toBe(400);
  const progressResult = await ctx.request("GET", `/api/v1/companies/${org}/business-functions/${fn}/progress?metricKey=settlements-v2`, undefined, headers);
  expect(await progressResult.json()).toMatchObject({ measures: [expect.objectContaining({ seriesChange: { version: 2, previousName: "Posted cash", effectiveFrom: expect.any(String) } })] });
  const ownHeaders = headers;
  await install("run-a-youtube-channel");
  expect((await collect()).status).toBe(403);
  expect((await ctx.request("GET", url, undefined, headers)).status).toBe(403);
  expect((await configure("other")).status).toBe(403);
  headers = ownHeaders;
});

it("keeps a browser-reported amount attributable to the browser and its reader", async () => {
  const fn = await install("start-from-nothing");
  const url = `/api/v1/companies/${org}/business-functions/${fn}/measures`;
  const created = await ctx.request("POST", url, { key: "reported-balance", name: "Reported balance", unit: "money_cents",
    source: "browser", origin: "https://example.com", from: "Account portal",
    meaning: { question: "What did the portal display?", subject: "function", reading: "dated_balance" }, reason: "Report the portal balance." }, headers);
  expect(created.status).toBe(201);
  const measure = (await listMeasures(ctx.db, org, fn)).find(m => m.key === "reported-balance")!;
  const reading = await ctx.services.facts.record(org, { measureId: measure.id, taskId: null, observationKey: "balance-1", effectiveDate: "2026-12-04",
    currency: "USD", readAt: "2026-12-04T18:00:00Z", value: 4300, sampleSize: null, dimensions: {} }, { kind: "user", id: ctx.operator.id }, "browser");
  expect(reading).toMatchObject({ source: "browser", recordedBy: { kind: "user", id: ctx.operator.id } });
  expect((await series(fn, measure.key, { currency: "USD" })).headline?.value).toBe(4300);
});

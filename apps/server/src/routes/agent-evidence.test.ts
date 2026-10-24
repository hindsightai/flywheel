import { eq } from "drizzle-orm";
import { findings as findingRows, keyResults } from "@hindsight-os/db";
import type { Assumption, Finding, KeyResult } from "@hindsight-os/shared";
import { aChiefCompany, asAgent, boundAgent, createGoal, createTask, hireAgent, startRun, UNKNOWN_ID, type AChiefCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let chief: AChiefCompany;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  chief = await aChiefCompany(ctx);
  companyId = chief.company.id;
});
afterAll(() => ctx.close());

const SHORTS = {
  statement: "YouTube pays Shorts from a creator pool, not per view",
  appliesTo: "YouTube Shorts revenue",
  confidence: 4,
  sourceUrl: "https://support.google.com/youtube/answer/12504220",
  retrievedAt: "2026-03-01T00:00:00.000Z",
};

async function recordFact(token: string, body: Record<string, unknown> = SHORTS): Promise<{ status: number; finding: Finding }> {
  const res = await ctx.request("POST", "/api/v1/agents/me/findings", body, asAgent(token));
  return { status: res.status, finding: (await res.json()) as Finding };
}

async function myFacts(token: string): Promise<Finding[]> {
  const res = await ctx.request("GET", "/api/v1/agents/me/findings", undefined, asAgent(token));
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: Finding[] }).items;
}

/**
 * A key result of a new goal whose basis is the given finding.
 *
 * The goal and the key result are made through the services the product uses; the basis columns are then written
 * directly, because teaching `keyResults.create` to carry a basis is Task 5's job and this suite is about the
 * evidence side of the join. What is being proved here is the join, not the writer.
 */
async function aKeyResultRestingOn(findingId: string): Promise<KeyResult> {
  const goal = await createGoal(ctx, companyId, { title: "Become the channel runners come back to" });
  const keyResult = await ctx.services.keyResults.create(companyId, goal.id, {
    metric: "Shorts revenue",
    unit: "usd",
    current: 0,
    target: 500,
    dueDate: "2027-04-01",
    kind: "lagging",
    basis: { kind: "finding", id: findingId, note: "" },
    measurement: { kind: "boss", cadence: "weekly", connectionId: null },
  });
  await ctx.db.update(keyResults).set({ basisKind: "finding", basisId: findingId }).where(eq(keyResults.id, keyResult.id));
  return keyResult;
}

describe("an agent records what the company has established", () => {
  it("records a fact with its source and the date it was read, and lists it back", async () => {
    const { status, finding } = await recordFact(chief.token);
    expect(status).toBe(201);
    expect(finding).toMatchObject({
      companyId,
      statement: SHORTS.statement,
      appliesTo: SHORTS.appliesTo,
      confidence: 4,
      sourceUrl: SHORTS.sourceUrl,
      sourceDocumentId: null,
      retrievedAt: SHORTS.retrievedAt,
      supersededById: null,
      establishedBy: { kind: "agent", id: chief.chief.id },
    });

    const items = await myFacts(chief.token);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: finding.id, retrievedAt: SHORTS.retrievedAt });
  });

  /** Omitted means now: a fact recorded with no date is a fact read today. */
  it("stamps the date it was read when none is given", async () => {
    const { status, finding } = await recordFact(chief.token, { statement: "Runners search for shoe reviews in January", appliesTo: "Seasonality", confidence: 3 });
    expect(status).toBe(201);
    expect(finding.sourceUrl).toBe("");
    expect(Date.parse(finding.retrievedAt)).toBeGreaterThan(Date.now() - 60_000);
  });

  it("stamps the run a fact was read in, so the transcript behind it can be found again", async () => {
    const run = await startRun(ctx, companyId, chief.chief.id, chief.conversationTaskId);
    const res = await ctx.request("POST", "/api/v1/agents/me/findings", SHORTS, boundAgent(chief.token, run.id));
    expect(res.status).toBe(201);
    const finding = (await res.json()) as Finding;
    // The run is on the row and deliberately not on the wire: it is provenance for a person reading the audit, and
    // the fact outlives the run, which is why the column carries no foreign key.
    const [row] = await ctx.db.select({ runId: findingRows.runId }).from(findingRows).where(eq(findingRows.id, finding.id));
    expect(row?.runId).toBe(run.id);
  });

  /**
   * D9: the fact that went out of date is never edited. The new one points back at it, and every key result
   * resting on the old one is *stale* from that moment — which is the whole reason the chain is kept.
   */
  it("supersedes a fact rather than editing it, and the key results resting on it go stale", async () => {
    const first = (await recordFact(chief.token)).finding;
    const keyResult = await aKeyResultRestingOn(first.id);
    expect(await ctx.services.evidence.staleKeyResultIds(companyId)).toEqual([]);

    const { status, finding: second } = await recordFact(chief.token, {
      statement: "YouTube pays Shorts per RPM on views again",
      appliesTo: SHORTS.appliesTo,
      confidence: 5,
      sourceUrl: SHORTS.sourceUrl,
      supersedesId: first.id,
    });
    expect(status).toBe(201);
    expect(second.supersededById).toBeNull();

    const items = await myFacts(chief.token);
    expect(items.find((row) => row.id === first.id)?.supersededById).toBe(second.id);
    expect(items.find((row) => row.id === second.id)?.statement).toBe("YouTube pays Shorts per RPM on views again");
    expect(await ctx.services.evidence.staleKeyResultIds(companyId)).toEqual([keyResult.id]);
  });

  it("refuses to supersede a fact that is not this company's", async () => {
    const mine = (await recordFact(chief.token)).finding;
    const other = await aChiefCompany(ctx, { name: "Other Co", slug: "other-co" });
    const res = await ctx.request("POST", "/api/v1/agents/me/findings", { ...SHORTS, supersedesId: mine.id }, asAgent(other.token));
    expect(res.status).toBe(404);
    // And the fact it tried to replace is untouched.
    expect((await myFacts(chief.token))[0]?.supersededById).toBeNull();
  });

  /** D4: evidence is company knowledge, so the standard preset writes it — not only the Chief. */
  it("lets any hire on the standard preset record a fact", async () => {
    const hire = (await hireAgent(ctx, companyId, { role: "general", name: "Researcher" })) as { id: string; apiKey: { token: string } };
    const { status, finding } = await recordFact(hire.apiKey.token, { statement: "Strava has no public subscriber API", appliesTo: "Measurement", confidence: 5 });
    expect(status).toBe(201);
    expect(finding.establishedBy).toEqual({ kind: "agent", id: hire.id });
  });
});

describe("an agent names what the company is guessing", () => {
  it("records an assumption against the task that will settle it, then settles it with a fact", async () => {
    const task = (await createTask(ctx, companyId, { title: "Find out what Shorts actually pays" })) as { id: string };
    const raised = await ctx.request("POST", "/api/v1/agents/me/assumptions", { statement: "A Short earns about $0.05 per thousand views", testTaskId: task.id }, asAgent(chief.token));
    expect(raised.status).toBe(201);
    const assumption = (await raised.json()) as Assumption;
    expect(assumption).toMatchObject({ companyId, status: "open", testTaskId: task.id, resolvedByFindingId: null, resolvedAt: null, raisedBy: { kind: "agent", id: chief.chief.id } });

    const fact = (await recordFact(chief.token)).finding;
    const settled = await ctx.request("POST", `/api/v1/agents/me/assumptions/${assumption.id}/resolve`, { status: "confirmed", findingId: fact.id }, asAgent(chief.token));
    expect(settled.status).toBe(200);
    const resolved = (await settled.json()) as Assumption;
    expect(resolved).toMatchObject({ id: assumption.id, status: "confirmed", resolvedByFindingId: fact.id });
    expect(resolved.resolvedAt).not.toBeNull();

    const listed = await ctx.request("GET", "/api/v1/agents/me/assumptions", undefined, asAgent(chief.token));
    expect(((await listed.json()) as { items: Assumption[] }).items).toHaveLength(1);
  });

  it("refuses to settle one twice, and to settle one it has never heard of", async () => {
    const raised = await ctx.request("POST", "/api/v1/agents/me/assumptions", { statement: "Runners will pay for a plan" }, asAgent(chief.token));
    expect(raised.status).toBe(201);
    const assumption = (await raised.json()) as Assumption;
    expect(assumption.testTaskId).toBeNull();

    expect((await ctx.request("POST", `/api/v1/agents/me/assumptions/${assumption.id}/resolve`, { status: "refuted" }, asAgent(chief.token))).status).toBe(200);
    const again = await ctx.request("POST", `/api/v1/agents/me/assumptions/${assumption.id}/resolve`, { status: "confirmed" }, asAgent(chief.token));
    expect(again.status).toBe(409);
    expect((await again.json()).error.message).toBe("This assumption is already refuted");

    expect((await ctx.request("POST", `/api/v1/agents/me/assumptions/${UNKNOWN_ID}/resolve`, { status: "confirmed" }, asAgent(chief.token))).status).toBe(404);
  });
});

describe("the Boss reads the evidence", () => {
  it("lists the company's facts and its assumptions", async () => {
    const fact = (await recordFact(chief.token)).finding;
    const raised = await ctx.request("POST", "/api/v1/agents/me/assumptions", { statement: "A Short earns about $0.05 per thousand views" }, asAgent(chief.token));
    const assumption = (await raised.json()) as Assumption;

    const findings = await ctx.request("GET", `/api/v1/companies/${companyId}/findings`);
    expect(findings.status).toBe(200);
    expect(((await findings.json()) as { items: Finding[] }).items.map((row) => row.id)).toEqual([fact.id]);

    const assumptions = await ctx.request("GET", `/api/v1/companies/${companyId}/assumptions`);
    expect(assumptions.status).toBe(200);
    expect(((await assumptions.json()) as { items: Assumption[] }).items.map((row) => row.id)).toEqual([assumption.id]);

    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/findings`)).status).toBe(404);
  });
});

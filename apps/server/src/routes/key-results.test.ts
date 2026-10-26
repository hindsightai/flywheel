import { and, eq } from "drizzle-orm";
import { keyResultProgress } from "@hindsight-os/db";
import { aConnection, aChiefCompany, asAgent, boundAgent, createCompany, createGoal, hireAgent, startRun, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
let goalId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  goalId = (await createGoal(ctx, companyId, { title: "Become the channel runners come back to" })).id;
});
afterAll(() => ctx.close());

const under = (goal = goalId, company = companyId) => `/api/v1/companies/${company}/goals/${goal}/key-results`;
const one = (id: string, company = companyId) => `/api/v1/companies/${company}/key-results/${id}`;

async function post(body: Record<string, unknown>, goal = goalId) {
  const res = await ctx.request("POST", under(goal), body);
  return { res, body: await res.json() };
}

/** The Boss's word is the basis most key results have, and the one the shape asks for its words. */
const bossBasis = { kind: "boss", note: "You said a thousand by April" };
const subscribers = { metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01", kind: "lagging", basis: bossBasis };

describe("key results under a goal", () => {
  it("lists, adds, edits and removes key results under a goal, in position order", async () => {
    const a = await post(subscribers);
    expect(a.res.status).toBe(201);
    expect(a.body).toMatchObject({ goalId, position: 0, metric: "Subscribers", unit: "count", current: 0, target: 1000, dueDate: "2027-04-01", owner: null });
    expect(typeof a.body.current).toBe("number");
    // P10b: what it is for, what it rests on, and how it is read all come back; the measurement defaults to the Boss, weekly.
    expect(a.body).toMatchObject({
      kind: "lagging",
      basis: { kind: "boss", id: null, note: "You said a thousand by April" },
      measurement: { kind: "boss", cadence: "weekly", connectionId: null },
      unmeasured: false,
      stale: false,
      latestProgress: null,
    });
    const b = await post({ metric: "Videos published", unit: "count", current: 3, target: 12, dueDate: "2027-01-15", kind: "leading", basis: bossBasis });
    expect(b.res.status).toBe(201);
    expect(b.body.position).toBe(1);

    const list = await (await ctx.request("GET", under())).json();
    expect(list.items.map((k: { metric: string }) => k.metric)).toEqual(["Subscribers", "Videos published"]);

    const patched = await ctx.request("PATCH", one(a.body.id), { target: 2000, current: 150.5 });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ id: a.body.id, target: 2000, current: 150.5 });

    expect((await ctx.request("DELETE", one(b.body.id))).status).toBe(204);
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/goals/${goalId}`)).json();
    expect(detail.keyResults).toHaveLength(1);
    expect(detail.keyResults[0]).toMatchObject({ id: a.body.id, target: 2000 });
  });

  it("refuses more than three key results on one goal", async () => {
    for (const metric of ["One", "Two", "Three"]) expect((await post({ ...subscribers, metric })).res.status).toBe(201);
    const fourth = await post({ ...subscribers, metric: "Four" });
    expect(fourth.res.status).toBe(409);
    expect(fourth.body.error.message).toBe("A goal carries at most three key results");
  });

  it("rejects a key result without a target or a date, and a patch with an unknown key", async () => {
    expect((await post({ metric: "Subscribers", unit: "count", dueDate: "2027-04-01", kind: "lagging", basis: bossBasis })).res.status).toBe(400);
    expect((await post({ metric: "Subscribers", unit: "count", target: 1000, kind: "lagging", basis: bossBasis })).res.status).toBe(400);
    expect((await post({ ...subscribers, target: 0 })).res.status).toBe(400);
    const a = await post(subscribers);
    expect((await ctx.request("PATCH", one(a.body.id), { position: 2 })).status).toBe(400);
    expect((await ctx.request("PATCH", one(a.body.id), {})).status).toBe(400);
  });

  /**
   * D3: a number with no source behind it is a wish. The shape refuses it, so the 400 names `basis` rather than
   * leaving the service to guess what the writer meant — and a `boss` basis with no words is refused the same way.
   */
  it("refuses a key result with no basis, and a basis that does not hold together", async () => {
    const none = await post({ metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01", kind: "lagging" });
    expect(none.res.status).toBe(400);
    expect(JSON.stringify(none.body.error.details)).toContain("basis");
    const wordless = await post({ ...subscribers, basis: { kind: "boss", note: "" } });
    expect(wordless.res.status).toBe(400);
    expect(JSON.stringify(wordless.body.error)).toContain("A basis of 'boss' carries the Boss's words in note");
    expect((await post({ ...subscribers, basis: { kind: "finding" } })).res.status).toBe(400);
    expect((await post({ ...subscribers, kind: "nonsense" })).res.status).toBe(400);
  });

  /** `basis_id` carries no foreign key (it points at two tables by kind), so the company check is the server's whole job here. */
  it("rests a key result on a finding or an assumption of this company, and on no other company's", async () => {
    const finding = await ctx.services.evidence.recordFinding(companyId, { statement: "A thousand subscribers is where the algorithm starts to help", appliesTo: "Growth", confidence: 4 });
    const assumption = await ctx.services.evidence.recordAssumption(companyId, { statement: "Runners will subscribe after one video" });
    const onFinding = await post({ ...subscribers, basis: { kind: "finding", id: finding.id, note: "The threshold is the target" } });
    expect(onFinding.res.status).toBe(201);
    expect(onFinding.body.basis).toEqual({ kind: "finding", id: finding.id, note: "The threshold is the target" });
    const onAssumption = await post({ ...subscribers, metric: "Watch time", basis: { kind: "assumption", id: assumption.id } });
    expect(onAssumption.res.status).toBe(201);
    expect(onAssumption.body.basis).toEqual({ kind: "assumption", id: assumption.id, note: "" });

    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const elsewhere = await ctx.services.evidence.recordFinding(other.id, { statement: "Another company's fact", appliesTo: "Growth", confidence: 3 });
    const refused = await post({ ...subscribers, metric: "Borrowed", basis: { kind: "finding", id: elsewhere.id } });
    expect(refused.res.status).toBe(404);
    expect(refused.body.error).toMatchObject({ message: "Finding not found", details: { field: "basis.id" } });
    const noAssumption = await post({ ...subscribers, metric: "Guessed", basis: { kind: "assumption", id: UNKNOWN_ID } });
    expect(noAssumption.res.status).toBe(404);
    expect(noAssumption.body.error.details).toMatchObject({ field: "basis.id" });
  });

  /** D8: *unmeasured* is derived, never stored — a platform reading with nobody connected is a number nobody is reading. */
  it("marks a platform measurement with no connection unmeasured, and clears the mark once a connection is named", async () => {
    const created = await post({ ...subscribers, measurement: { kind: "platform", cadence: "daily" } });
    expect(created.res.status).toBe(201);
    expect(created.body).toMatchObject({ measurement: { kind: "platform", cadence: "daily", connectionId: null }, unmeasured: true });

    const { connection } = await aConnection(ctx, { companyId });
    const patched = await ctx.request("PATCH", one(created.body.id), { measurement: { kind: "platform", cadence: "daily", connectionId: connection.id } });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ measurement: { kind: "platform", cadence: "daily", connectionId: connection.id }, unmeasured: false });

    // A connection from nowhere is refused by name, so the column never points outside the company.
    const refused = await ctx.request("PATCH", one(created.body.id), { measurement: { kind: "platform", cadence: "daily", connectionId: UNKNOWN_ID } });
    expect(refused.status).toBe(404);
    expect((await refused.json()).error).toMatchObject({ message: "Tool connection not found", details: { field: "measurement.connectionId" } });
  });

  /** D9: the fact the number rested on was replaced, so the target may no longer follow from it. The mark is the evidence's, joined on at read time. */
  it("marks a key result stale once the finding it rests on is superseded", async () => {
    const first = await ctx.services.evidence.recordFinding(companyId, { statement: "Shorts pay from a creator pool", appliesTo: "Revenue", confidence: 4 });
    const created = await post({ ...subscribers, metric: "Shorts revenue", unit: "usd", basis: { kind: "finding", id: first.id } });
    expect(created.body.stale).toBe(false);

    await ctx.services.evidence.recordFinding(companyId, { statement: "Shorts pay per RPM on views again", appliesTo: "Revenue", confidence: 5, supersedesId: first.id });

    const list = await (await ctx.request("GET", under())).json();
    expect(list.items.map((k: { id: string; stale: boolean }) => [k.id, k.stale])).toEqual([[created.body.id, true]]);
    // The same mark on a single read, and on an edit's answer: the join is in the service, not in one route.
    expect((await ctx.services.keyResults.get(companyId, created.body.id)).stale).toBe(true);
    expect((await (await ctx.request("PATCH", one(created.body.id), { target: 900 })).json()).stale).toBe(true);
    // And on the goal page, which is where the number is read in full: a read that showed every number as fine
    // would be the one place the mark went missing.
    const goal = await (await ctx.request("GET", `/api/v1/companies/${companyId}/goals/${goalId}`)).json();
    expect(goal.keyResults.map((k: { metric: string; stale: boolean }) => [k.metric, k.stale])).toEqual([["Shorts revenue", true]]);
  });

  it("sets and clears an owner, and refuses an owner from outside the company", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const a = await post(subscribers);
    const owned = await ctx.request("PATCH", one(a.body.id), { owner: { kind: "agent", id: agent.id } });
    expect(owned.status).toBe(200);
    expect((await owned.json()).owner).toEqual({ kind: "agent", id: agent.id });
    const cleared = await ctx.request("PATCH", one(a.body.id), { owner: null });
    expect((await cleared.json()).owner).toBeNull();
    expect((await ctx.request("PATCH", one(a.body.id), { owner: { kind: "agent", id: UNKNOWN_ID } })).status).toBe(404);
  });

  it("scopes everything by company: a goal or key result from elsewhere is not found", async () => {
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const a = await post(subscribers);
    expect((await ctx.request("GET", under(goalId, other.id))).status).toBe(404);
    expect((await ctx.request("POST", under(goalId, other.id), subscribers)).status).toBe(404);
    expect((await ctx.request("POST", under(UNKNOWN_ID), subscribers)).status).toBe(404);
    expect((await ctx.request("PATCH", one(a.body.id, other.id), { target: 5 })).status).toBe(404);
    expect((await ctx.request("DELETE", one(a.body.id, other.id))).status).toBe(404);
    expect((await ctx.request("DELETE", one(UNKNOWN_ID))).status).toBe(404);
  });
});

describe("a reading of the number", () => {
  const progress = (id: string, body: Record<string, unknown>, company = companyId) => ctx.request("POST", `${one(id, company)}/progress`, body);
  /** Oldest first: the row the join picks is the newest, and the ones before it are what a review reads. */
  const readings = (id: string) =>
    ctx.db
      .select()
      .from(keyResultProgress)
      .where(and(eq(keyResultProgress.companyId, companyId), eq(keyResultProgress.keyResultId, id)))
      .orderBy(keyResultProgress.recordedAt);

  /** The history is the point: `current` alone cannot say whether a figure moved or was moved, nor by how much since last week. */
  it("appends a reading, moves current to it, and hands the latest one back", async () => {
    const a = await post(subscribers);
    const first = await progress(a.body.id, { value: 120, source: "boss", note: "She counted them on the channel page" });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ id: a.body.id, current: 120, latestProgress: { value: 120, source: "boss" } });

    // A value may fall: a number that only ever rises is not a measurement.
    const second = await progress(a.body.id, { value: 95, source: "agent_report" });
    expect(second.status).toBe(200);
    const after = await second.json();
    expect(after).toMatchObject({ current: 95, latestProgress: { value: 95, source: "agent_report" } });
    expect(Date.parse(after.latestProgress.at)).toBeGreaterThan(Date.now() - 60_000);

    // Both readings are kept — the history is never edited — and each is recorded under the operator who reported it.
    const rows = await readings(a.body.id);
    expect(rows.map((row) => [Number(row.value), row.source, row.note])).toEqual([
      [120, "boss", "She counted them on the channel page"],
      [95, "agent_report", ""],
    ]);
    expect(rows.every((row) => row.recordedByKind === "user" && row.recordedById === ctx.operator.id && row.runId === null)).toBe(true);
    const list = await (await ctx.request("GET", under())).json();
    expect(list.items[0]).toMatchObject({ current: 95, latestProgress: { value: 95, source: "agent_report" } });

    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await progress(a.body.id, { value: 1, source: "boss" }, other.id)).status).toBe(404);
    expect((await progress(UNKNOWN_ID, { value: 1, source: "boss" })).status).toBe(404);
    expect((await progress(a.body.id, { source: "boss" })).status).toBe(400);
  });

  /**
   * Anybody in the company may report a number, and the row says who said it.
   *
   * This used to ask for `objectives:write` from anyone who did not own the key result. A hire on the team has the
   * standard preset and does not have it, and the Chief writes ownership into a hire's mission prose far more
   * often than into `ownsKeyResultId`, so on a live company every key result had no owner. The agent that counted
   * twenty-four taxa reported them and was refused, and the board read zero while the work was done.
   */
  it("lets any agent report a number, and records who reported it", async () => {
    const chief = await aChiefCompany(ctx);
    const goal = (await createGoal(ctx, chief.company.id, { title: "Become the channel runners come back to" })) as { id: string };
    const theirs = (await (await ctx.request("POST", `/api/v1/companies/${chief.company.id}/goals/${goal.id}/key-results`, subscribers)).json()) as { id: string };

    const producer = (await hireAgent(ctx, chief.company.id, { role: "general", name: "Producer" })) as { id: string; apiKey: { token: string } };
    const stranger = (await hireAgent(ctx, chief.company.id, { role: "general", name: "Stranger" })) as { id: string; apiKey: { token: string } };
    const agentProgress = (token: string, id: string, body: Record<string, unknown>) => ctx.request("POST", `/api/v1/agents/me/key-results/${id}/progress`, body, asAgent(token));

    // Neither the owner nor the claim, and the reading still lands: it is a measurement, with the reporter on it.
    const byAnyone = await agentProgress(stranger.apiKey.token, theirs.id, { value: 7, source: "agent_report" });
    expect(byAnyone.status).toBe(200);
    expect(await byAnyone.json()).toMatchObject({ current: 7, latestProgress: { value: 7, source: "agent_report" } });

    await ctx.services.keyResults.setOwner(chief.company.id, theirs.id, { kind: "agent", id: producer.id });
    const owned = await agentProgress(producer.apiKey.token, theirs.id, { value: 10, source: "agent_report", note: "Ten this week" });
    expect(owned.status).toBe(200);
    expect(await owned.json()).toMatchObject({ current: 10, latestProgress: { value: 10, source: "agent_report" } });

    // The Chief has the claim, so she may report a number she does not own.
    const byChief = await agentProgress(chief.token, theirs.id, { value: 12, source: "boss" });
    expect(byChief.status).toBe(200);
    expect(await byChief.json()).toMatchObject({ current: 12, latestProgress: { value: 12, source: "boss" } });

    // The run is on the row and not on the wire: provenance for the person reading the audit, as a finding's is.
    const run = await startRun(ctx, chief.company.id, chief.chief.id, chief.conversationTaskId);
    const inRun = await ctx.request("POST", `/api/v1/agents/me/key-results/${theirs.id}/progress`, { value: 14, source: "agent_report" }, boundAgent(chief.token, run.id));
    expect(inRun.status).toBe(200);
    const rows = await ctx.db.select().from(keyResultProgress).where(eq(keyResultProgress.keyResultId, theirs.id)).orderBy(keyResultProgress.recordedAt);
    expect(rows.map((row) => [Number(row.value), row.recordedByKind, row.recordedById, row.runId])).toEqual([
      [7, "agent", stranger.id, null],
      [10, "agent", producer.id, null],
      [12, "agent", chief.chief.id, null],
      [14, "agent", chief.chief.id, run.id],
    ]);

    // A key result of nobody's, and one from another company, are both simply not found.
    expect((await agentProgress(chief.token, UNKNOWN_ID, { value: 1, source: "boss" })).status).toBe(404);
    const mine = await post(subscribers);
    expect((await agentProgress(chief.token, mine.body.id, { value: 1, source: "boss" })).status).toBe(404);
  });
});

/**
 * Changing what one number says, without redrawing the tree.
 *
 * The Chief could put a tree on the desk and report readings against it, and nothing in between. So when the
 * Boss said "that is a ceiling, not a target", her only move was to redraft the whole tree, which replaces every
 * goal under the objective. One wrong word on one number meant rewriting the company's plan.
 */
describe("PATCH /api/v1/agents/me/key-results/{id}", () => {
  it("lets the Chief turn a target into a ceiling, and refuses an agent without the claim", async () => {
    const chief = await aChiefCompany(ctx);
    const goal = (await createGoal(ctx, chief.company.id, { title: "Produce the booklet" })) as { id: string };
    const ceiling = (await (await ctx.request("POST", `/api/v1/companies/${chief.company.id}/goals/${goal.id}/key-results`, { ...subscribers, metric: "A5 booklet page ceiling", target: 40 })).json()) as { id: string; direction: string };
    // Every number written before the direction existed reads as reaching its target.
    expect(ceiling.direction).toBe("at_least");

    const amend = (token: string, body: Record<string, unknown>) => ctx.request("PATCH", `/api/v1/agents/me/key-results/${ceiling.id}`, body, asAgent(token));

    const hire = (await hireAgent(ctx, chief.company.id, { role: "general", name: "Printer" })) as { apiKey: { token: string } };
    // Deciding what a target says is writing the tree, so a hire on the standard preset cannot.
    expect((await amend(hire.apiKey.token, { direction: "at_most" })).status).toBe(403);

    const byChief = await amend(chief.token, { direction: "at_most" });
    expect(byChief.status).toBe(200);
    expect(await byChief.json()).toMatchObject({ direction: "at_most", target: 40, metric: "A5 booklet page ceiling" });
  });

  it("changes only the fields it is sent, and 404s a key result of another company", async () => {
    const chief = await aChiefCompany(ctx);
    const goal = (await createGoal(ctx, chief.company.id, { title: "Produce the booklet" })) as { id: string };
    const kr = (await (await ctx.request("POST", `/api/v1/companies/${chief.company.id}/goals/${goal.id}/key-results`, subscribers)).json()) as { id: string };

    const res = await ctx.request("PATCH", `/api/v1/agents/me/key-results/${kr.id}`, { target: 2000 }, asAgent(chief.token));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ target: 2000, metric: "Subscribers", kind: "lagging", direction: "at_least" });

    const elsewhere = await aChiefCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("PATCH", `/api/v1/agents/me/key-results/${kr.id}`, { target: 5 }, asAgent(elsewhere.token))).status).toBe(404);
  });
});

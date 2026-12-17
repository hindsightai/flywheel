import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { statusCards, tasks } from "@hindsightai/db";
import { createCompany, createTask } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

const base = () => `/api/v1/companies/${companyId}`;
const EMPTY_QUERY = { statuses: [], assigneeId: null, labelIds: [], blockedOnly: false };

const makeCard = async (query: Record<string, unknown> = EMPTY_QUERY, title = "Everything") =>
  (await (await ctx.request("POST", `${base()}/status-cards`, { title, interestPrompt: "", query })).json()) as { id: string; matchCount: number; updates: unknown[] };

describe("a status card", () => {
  it("reads an older card with an unused filter and rejects a retired selector on new cards", async () => {
    await createTask(ctx, companyId, { title: "Existing work" });
    const card = await makeCard();
    await ctx.db.update(statusCards).set({ query: { ...EMPTY_QUERY, projectId: null } }).where(eq(statusCards.id, card.id));
    const read = await (await ctx.request("GET", `${base()}/status-cards/${card.id}`)).json();
    expect(read.matchCount).toBe(1);
    expect(read.query).not.toHaveProperty("projectId");
    const refused = await ctx.request("POST", `${base()}/status-cards`, { title: "Old filter", query: { projectId: card.id } });
    expect(refused.status).toBe(400);
  });

  it("watches a structured query and counts what it matches, with no model anywhere", async () => {
    await createTask(ctx, companyId, { title: "One", status: "todo" });
    await createTask(ctx, companyId, { title: "Two", status: "done" });
    const card = await makeCard({ ...EMPTY_QUERY, statuses: ["todo"] });
    expect(card.matchCount).toBe(1);
    // D5: a card without a model is a card, not an error. Only the prose is absent.
    expect((card as unknown as { summary: string | null }).summary).toBeNull();
  });

  /**
   * Otherwise the first thing a person sees is forty rows saying "joined" about work that was already there.
   */
  it("records nothing on the refresh that makes it", async () => {
    await createTask(ctx, companyId, { title: "Already here" });
    const card = await makeCard();
    expect(card.updates).toEqual([]);
  });

  it("reports a task that joins, one that changes, and one that leaves", async () => {
    const card = await makeCard({ ...EMPTY_QUERY, statuses: ["todo"] });
    const task = (await createTask(ctx, companyId, { title: "New work", status: "todo" })) as { id: string; identifier: string };

    const joined = await (await ctx.request("POST", `${base()}/status-cards/${card.id}/refresh`)).json();
    expect(joined.changed).toBe(1);
    expect(joined.card.updates[0]).toMatchObject({ changeKind: "joined", taskIdentifier: task.identifier });

    await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { title: "New work, renamed" });
    const changed = await (await ctx.request("POST", `${base()}/status-cards/${card.id}/refresh`)).json();
    expect(changed.changed).toBe(1);
    expect(changed.card.updates[0]).toMatchObject({ changeKind: "changed" });

    await ctx.db.update(tasks).set({ status: "done" }).where(eq(tasks.id, task.id));
    const left = await (await ctx.request("POST", `${base()}/status-cards/${card.id}/refresh`)).json();
    expect(left.changed).toBe(1);
    expect(left.card.updates[0]).toMatchObject({ changeKind: "left" });
  });

  it("reports nothing when nothing moved", async () => {
    await createTask(ctx, companyId, { title: "Still here" });
    const card = await makeCard();
    expect((await (await ctx.request("POST", `${base()}/status-cards/${card.id}/refresh`)).json()).changed).toBe(0);
  });

  /**
   * A changed query watches a different set, so the old fingerprint would report the difference between two
   * questions as a change in the answer — every task in the new set as "joined", every one in the old as
   * "left", none of which happened.
   */
  it("re-baselines silently when the query changes, rather than reporting the whole set", async () => {
    await createTask(ctx, companyId, { title: "Todo one", status: "todo" });
    await createTask(ctx, companyId, { title: "Done one", status: "done" });
    const card = await makeCard({ ...EMPTY_QUERY, statuses: ["todo"] });
    const patched = await (await ctx.request("PATCH", `${base()}/status-cards/${card.id}`, { query: { ...EMPTY_QUERY, statuses: ["done"] } })).json();
    expect(patched.updates).toEqual([]);
    expect(patched.matchCount).toBe(1);
  });

  it("takes a written summary and keeps it on the card", async () => {
    const card = await makeCard();
    const written = await (await ctx.request("PUT", `${base()}/status-cards/${card.id}/summary`, { body: "Two things moved." })).json();
    expect(written.summary).toBe("Two things moved.");
    expect(written.summaryAt).toBeTruthy();
  });

  it("archives, and an archived card is out of the list unless asked for", async () => {
    const card = await makeCard();
    expect((await ctx.request("DELETE", `${base()}/status-cards/${card.id}`)).status).toBe(204);
    expect((await (await ctx.request("GET", `${base()}/status-cards`)).json()).items).toEqual([]);
    expect((await (await ctx.request("GET", `${base()}/status-cards?archived=true`)).json()).items).toHaveLength(1);
  });

  it("filters by label and by stopped", async () => {
    const label = (await (await ctx.request("POST", `${base()}/labels`, { name: "Urgent" })).json()) as { id: string };
    const tagged = (await createTask(ctx, companyId, { title: "Tagged" })) as { id: string };
    await createTask(ctx, companyId, { title: "Untagged" });
    await ctx.request("PUT", `${base()}/tasks/${tagged.id}/labels`, { labelIds: [label.id] });
    expect((await makeCard({ ...EMPTY_QUERY, labelIds: [label.id] }, "Tagged only")).matchCount).toBe(1);

    const stuck = (await createTask(ctx, companyId, { title: "Stuck" })) as { id: string };
    await ctx.db.update(tasks).set({ blockedReasonCode: "agent_paused", blockedReasonParams: { agent: "Nora" }, blockedSince: new Date() }).where(eq(tasks.id, stuck.id));
    expect((await makeCard({ ...EMPTY_QUERY, blockedOnly: true }, "Stuck only")).matchCount).toBe(1);
  });
});

describe("summary slots", () => {
  const slot = (kind: string, id: string, key: string) => `${base()}/summaries/${kind}/${id}/${key}`;

  /** "Nothing has been written here yet" is the answer, not an error. */
  it("answers with an empty slot rather than a 404", async () => {
    const empty = await (await ctx.request("GET", slot("company", "company", "weekly"))).json();
    expect(empty).toMatchObject({ scopeKind: "company", scopeId: null, slotKey: "weekly", body: "", revision: 0 });
  });

  it("keeps every version, so a reader can see what changed since they last looked", async () => {
    await ctx.request("PUT", slot("company", "company", "weekly"), { body: "First week." });
    await ctx.request("PUT", slot("company", "company", "weekly"), { body: "Second week." });
    const current = await (await ctx.request("GET", slot("company", "company", "weekly"))).json();
    expect(current).toMatchObject({ body: "Second week.", revision: 2 });
    const revisions = await (await ctx.request("GET", `${slot("company", "company", "weekly")}/revisions`)).json();
    expect(revisions.items.map((r: { body: string }) => r.body)).toEqual(["Second week.", "First week."]);
  });

  it("keeps slots apart by scope and by key", async () => {
    await ctx.request("PUT", slot("company", "company", "weekly"), { body: "The company's." });
    await ctx.request("PUT", slot("company", "company", "risks"), { body: "What is at risk." });
    expect((await (await ctx.request("GET", slot("company", "company", "weekly"))).json()).body).toBe("The company's.");
    expect((await (await ctx.request("GET", slot("company", "company", "risks"))).json()).body).toBe("What is at risk.");
  });
});

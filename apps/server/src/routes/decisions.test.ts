import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { decisions as decisionsTable } from "@hindsight-os/db";
import type { Decision, DecisionQueue, DecisionTrainingExample } from "@hindsight-os/shared";
import { asAgent, createCompany, createTask, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;

const TWO_WAYS = [
  { id: "ship", label: "Ship it" },
  { id: "hold", label: "Hold for the release" },
];

const raise = (body: Record<string, unknown> = {}) => json<Decision>("POST", "/decisions", { title: "Ship on Friday?", options: TWO_WAYS, ...body });

describe("raising and answering a decision", () => {
  it("raises one as a question, open, with the options it offers", async () => {
    const decision = await raise({ detail: "The migration is in.", urgency: "now" });
    expect(decision).toMatchObject({ title: "Ship on Friday?", detail: "The migration is in.", status: "open", urgency: "now", chosenOptionId: null, decidedAt: null });
    expect(decision.options).toEqual(TWO_WAYS);
    expect(decision.raisedBy).toEqual({ kind: "user", id: expect.any(String) });
  });

  it("answers it, and the answer names the option and keeps the sentence behind it", async () => {
    const decision = await raise();
    const decided = await json<Decision>("POST", `/decisions/${decision.id}/decide`, { optionId: "ship", reason: "The migration is in and reversible." });
    expect(decided).toMatchObject({ status: "decided", chosenOptionId: "ship", reason: "The migration is in and reversible." });
    expect(decided.decidedAt).not.toBeNull();
  });

  /** An option id nobody offered is a record of something that did not happen. */
  it("refuses an option the decision never offered", async () => {
    const decision = await raise();
    const res = await ctx.request("POST", `${base()}/decisions/${decision.id}/decide`, { optionId: "maybe", reason: "" });
    expect(res.status).toBe(400);
  });

  /**
   * A yes/no offers exactly yes and no.
   *
   * Its stored options stay empty — the product renders two buttons rather than inventing a list — but the
   * answer still has to say which, or the record of a decided decision cannot say what was decided.
   */
  it("takes yes or no on a decision with no options of its own, and nothing else", async () => {
    const decision = await raise({ options: [] });
    expect((await ctx.request("POST", `${base()}/decisions/${decision.id}/decide`, { optionId: "ship" })).status).toBe(400);
    const decided = await json<Decision>("POST", `/decisions/${decision.id}/decide`, { optionId: "no", reason: "Not this week." });
    expect(decided).toMatchObject({ status: "decided", chosenOptionId: "no" });
    const { items } = await json<{ items: DecisionTrainingExample[] }>("GET", "/decision-examples");
    expect(items[0]).toMatchObject({ chosenLabel: "no" });
  });

  it("refuses to answer one that is already answered", async () => {
    const decision = await raise();
    await ctx.request("POST", `${base()}/decisions/${decision.id}/decide`, { optionId: "ship" });
    expect((await ctx.request("POST", `${base()}/decisions/${decision.id}/decide`, { optionId: "hold" })).status).toBe(409);
  });

  it("separates dismissed from cancelled, and closes only an open one", async () => {
    const dismissed = await raise();
    expect((await json<Decision>("POST", `/decisions/${dismissed.id}/dismiss`)).status).toBe("dismissed");
    const cancelled = await raise();
    expect((await json<Decision>("POST", `/decisions/${cancelled.id}/cancel`)).status).toBe("cancelled");
    expect((await ctx.request("POST", `${base()}/decisions/${dismissed.id}/cancel`)).status).toBe(404);
  });

  /** Urgency is why the list is in the order it is: the thing needed now is not below the thing needed whenever. */
  it("lists the ones needed soonest first", async () => {
    await raise({ title: "Whenever", urgency: "whenever" });
    await raise({ title: "Now", urgency: "now" });
    await raise({ title: "Soon", urgency: "soon" });
    const { items } = await json<{ items: Decision[] }>("GET", "/decisions");
    expect(items.map((item) => item.title)).toEqual(["Now", "Soon", "Whenever"]);
  });

  it("names the task a decision is about, by its identifier rather than its id", async () => {
    const task = (await createTask(ctx, companyId, { title: "The release" })) as { id: string; identifier: string };
    const decision = await raise({ taskId: task.id });
    expect(decision.taskIdentifier).toBe(task.identifier);
  });

  it("counts what is waiting, what was answered today, and how long the oldest has waited", async () => {
    const first = await raise({ title: "First" });
    await raise({ title: "Second" });
    await ctx.request("POST", `${base()}/decisions/${first.id}/decide`, { optionId: "ship" });
    const stats = await json<{ open: number; decidedToday: number; oldestOpenAt: string | null }>("GET", "/decisions/stats");
    expect(stats).toMatchObject({ open: 1, decidedToday: 1 });
    expect(stats.oldestOpenAt).not.toBeNull();
  });
});

describe("one answer for several questions", () => {
  it("answers a whole set in one act, and remembers each one", async () => {
    const a = await raise({ title: "Ship A?" });
    const b = await raise({ title: "Ship B?" });
    const { decided } = await json<{ decided: Decision[] }>("POST", "/decisions/bundle-decide", { decisionIds: [a.id, b.id], optionId: "ship", reason: "Same release." });
    expect(decided.map((item) => item.status)).toEqual(["decided", "decided"]);
    const { items } = await json<{ items: DecisionTrainingExample[] }>("GET", "/decision-examples");
    expect(items.map((item) => item.question).sort()).toEqual(["Ship A?", "Ship B?"]);
  });

  /**
   * All or none.
   *
   * A bundle that answered four and refused the fifth would leave somebody to work out which four, which is
   * worse than refusing all five and saying which one did not fit.
   */
  it("writes nothing at all when one member does not offer the chosen option", async () => {
    const a = await raise({ title: "Ship A?" });
    const b = await raise({ title: "Different question", options: [{ id: "later", label: "Later" }] });
    const res = await ctx.request("POST", `${base()}/decisions/bundle-decide`, { decisionIds: [a.id, b.id], optionId: "ship" });
    expect(res.status).toBe(400);
    expect((await json<Decision>("GET", `/decisions/${a.id}`)).status).toBe("open");
    expect((await json<{ items: DecisionTrainingExample[] }>("GET", "/decision-examples")).items).toEqual([]);
  });

  it("refuses the set when one of them is already answered", async () => {
    const a = await raise({ title: "Ship A?" });
    const b = await raise({ title: "Ship B?" });
    await ctx.request("POST", `${base()}/decisions/${b.id}/decide`, { optionId: "ship" });
    expect((await ctx.request("POST", `${base()}/decisions/bundle-decide`, { decisionIds: [a.id, b.id], optionId: "ship" })).status).toBe(409);
    expect((await json<Decision>("GET", `/decisions/${a.id}`)).status).toBe("open");
  });
});

describe("putting a decision off", () => {
  /**
   * Snoozing is per person, so the filter is too: one operator putting a question off must not hide it from
   * the colleague who was going to answer it. Only one person exists in a local instance, so what this can
   * prove here is the half that matters — that a snooze hides it until it is due and not after.
   */
  it("holds a snoozed decision back until it is due, then shows it again", async () => {
    const decision = await raise();
    const later = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await ctx.request("PUT", `${base()}/decisions/${decision.id}/triage`, { snoozedUntil: later, note: "After the standup." });
    expect((await json<{ items: Decision[] }>("GET", "/decisions")).items).toEqual([]);

    const past = new Date(Date.now() - 60 * 1000).toISOString();
    const woken = await json<Decision>("PUT", `/decisions/${decision.id}/triage`, { snoozedUntil: past });
    expect(woken.snoozedUntil).not.toBeNull();
    expect((await json<{ items: Decision[] }>("GET", "/decisions")).items.map((item) => item.id)).toEqual([decision.id]);
  });

  it("clears a snooze", async () => {
    const decision = await raise();
    await ctx.request("PUT", `${base()}/decisions/${decision.id}/triage`, { snoozedUntil: new Date(Date.now() + 3_600_000).toISOString() });
    await ctx.request("PUT", `${base()}/decisions/${decision.id}/triage`, { snoozedUntil: null });
    expect((await json<{ items: Decision[] }>("GET", "/decisions")).items.map((item) => item.id)).toEqual([decision.id]);
  });
});

describe("queues", () => {
  const makeQueue = (body: Record<string, unknown> = {}) =>
    json<DecisionQueue>("POST", "/decision-queues", { key: "release-readiness", name: "Release readiness", ...body });

  it("is addressed by its key, which is what appears in the URL", async () => {
    const queue = await makeQueue();
    expect(queue.key).toBe("release-readiness");
    expect((await json<{ items: Decision[] }>("GET", "/decision-queues/release-readiness/items")).items).toEqual([]);
  });

  it("refuses a second queue with the same key", async () => {
    await makeQueue();
    expect((await ctx.request("POST", `${base()}/decision-queues`, { key: "release-readiness", name: "Again" })).status).toBe(409);
  });

  /** A rule that claims a decision claims it when it is raised, not on some later sweep. */
  it("files a newly raised decision into every queue whose rule claims it", async () => {
    await makeQueue({ seedRule: { urgency: "now", raisedByKind: null } });
    const urgent = await raise({ title: "Needed now", urgency: "now" });
    await raise({ title: "Needed whenever", urgency: "whenever" });
    const { items } = await json<{ items: Decision[] }>("GET", "/decision-queues/release-readiness/items");
    expect(items.map((item) => item.id)).toEqual([urgent.id]);
  });

  /** Otherwise a queue is empty and useless until the next decision happens to be raised. */
  it("fills a new queue from what is already open", async () => {
    const urgent = await raise({ title: "Needed now", urgency: "now" });
    const queue = await makeQueue({ seedRule: { urgency: "now", raisedByKind: null } });
    expect(queue.openCount).toBe(1);
    expect((await json<{ items: Decision[] }>("GET", "/decision-queues/release-readiness/items")).items.map((item) => item.id)).toEqual([urgent.id]);
  });

  /**
   * The chip on the card.
   *
   * Paperclip's decision card names the gate it came through in a monospace chip. Ours arrive into queues,
   * so the queue is the gate — which means the decision has to carry its queues, not only the queue its
   * decisions.
   */
  it("tells each decision which queues it is in, so the card can name its gate", async () => {
    await makeQueue({ seedRule: { urgency: "now", raisedByKind: null } });
    const urgent = await raise({ title: "Needed now", urgency: "now" });
    expect((await json<Decision>("GET", `/decisions/${urgent.id}`)).queueKeys).toEqual(["release-readiness"]);
    expect((await json<{ items: Decision[] }>("GET", "/decisions")).items[0]?.queueKeys).toEqual(["release-readiness"]);
  });

  it("files one by hand, and takes it out again, without touching the decision", async () => {
    await makeQueue();
    const decision = await raise();
    await ctx.request("PUT", `${base()}/decision-queues/release-readiness/items/${decision.id}`);
    expect((await json<{ items: Decision[] }>("GET", "/decision-queues/release-readiness/items")).items.map((item) => item.id)).toEqual([decision.id]);
    await ctx.request("DELETE", `${base()}/decision-queues/release-readiness/items/${decision.id}`);
    expect((await json<{ items: Decision[] }>("GET", "/decision-queues/release-readiness/items")).items).toEqual([]);
    expect((await json<Decision>("GET", `/decisions/${decision.id}`)).status).toBe("open");
  });

  /**
   * Adds, never removes.
   *
   * A decision somebody filed by hand is their filing, and a rule change must not quietly undo it — which is
   * also why taking one out is its own explicit act.
   */
  it("keeps a hand-filed decision when the rule is rerun and would not have claimed it", async () => {
    await makeQueue({ seedRule: { urgency: "now", raisedByKind: null } });
    const quiet = await raise({ title: "Needed whenever", urgency: "whenever" });
    await ctx.request("PUT", `${base()}/decision-queues/release-readiness/items/${quiet.id}`);
    const reseeded = await json<DecisionQueue>("POST", "/decision-queues/release-readiness/reseed");
    expect(reseeded.openCount).toBe(1);
    expect((await json<{ items: Decision[] }>("GET", "/decision-queues/release-readiness/items")).items.map((item) => item.id)).toEqual([quiet.id]);
  });

  it("counts only what is open in it", async () => {
    await makeQueue();
    const decision = await raise();
    await ctx.request("PUT", `${base()}/decision-queues/release-readiness/items/${decision.id}`);
    expect((await json<{ items: DecisionQueue[] }>("GET", "/decision-queues")).items[0]?.openCount).toBe(1);
    await ctx.request("POST", `${base()}/decisions/${decision.id}/decide`, { optionId: "ship" });
    expect((await json<{ items: DecisionQueue[] }>("GET", "/decision-queues")).items[0]?.openCount).toBe(0);
  });

  it("removes a queue and leaves its decisions alone", async () => {
    await makeQueue();
    const decision = await raise();
    await ctx.request("PUT", `${base()}/decision-queues/release-readiness/items/${decision.id}`);
    expect((await ctx.request("DELETE", `${base()}/decision-queues/release-readiness`)).status).toBe(204);
    expect((await json<Decision>("GET", `/decisions/${decision.id}`)).status).toBe("open");
    expect((await ctx.request("GET", `${base()}/decision-queues/release-readiness/items`)).status).toBe(404);
  });
});

describe("retention", () => {
  const backdate = (id: string, days: number) =>
    ctx.db
      .update(decisionsTable)
      .set({ decidedAt: sql`now() - (${days} || ' days')::interval` })
      .where(and(eq(decisionsTable.id, id), eq(decisionsTable.companyId, companyId)));

  it("has a policy before anybody sets one, and off is the default", async () => {
    expect(await json<{ keepDecidedDays: number; autoArchive: boolean }>("GET", "/decisions-retention")).toMatchObject({ keepDecidedDays: 90, autoArchive: false });
  });

  it("changes one field without clearing the other", async () => {
    await ctx.request("PATCH", `${base()}/decisions-retention`, { keepDecidedDays: 7 });
    await ctx.request("PATCH", `${base()}/decisions-retention`, { autoArchive: true });
    expect(await json<{ keepDecidedDays: number; autoArchive: boolean }>("GET", "/decisions-retention")).toMatchObject({ keepDecidedDays: 7, autoArchive: true });
  });

  /** The proposal is shown before anything is hidden, which is the whole point of it being a proposal. */
  it("proposes exactly what is past the horizon, and archives exactly that", async () => {
    await ctx.request("PATCH", `${base()}/decisions-retention`, { keepDecidedDays: 7 });
    const old = await raise({ title: "Long settled" });
    const recent = await raise({ title: "Settled yesterday" });
    for (const id of [old.id, recent.id]) await ctx.request("POST", `${base()}/decisions/${id}/decide`, { optionId: "ship" });
    await backdate(old.id, 30);
    await backdate(recent.id, 1);

    const proposal = await json<{ items: Decision[]; keepDecidedDays: number }>("GET", "/decisions-retention/proposal");
    expect(proposal.keepDecidedDays).toBe(7);
    expect(proposal.items.map((item) => item.id)).toEqual([old.id]);

    expect(await json<{ archived: number }>("POST", "/decisions-retention/archive")).toEqual({ archived: 1 });
    expect((await json<Decision>("GET", `/decisions/${old.id}`)).archivedAt).not.toBeNull();
    expect((await json<Decision>("GET", `/decisions/${recent.id}`)).archivedAt).toBeNull();
  });

  it("never proposes one that is still open, however old", async () => {
    await ctx.request("PATCH", `${base()}/decisions-retention`, { keepDecidedDays: 1 });
    const open = await raise();
    await ctx.db.update(decisionsTable).set({ createdAt: sql`now() - interval '400 days'` }).where(eq(decisionsTable.id, open.id));
    expect((await json<{ items: Decision[] }>("GET", "/decisions-retention/proposal")).items).toEqual([]);
  });

  it("keeps an archived decision out of the list but still on the record", async () => {
    const decision = await raise();
    await ctx.request("POST", `${base()}/decisions/${decision.id}/archive`);
    expect((await json<{ items: Decision[] }>("GET", "/decisions")).items).toEqual([]);
    expect((await json<{ items: Decision[] }>("GET", "/decisions?archived=true")).items.map((item) => item.id)).toEqual([decision.id]);
    await ctx.request("DELETE", `${base()}/decisions/${decision.id}/archive`);
    expect((await json<{ items: Decision[] }>("GET", "/decisions")).items.map((item) => item.id)).toEqual([decision.id]);
  });
});

describe("the summary model, which is allowed to be absent", () => {
  /** D5: with nothing configured every endpoint still answers. Nothing here is required to decide anything. */
  it("answers with no model chosen, and says so when asked to test one", async () => {
    expect(await json<{ current: unknown }>("GET", "/decisions-model")).toEqual({ current: null });
    expect(await json<{ ok: boolean; reason: string }>("POST", "/decisions-model/test")).toEqual({ ok: false, harnessKind: null, reason: "no_model_chosen" });
    // And the rest of the feature works anyway.
    expect((await raise()).status).toBe("open");
  });

  it("offers only harnesses this instance has, and refuses one it does not", async () => {
    const { items } = await json<{ items: { harnessKind: string }[] }>("GET", "/decisions-model/availability");
    expect(items.length).toBeGreaterThan(0);
    expect((await ctx.request("PUT", `${base()}/decisions-model`, { harnessKind: "a-model-nobody-installed" })).status).toBe(400);
  });

  /** Every change is a row, so the newest is the setting and nothing is lost to the next choice. */
  it("keeps every choice, newest first", async () => {
    const kind = (await json<{ items: { harnessKind: string }[] }>("GET", "/decisions-model/availability")).items[0]?.harnessKind as string;
    await ctx.request("PUT", `${base()}/decisions-model`, { harnessKind: kind, note: "First go" });
    await ctx.request("PUT", `${base()}/decisions-model`, { harnessKind: kind, note: "Second go" });
    expect((await json<{ current: { note: string } }>("GET", "/decisions-model")).current.note).toBe("Second go");
    expect((await json<{ items: { note: string }[] }>("GET", "/decisions-model/history")).items.map((item) => item.note)).toEqual(["Second go", "First go"]);
  });
});

describe("what was learned", () => {
  it("writes an example on every answer, with the option's label rather than its id", async () => {
    const decision = await raise();
    await ctx.request("POST", `${base()}/decisions/${decision.id}/decide`, { optionId: "hold", reason: "The migration is not reversible." });
    const { items } = await json<{ items: DecisionTrainingExample[] }>("GET", "/decision-examples");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ question: "Ship on Friday?", chosenLabel: "Hold for the release", reason: "The migration is not reversible.", decisionId: decision.id });
  });

  /** The point of keeping them: the same question, asked again, has an answer already. */
  it("finds the prior answer to the same question", async () => {
    const first = await raise();
    await ctx.request("POST", `${base()}/decisions/${first.id}/decide`, { optionId: "ship", reason: "It was ready." });
    const again = await raise();
    expect(await json<DecisionTrainingExample | null>("GET", `/decisions/${again.id}/prior-answer`)).toMatchObject({ chosenLabel: "Ship it", reason: "It was ready." });
  });

  it("has no prior answer for a question nobody has answered", async () => {
    const decision = await raise({ title: "Something new?" });
    expect(await json<DecisionTrainingExample | null>("GET", `/decisions/${decision.id}/prior-answer`)).toBeNull();
  });

  it("takes one written by hand, corrects it, and forgets it", async () => {
    const written = await json<DecisionTrainingExample>("POST", "/decision-examples", { question: "Deploy on a Friday?", chosenLabel: "No", reason: "Nobody is around to fix it." });
    expect(written.decisionId).toBeNull();
    const fixed = await json<DecisionTrainingExample>("PATCH", `/decision-examples/${written.id}`, { reason: "Nobody is around on Saturday." });
    expect(fixed).toMatchObject({ question: "Deploy on a Friday?", chosenLabel: "No", reason: "Nobody is around on Saturday." });
    expect((await ctx.request("DELETE", `${base()}/decision-examples/${written.id}`)).status).toBe(204);
    expect((await ctx.request("GET", `${base()}/decision-examples/${written.id}`)).status).toBe(404);
  });

  /**
   * The export carries the question, the answer and the sentence behind it — and no ids.
   *
   * An export full of uuids from an instance somebody no longer runs is a file nothing can read, which is the
   * opposite of what keeping these is for.
   */
  it("exports JSON Lines with the text and nothing identifying", async () => {
    const decision = await raise();
    await ctx.request("POST", `${base()}/decisions/${decision.id}/decide`, { optionId: "ship", reason: "Ready." });
    const res = await ctx.app.request(`${base()}/decision-examples/export.jsonl`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    const lines = (await res.text()).trim().split("\n");
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(line).toMatchObject({ question: "Ship on Friday?", answer: "Ship it", reason: "Ready." });
    expect(Object.keys(line).sort()).toEqual(["answer", "decidedAt", "detail", "question", "reason"]);
  });

  it("previews the first lines of that same file", async () => {
    const decision = await raise();
    await ctx.request("POST", `${base()}/decisions/${decision.id}/decide`, { optionId: "ship" });
    const preview = await json<{ total: number; lines: string[] }>("GET", "/decision-examples/preview");
    expect(preview.total).toBe(1);
    expect(JSON.parse(preview.lines[0] as string)).toMatchObject({ question: "Ship on Friday?" });
  });
});

/**
 * The case the table exists for: an agent reaching a choice it is not allowed to make.
 *
 * It raises, a person answers. Raising is `tasks:write` — the work capability — and answering is
 * `decisions:answer`, which is authority. The two are deliberately not the same capability.
 */
describe("an agent raising a decision", () => {
  /** The company route is the operator's; an agent raises at its own door, like every other write it makes. */
  it("is refused on the operator's route and taken at the agent's own door", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    expect((await ctx.request("POST", `${base()}/decisions`, { title: "Ship?" }, asAgent(agent.apiKey.token))).status).toBe(403);
    expect((await ctx.request("POST", "/api/v1/agents/me/decisions", { title: "Ship?" }, asAgent(agent.apiKey.token))).status).toBe(201);
  });

  it("records the agent as the raiser, and leaves the answer to a person", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const res = await ctx.request("POST", "/api/v1/agents/me/decisions", { title: "Ship on Friday?", options: TWO_WAYS, urgency: "now" }, asAgent(agent.apiKey.token));
    expect(res.status).toBe(201);
    const raised = (await res.json()) as Decision;
    expect(raised.raisedBy).toEqual({ kind: "agent", id: agent.id });
    expect(raised.status).toBe("open");

    // And the operator answers it, which is the whole point of it being here.
    expect((await json<Decision>("POST", `/decisions/${raised.id}/decide`, { optionId: "ship" })).status).toBe("decided");

    // The agent comes back for the answer and the sentence behind it, and sees only its own: the operator's
    // own question is in the same company and is none of its business.
    const operators = await raise({ title: "The operator's own question?" });
    const mine = (await (await ctx.request("GET", "/api/v1/agents/me/decisions", undefined, asAgent(agent.apiKey.token))).json()) as { items: Decision[] };
    expect(mine.items.map((item) => item.id)).toEqual([raised.id]);
    expect(mine.items.map((item) => item.id)).not.toContain(operators.id);
    expect(mine.items[0]).toMatchObject({ status: "decided", chosenOptionId: "ship" });
  });

  /**
   * Raising needs the same claim as asking for an approval, and an agent the operator has not granted it is
   * refused with that sentence rather than silently allowed.
   */
  it("refuses an agent that has not been granted the claim", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    // The review preset grants nothing; no extra claims means the claim gate is the first thing in the way.
    await ctx.request("PATCH", `${base()}/agents/${agent.id}/trust`, { preset: "low_trust_review", extraClaims: [], boundary: { allowedToolClasses: [], projectIds: [], taskIds: [] } });
    const res = await ctx.request("POST", "/api/v1/agents/me/decisions", { title: "Ship?" }, asAgent(agent.apiKey.token));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "missing_claim" } });
  });

  /**
   * A reviewed agent must not raise a question about work outside its boundary.
   *
   * The boundary only exists for an agent the operator put under review — `assertInsideBoundary` returns at
   * once when there is none — so the test puts one there, exactly as `agent-claims.test.ts` does. Checked for
   * the same reason an approval's task is: a question naming a task is a question about that task.
   */
  it("refuses a reviewed agent a decision about a task outside its boundary, and takes one inside it", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const mine = (await createTask(ctx, companyId, { title: "Mine", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const theirs = (await createTask(ctx, companyId, { title: "Not mine" })) as { id: string };
    await ctx.request("PATCH", `${base()}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      extraClaims: ["governance:approvals:request"],
      boundary: { allowedToolClasses: [], projectIds: [], taskIds: [mine.id] },
    });

    const outside = await ctx.request("POST", "/api/v1/agents/me/decisions", { title: "Ship theirs?", taskId: theirs.id }, asAgent(agent.apiKey.token));
    expect(outside.status).toBe(403);
    expect(await outside.json()).toMatchObject({ error: { code: "outside_boundary" } });
    expect((await ctx.request("POST", "/api/v1/agents/me/decisions", { title: "Ship mine?", taskId: mine.id }, asAgent(agent.apiKey.token))).status).toBe(201);
  });

  /** A queue rule can say "only the ones an agent raised", which is the filter people actually want. */
  it("is claimed by a queue whose rule names who raised it", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    await json<unknown>("POST", "/decision-queues", { key: "from-agents", name: "Raised by agents", seedRule: { urgency: null, raisedByKind: "agent" } });
    const fromAgent = (await (await ctx.request("POST", "/api/v1/agents/me/decisions", { title: "Agent's question?" }, asAgent(agent.apiKey.token))).json()) as Decision;
    await raise({ title: "A person's question?" });
    const { items } = await json<{ items: Decision[] }>("GET", "/decision-queues/from-agents/items");
    expect(items.map((item) => item.id)).toEqual([fromAgent.id]);
  });
});

/**
 * The service's methods call each other through a named binding, not through `this`.
 *
 * The agent door takes a narrowed `Pick<DecisionService, ...>`, which is exactly the shape somebody
 * destructures — and a method that reached its neighbour through `this` would throw there and nowhere else.
 * So this calls `create` detached from the object and checks the queue seeding, which is the call that would
 * have been lost.
 */
describe("the service, called detached from its object", () => {
  it("still seeds the queues when create is destructured off the service", async () => {
    await json<unknown>("POST", "/decision-queues", { key: "all-of-them", name: "Everything", seedRule: { urgency: null, raisedByKind: null } });
    const { create } = ctx.services.decisions;
    const raised = await create(companyId, { title: "Detached?", detail: "", options: [], urgency: "soon", taskId: null }, null);
    expect(raised.queueKeys).toEqual(["all-of-them"]);
  });
});

describe("another company's decisions", () => {
  it("cannot be read or answered from this one", async () => {
    const decision = await raise();
    const other = (await createCompany(ctx, { name: "Elsewhere", slug: "elsewhere" })).id;
    expect((await ctx.request("GET", `/api/v1/companies/${other}/decisions/${decision.id}`)).status).toBe(404);
    expect((await ctx.request("POST", `/api/v1/companies/${other}/decisions/${decision.id}/decide`, { optionId: "ship" })).status).toBe(404);
  });
});

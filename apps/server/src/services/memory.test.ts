import { eq } from "drizzle-orm";
import { agents as agentsTable, newId, taskActivity, tasks as tasksTable } from "@hindsight-os/db";
import { HindsightError, type RetainItem } from "@hindsight-os/hindsight-client";
import { MeasureDefine, type Pipeline } from "@hindsight-os/shared";
import { asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, silentLog, type TestContext } from "../test/harness";

// Spec §7a and Part 5, through the fake: recall at run start, and each event retained once with a stable id.
let ctx: TestContext;
let companyId: string;
let agentId: string;
let agentKey: string;
const bankId = "hos-acme";
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const hired = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
  agentId = hired.id;
  agentKey = hired.apiKey.token;
});
afterAll(() => ctx.close());

const me = () => ({ kind: "agent" as const, id: agentId });
const run = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};
const base = () => `/api/v1/companies/${companyId}`;
const comment = (taskId: string, body: string, headers?: Record<string, string>) => ctx.request("POST", `${base()}/tasks/${taskId}/comments`, { body }, headers);
/** Retains run after the write commits (fire-and-forget), so wait for the fake bank to hold `n` items, bounded. */
async function retained(n: number) {
  const deadline = Date.now() + 2000;
  for (;;) {
    const items = ctx.hindsight.retained(bankId);
    if (items.length >= n || Date.now() > deadline) return items;
    await new Promise((r) => setTimeout(r, 10));
  }
}
/** Wait for an item with this document id, bounded. */
async function retainedAs(documentId: string): Promise<RetainItem | undefined> {
  const deadline = Date.now() + 2000;
  for (;;) {
    const item = ctx.hindsight.retained(bankId).find((i) => i.documentId === documentId);
    if (item || Date.now() > deadline) return item;
    await new Promise((r) => setTimeout(r, 10));
  }
}
/** Every item whose document id starts with `prefix`. */
const retainedWith = (prefix: string) => ctx.hindsight.retained(bankId).filter((i) => i.documentId?.startsWith(prefix));
const settle = () => new Promise((r) => setTimeout(r, 50));
/** Wait for the fake bank to hold a mental model with this id, bounded. Model creation runs after the commit. */
async function modelAs(id: string) {
  const deadline = Date.now() + 2000;
  for (;;) {
    const model = ctx.hindsight.banks.get(bankId)?.models.get(id);
    if (model || Date.now() > deadline) return model;
    await new Promise((r) => setTimeout(r, 10));
  }
}
const createdModels = () => ctx.hindsight.calls.filter((c) => c.operation === "createMentalModel").length;

describe("memory underneath", () => {
  it("a run's prompt carries what was retained in the agent's read scope, and the run log records only the count", async () => {
    await ctx.hindsight.retain(bankId, [{ content: "The ICP dislikes jargon.", tags: ["agent:writer", "company", "kind:feedback"], scopes: [["agent:writer"], ["company"]], documentId: null }]);
    const t = await createTask(ctx, companyId, { title: "Write the jargon-free hook", assignee: me(), status: "todo" });
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.prompt).toContain("## What you and your team already know");
    expect(call.prompt).toContain("- The ICP dislikes jargon.");
    const runRow = (await (await ctx.request("GET", `${base()}/runs?taskId=${t.id}`)).json()).items[0];
    const events = await (await ctx.request("GET", `${base()}/runs/${runRow.id}/events`)).json();
    const built = events.items.find((e: { kind: string; data: { message?: string } }) => e.kind === "system" && e.data.message === "prompt built");
    expect(built.data.memories).toBe(1);
    expect(JSON.stringify(built.data)).not.toContain("jargon");
  });

  it("a person's comment on an agent's task is retained once, as comment:<id>, with the scope tags and kind:feedback", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_progress" });
    const posted = await comment(t.id, "Less jargon, please.");
    expect(posted.status).toBe(201);
    const id = (await posted.json()).id as string;
    const items = await retained(1);
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      content: "Less jargon, please.",
      tags: ["agent:writer", "company", `task:${t.identifier}`, `person:${ctx.operator.id}`, "kind:feedback"],
      scopes: [["agent:writer"], ["company"]],
      context: `operator comment on ${t.identifier}`,
      documentId: `comment:${id}`,
    });
  });

  it("a person's comment on a task nobody holds is retained in the company scope", async () => {
    const t = await createTask(ctx, companyId, { title: "Unassigned" });
    const id = (await (await comment(t.id, "Nobody holds this yet.")).json()).id as string;
    const item = await retainedAs(`comment:${id}`);
    expect(item).toMatchObject({ tags: ["company", `task:${t.identifier}`, `person:${ctx.operator.id}`, "kind:feedback"], scopes: [["company"]] });
  });

  it("a person's comment queued behind a running run is retained when the next run delivers it", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    expect((await ctx.request("POST", `${base()}/tasks/${t.id}/queued-comments`, { body: "Lead with the offer.", mode: "interrupt" })).status).toBe(201);
    await ctx.runtime.drain(); // the interrupt cancelled the run; nothing is retained until the comment is delivered
    expect(ctx.hindsight.retained(bankId)).toHaveLength(0);
    ctx.fakeAdapter.behave({});
    await run();
    const items = await retained(1);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ content: "Lead with the offer.", tags: expect.arrayContaining(["agent:writer", `task:${t.identifier}`, "kind:feedback"]), context: `operator comment on ${t.identifier}` });
    expect(items[0]!.documentId).toMatch(/^comment:/);
    expect(ctx.fakeAdapter.calls.at(-1)!.prompt).toContain("Lead with the offer.");
  });

  it("a thumbs down on an agent's comment is retained as reaction:<comment id>; a second reaction replaces it; one on a person's comment is not retained", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_progress" });
    const theirs = await (await comment(t.id, "Here is a hook with three buzzwords.", { authorization: `Bearer ${agentKey}` })).json();
    const res = await ctx.request("POST", `${base()}/comments/${theirs.id}/reaction`, { verdict: "down" });
    expect(res.status).toBe(204);
    const items = await retained(1);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      content: "The operator marked this as not helpful:\n\nHere is a hook with three buzzwords.",
      tags: expect.arrayContaining(["agent:writer", `task:${t.identifier}`, "kind:feedback"]),
      context: `operator reaction on ${t.identifier}`,
      documentId: `reaction:${theirs.id}`,
    });
    expect((await ctx.request("POST", `${base()}/comments/${theirs.id}/reaction`, { verdict: "up" })).status).toBe(204);
    await settle();
    expect(retainedWith("reaction:")).toHaveLength(1);
    expect(retainedWith("reaction:")[0]!.content).toMatch(/^The operator marked this as helpful:/);

    const mine = await (await comment(t.id, "Noted.")).json();
    await retained(2); // the person's comment itself is retained
    expect((await ctx.request("POST", `${base()}/comments/${mine.id}/reaction`, { verdict: "up" })).status).toBe(204);
    await settle();
    expect(ctx.hindsight.retained(bankId)).toHaveLength(2);
    expect((await ctx.request("POST", `${base()}/comments/${theirs.id}/reaction`, { verdict: "sideways" })).status).toBe(400);
  });

  it("an agent's own comment on its task retains nothing", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_progress" });
    expect((await comment(t.id, "On it.", { authorization: `Bearer ${agentKey}` })).status).toBe(201);
    await settle();
    expect(ctx.hindsight.retained(bankId)).toHaveLength(0);
    expect(ctx.hindsight.calls.filter((c) => c.operation === "retain")).toHaveLength(0);
  });

  it("a status change alone retains nothing", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_review" });
    expect((await ctx.request("PATCH", `${base()}/tasks/${t.id}`, { status: "todo" })).status).toBe(200);
    expect((await ctx.request("PATCH", `${base()}/tasks/${t.id}`, { status: "done" })).status).toBe(200);
    await settle();
    expect(ctx.hindsight.retained(bankId)).toHaveLength(0);
  });

  it("a Hindsight outage fails neither the person's comment nor the agent's run", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "todo" });
    ctx.hindsight.setUnreachable("down");
    expect((await comment(t.id, "Less jargon.")).status).toBe(201);
    await run();
    expect((await (await ctx.request("GET", `${base()}/runs?taskId=${t.id}`)).json()).items[0].status).toBe("completed");
    expect(ctx.fakeAdapter.calls.at(-1)!.prompt).not.toContain("## What you and your team already know");
    ctx.hindsight.setUnreachable(null);
    expect(ctx.hindsight.retained(bankId)).toHaveLength(0);
  });
});

describe("retainEvent", () => {
  const company = async () => (await ctx.db.query.companies.findFirst({ where: (t, { eq: is }) => is(t.id, companyId) }))!;

  it("adds kind:<kind>, sends the entities, and a second retain with the same id replaces the first", async () => {
    const event = { company: await company(), documentId: "verdict:t1:r1", kind: "verdict" as const, content: "A person approved it.", context: "a person's verdict", tags: ["company", "fn:battlecards"], entities: ["competitor:mem0"] };
    await ctx.services.memory.retainEvent(event);
    await ctx.services.memory.retainEvent({ ...event, content: "A person approved it, after a second look." });
    const items = ctx.hindsight.retained(bankId).filter((i) => i.documentId === "verdict:t1:r1");
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      content: "A person approved it, after a second look.",
      tags: ["company", "fn:battlecards", "kind:verdict"],
      scopes: [["company"], ["fn:battlecards"]],
      context: "a person's verdict",
      documentId: "verdict:t1:r1",
      entities: ["competitor:mem0"],
    });
    expect(ctx.hindsight.calls.filter((c) => c.operation === "retain")).toHaveLength(2);
  });

  it("logs a Hindsight failure and does not throw", async () => {
    ctx.hindsight.setUnreachable("down");
    await expect(ctx.services.memory.retainEvent({ company: await company(), documentId: "x:1", kind: "feedback", content: "c", context: "c", tags: ["company"] })).resolves.toBeUndefined();
    ctx.hindsight.setUnreachable(null);
  });
});

/** Part 5: the models a run reads, when Hindsight is slow or another caller races the create. */
describe("models under a slow or racing Hindsight", () => {
  const company = async () => (await ctx.db.query.companies.findFirst({ where: (t, { eq: is }) => is(t.id, companyId) }))!;
  const aFunction = async () => {
    const teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", agentIds: [agentId] })).id;
    return (await createBusinessFunction(ctx, companyId, { teamId, name: "Battlecards", slug: "battlecards" })).id;
  };

  it("reads the models together, each with a 1,500 ms timeout, so a slow Hindsight holds the run about 1.5 s", async () => {
    const functionId = await aFunction();
    await ctx.services.memory.createWhatWorks(companyId, functionId);
    ctx.hindsight.setMentalModelContent(bankId, `what-works-${functionId}`, "Cards that name the pricing pass.");
    await ctx.db.insert(taskActivity).values({ id: newId(), companyId, taskId: (await createTask(ctx, companyId, { title: "T", businessFunctionId: functionId })).id, actorKind: "user", actorId: ctx.operator.id, kind: "approval_decided", data: { status: "accepted" } });
    ctx.hindsight.setMentalModelDelay(5000);
    try {
      const started = Date.now();
      expect(await ctx.services.memory.learnedForRun({ company: await company(), functionId, task: null })).toEqual([]);
      expect(Date.now() - started).toBeLessThan(2500);
    } finally {
      ctx.hindsight.setMentalModelDelay(null);
    }
    // With Hindsight fast again, the same call reads What works.
    expect(await ctx.services.memory.learnedForRun({ company: await company(), functionId, task: null })).toEqual([expect.objectContaining({ name: "What works" })]);
  }, 10_000);

  it("takes a 409 from the create as a model that exists, and logs no failure", async () => {
    const functionId = await aFunction();
    const create = vi.spyOn(ctx.hindsight, "createMentalModel").mockRejectedValueOnce(new HindsightError({ operation: "createMentalModel", bankId, status: 409, message: "exists" }));
    const warn = vi.spyOn(silentLog, "warn");
    try {
      await ctx.services.memory.createWhatWorks(companyId, functionId);
      expect(create).toHaveBeenCalledTimes(1);
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("What works was not created"), expect.anything());
    } finally {
      create.mockRestore();
      warn.mockRestore();
    }
  });
});

/** Part 5: the events of a deliverable carry the team and the deliverable's identity value. */
describe("events of a deliverable", () => {
  let functionId: string;
  let cardTypeId: string;
  let reviewer: { id: string; apiKey: { token: string } };
  beforeEach(async () => {
    reviewer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Editor" })) as typeof reviewer;
    const teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", agentIds: [agentId, reviewer.id] })).id;
    const made = await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Battlecards",
      slug: "battlecards",
      traits: { reviewableOutput: true },
      deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }] }],
    });
    functionId = made.id;
    cardTypeId = made.deliverableTypes[0]!.id;
  });
  /** A card the writer filed: the task's creator is the writer agent. */
  const aCard = async () => {
    const card = (await createTask(ctx, companyId, { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" }, assignee: me() })) as { id: string; identifier: string };
    await ctx.db.update(tasksTable).set({ createdByKind: "agent", createdById: agentId }).where(eq(tasksTable.id, card.id));
    return card;
  };
  const holdEveryCard = () => ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
  const asWriter = async (taskId: string) => boundAgent(agentKey, (await startRun(ctx, companyId, agentId, taskId)).id);
  const asReviewer = async (taskId: string) => boundAgent(reviewer.apiKey.token, (await startRun(ctx, companyId, reviewer.id, taskId)).id);

  it("a comment on a card carries fn:<function slug> and the entity competitor:mem0", async () => {
    const card = await aCard();
    const id = (await (await comment(card.id, "Name the pricing.")).json()).id as string;
    const item = await retainedAs(`comment:${id}`);
    expect(item?.tags).toEqual(expect.arrayContaining(["agent:writer", "company", "fn:battlecards", `task:${card.identifier}`, "kind:feedback"]));
    expect(item?.scopes).toEqual(expect.arrayContaining([["fn:battlecards"]]));
    expect(item?.entities).toEqual(["competitor:mem0"]);
    // Task 5.5: the entity and the person are tags too, so their models read the comment. Neither is a scope.
    expect(item?.tags).toEqual(expect.arrayContaining(["competitor:mem0", `person:${ctx.operator.id}`]));
    expect(item?.scopes).not.toEqual(expect.arrayContaining([["competitor:mem0"]]));
    expect(item?.scopes).not.toEqual(expect.arrayContaining([[`person:${ctx.operator.id}`]]));
  });

  /** Part 5, Task 5.5: the models of a deliverable's identity value and of the person who decides. */
  describe("the team's models", () => {
    it("the first card for Mem0 creates What we know about Mem0; a second filing of Mem0 creates nothing; Zep gets its own", async () => {
      const first = await ctx.request("POST", `${base()}/tasks`, { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
      expect(first.status).toBe(201);
      const model = await modelAs(`entity-${functionId}-mem0`);
      expect(model).toMatchObject({ name: "What we know about Mem0", tags: ["fn:battlecards", "competitor:mem0"], maxTokens: 1500, trigger: { refreshAfterConsolidation: true } });
      expect(model?.sourceQuery).toContain("Mem0");
      const made = createdModels();

      const again = await ctx.request("POST", `${base()}/tasks`, { title: "Mem0 battlecard, again", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
      expect(again.status).toBe(200);
      await settle();
      expect(createdModels()).toBe(made);

      expect((await ctx.request("POST", `${base()}/tasks`, { title: "Zep battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Zep" } })).status).toBe(201);
      expect(await modelAs(`entity-${functionId}-zep`)).toMatchObject({ name: "What we know about Zep", tags: ["fn:battlecards", "competitor:zep"] });
    });

    it("a task with no deliverable type creates no entity model", async () => {
      await createTask(ctx, companyId, { title: "Plain work", businessFunctionId: functionId });
      await settle();
      expect([...(ctx.hindsight.banks.get(bankId)?.models.keys() ?? [])].filter((id) => id.startsWith("entity-"))).toEqual([]);
    });

    it("a person's first verdict creates What <person> sends back, and why; the verdict carries person:<user id>", async () => {
      await holdEveryCard();
      const card = await aCard();
      const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).json()).error.details.requestId);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
      const model = await modelAs(`person-${ctx.operator.id}`);
      expect(model).toMatchObject({ tags: [`person:${ctx.operator.id}`], maxTokens: 1500, trigger: { refreshAfterConsolidation: true } });
      expect(model?.name).toMatch(/^What .+ sends back, and why$/);
      expect((await retainedAs(`verdict:${card.id}:r1`))?.tags).toEqual(expect.arrayContaining([`person:${ctx.operator.id}`]));
      const made = createdModels();

      // The second verdict finds the model and creates nothing.
      expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).status).toBe(409);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {})).status).toBe(200);
      await retainedAs(`verdict:${card.id}:r2`);
      await settle();
      expect(createdModels()).toBe(made);
    });

    /**
     * Run six, fault 7: "What works" said for 14 minutes after a send-back that no card was sent back. The models
     * refresh after a consolidation, and the consolidation queued at the send-back ran 18 minutes later. A verdict
     * and a look-back now refresh the team's models at once.
     */
    it("a send-back refreshes What works, the card's model and the person's model at once", async () => {
      await holdEveryCard();
      await ctx.services.memory.createWhatWorks(companyId, functionId);
      const card = await aCard();
      await modelAs(`entity-${functionId}-mem0`);
      const refreshesOf = (id: string) => ctx.hindsight.banks.get(bankId)?.models.get(id)?.refreshes ?? 0;
      const before = { works: refreshesOf(`what-works-${functionId}`), entity: refreshesOf(`entity-${functionId}-mem0`) };
      const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).json()).error.details.requestId);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
      const deadline = Date.now() + 2000;
      while (refreshesOf(`what-works-${functionId}`) === before.works && Date.now() < deadline) await settle();
      expect(refreshesOf(`what-works-${functionId}`)).toBeGreaterThan(before.works);
      expect(refreshesOf(`entity-${functionId}-mem0`)).toBeGreaterThan(before.entity);
      // The person model exists after the first verdict. The second verdict refreshes it.
      await modelAs(`person-${ctx.operator.id}`);
      const person = refreshesOf(`person-${ctx.operator.id}`);
      expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).status).toBe(409);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing tier." })).status).toBe(200);
      const later = Date.now() + 2000;
      while (refreshesOf(`person-${ctx.operator.id}`) === person && Date.now() < later) await settle();
      expect(refreshesOf(`person-${ctx.operator.id}`)).toBeGreaterThan(person);
    });

    it("a look-back refreshes What works at once", async () => {
      await ctx.services.memory.createWhatWorks(companyId, functionId);
      const card = await aCard();
      const refreshes = () => ctx.hindsight.banks.get(bankId)?.models.get(`what-works-${functionId}`)?.refreshes ?? 0;
      const before = refreshes();
      expect((await ctx.request("POST", "/api/v1/agents/me/lookbacks", { taskId: card.id, whatWentWrong: "a", why: "b", nextTime: "c" }, asAgent(agentKey))).status).toBe(201);
      const deadline = Date.now() + 2000;
      while (refreshes() === before && Date.now() < deadline) await settle();
      expect(refreshes()).toBeGreaterThan(before);
    });

    it("a Hindsight outage does not fail the filing or the verdict, and no model is made", async () => {
      await holdEveryCard();
      ctx.hindsight.setUnreachable("down");
      try {
        const card = await aCard();
        const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).json()).error.details.requestId);
        expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {})).status).toBe(200);
        await settle();
      } finally {
        ctx.hindsight.setUnreachable(null);
      }
      expect(ctx.hindsight.banks.get(bankId)?.models.size ?? 0).toBe(0);
    });
  });

  it("a person sends a held card back, then approves it: verdict r1 and r2, then the card goes out as v1", async () => {
    await holdEveryCard();
    const card = await aCard();
    const held = await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done", resolution: "The Mem0 card is ready." }, await asWriter(card.id));
    expect(held.status).toBe(409);
    const requestId = String((await held.json()).error.details.requestId);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
    const first = await retainedAs(`verdict:${card.id}:r1`);
    expect(first).toMatchObject({ tags: expect.arrayContaining(["agent:writer", "fn:battlecards", `task:${card.identifier}`, "kind:verdict"]), entities: ["competitor:mem0"] });
    expect(first?.content).toContain("sent back for a change");
    expect(first?.content).toContain("Name the pricing.");

    // The writer tries again, which sends the same request back to the person.
    expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).status).toBe(409);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, { note: "Good." })).status).toBe(200);
    const second = await retainedAs(`verdict:${card.id}:r2`);
    expect(second?.content).toContain("approved");
    expect(second?.content).toContain("Good.");
    expect(retainedWith(`verdict:${card.id}:`)).toHaveLength(2);

    const published = await retainedAs(`deliverable:${card.id}:v1`);
    expect(published).toMatchObject({ tags: expect.arrayContaining(["fn:battlecards", `task:${card.identifier}`, "kind:published"]), entities: ["competitor:mem0"] });
    expect(published?.content).toContain("competitor: Mem0");
    expect(published?.content).toContain("The Mem0 card is ready.");
    expect(retainedWith(`deliverable:${card.id}:`)).toHaveLength(1);
  });

  it("a person refuses a held card: one verdict, nothing goes out", async () => {
    await holdEveryCard();
    const card = await aCard();
    const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).json()).error.details.requestId);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/reject`, { reason: "Wrong competitor." })).status).toBe(200);
    const verdict = await retainedAs(`verdict:${card.id}:r1`);
    expect(verdict?.content).toContain("refused");
    expect(verdict?.content).toContain("Wrong competitor.");
    await settle();
    expect(retainedWith("deliverable:")).toHaveLength(0);
  });

  it("with no hold, the writer's done sends the card out as v1, and a second send-out after a reopen is v2", async () => {
    const card = await aCard();
    expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).status).toBe(200);
    expect(await retainedAs(`deliverable:${card.id}:v1`)).toBeTruthy();
    // The writer filed it, so the writer's own done is not a review.
    expect(retainedWith("review:")).toHaveLength(0);
    expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "todo" })).status).toBe(200);
    expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" })).status).toBe(200);
    expect(await retainedAs(`deliverable:${card.id}:v2`)).toBeTruthy();
    expect(retainedWith(`deliverable:${card.id}:`)).toHaveLength(2);
  });

  it("an agent other than the filer marks the card done: review r1 passes, in the filer's scope", async () => {
    const card = await aCard();
    expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done", resolution: "Checked the sources." }, await asReviewer(card.id))).status).toBe(200);
    const review = await retainedAs(`review:${card.id}:r1`);
    expect(review).toMatchObject({ tags: expect.arrayContaining(["agent:writer", "fn:battlecards", `task:${card.identifier}`, "kind:review"]), entities: ["competitor:mem0"] });
    expect(review?.content).toContain("passed");
    expect(review?.content).toContain("Checked the sources.");
  });

  it("a Hindsight outage does not fail the person's verdict or the send-out", async () => {
    await holdEveryCard();
    const card = await aCard();
    const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).json()).error.details.requestId);
    ctx.hindsight.setUnreachable("down");
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {})).status).toBe(200);
    expect((await (await ctx.request("GET", `${base()}/tasks/${card.id}`)).json()).status).toBe("done");
    await settle();
    ctx.hindsight.setUnreachable(null);
    expect(ctx.hindsight.retained(bankId)).toHaveLength(0);
  });

  describe("in stages", () => {
    beforeEach(async () => {
      const made = (await (await ctx.request("POST", `${base()}/pipelines`, {
        key: "cards",
        name: "Cards",
        stages: [
          { key: "draft", name: "Draft", position: 0 },
          { key: "review", name: "Review", position: 1 },
        ],
      })).json()) as Pipeline;
      const draft = made.stages.find((s) => s.key === "draft")!;
      const review = made.stages.find((s) => s.key === "review")!;
      await ctx.request("PUT", `${base()}/pipelines/${made.id}/transitions`, { transitions: [{ fromStageId: draft.id, toStageId: review.id }, { fromStageId: review.id, toStageId: draft.id }] });
      expect((await ctx.request("PATCH", `${base()}/business-functions/${functionId}`, { pipelineId: made.id })).status).toBe(200);
    });
    const move = async (taskId: string, body: Record<string, unknown>, headers: Record<string, string>) => ctx.request("POST", `${base()}/tasks/${taskId}/move`, body, headers);

    it("the reviewer sends the card back to an earlier stage with a note: review r1 fails; a second send-back is r2", async () => {
      const card = await aCard();
      const writer = await asWriter(card.id);
      // Part 8: a new card starts in the first stage.
      expect((await move(card.id, { stageKey: "review", note: "Drafted." }, writer)).status).toBe(200);
      const editor = await asReviewer(card.id);
      expect((await move(card.id, { stageKey: "draft", note: "The pricing is two years old." }, editor)).status).toBe(200);
      const failed = await retainedAs(`review:${card.id}:r1`);
      expect(failed).toMatchObject({ tags: expect.arrayContaining(["agent:writer", "fn:battlecards", "kind:review"]), entities: ["competitor:mem0"] });
      expect(failed?.content).toContain("failed and went back to Draft");
      expect(failed?.content).toContain("The pricing is two years old.");

      expect((await move(card.id, { stageKey: "review", note: "Fixed the pricing." }, writer)).status).toBe(200);
      expect((await move(card.id, { stageKey: "draft", note: "Still no source." }, editor)).status).toBe(200);
      expect(await retainedAs(`review:${card.id}:r2`)).toBeTruthy();
      // The writer's own forward moves are not reviews.
      expect(retainedWith(`review:${card.id}:`)).toHaveLength(2);
    });

    it("a move back with no note is not a review", async () => {
      const card = await aCard();
      const writer = await asWriter(card.id);
      await move(card.id, { stageKey: "review" }, writer);
      expect((await move(card.id, { stageKey: "draft" }, await asReviewer(card.id))).status).toBe(200);
      await settle();
      expect(retainedWith("review:")).toHaveLength(0);
    });
  });

  /** Part 5, Task 5.3: a card that closed after a bad outcome wakes its agent to look back. */
  describe("the look-back", () => {
    const lookBacks = async (forAgent = agentId) => (await ctx.services.wakes.list(companyId, forAgent)).items.filter((w) => w.reason === "look_back");

    it("a card sent back by a person, then approved, wakes its writer with look_back on that card", async () => {
      await holdEveryCard();
      const card = await aCard();
      const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).json()).error.details.requestId);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
      expect(await lookBacks()).toHaveLength(0);
      expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).status).toBe(409);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {})).status).toBe(200);
      const woken = await lookBacks();
      expect(woken).toHaveLength(1);
      expect(woken[0]).toMatchObject({ taskId: card.id, payload: { lookBack: { identifier: card.identifier, sendBacks: 1, failedReviews: 0, notes: [{ kind: "send_back", note: "Name the pricing." }] } } });
    });

    it("a card sent back with one note and approved with another shows the send-back note in the look-back", async () => {
      await holdEveryCard();
      const card = await aCard();
      const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).json()).error.details.requestId);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
      expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).status).toBe(409);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, { note: "Good." })).status).toBe(200);
      const [woken] = await lookBacks();
      expect((woken?.payload as { lookBack: { notes: unknown[] } }).lookBack.notes).toEqual([{ kind: "send_back", note: "Name the pricing." }]);
    });

    it("a card sent back six times carries only the last five notes in its look-back", async () => {
      await holdEveryCard();
      const card = await aCard();
      const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).json()).error.details.requestId);
      for (let i = 1; i <= 6; i++) {
        expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: `Note ${i}.` })).status).toBe(200);
        expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).status).toBe(409);
      }
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {})).status).toBe(200);
      const [woken] = await lookBacks();
      const lookBack = (woken?.payload as { lookBack: { sendBacks: number; notes: Array<{ note: string }> } }).lookBack;
      expect(lookBack.sendBacks).toBe(6);
      expect(lookBack.notes.map((n) => n.note)).toEqual(["Note 2.", "Note 3.", "Note 4.", "Note 5.", "Note 6."]);
    });

    it("a card that closed clean wakes nobody to look back", async () => {
      const card = await aCard();
      expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).status).toBe(200);
      expect(await lookBacks()).toHaveLength(0);
      expect(await lookBacks(reviewer.id)).toHaveLength(0);
    });

    it("a card that failed review, then passed, wakes the agent that filed it", async () => {
      const made = (await (await ctx.request("POST", `${base()}/pipelines`, { key: "cards", name: "Cards", stages: [{ key: "draft", name: "Draft", position: 0 }, { key: "review", name: "Review", position: 1 }] })).json()) as Pipeline;
      const [draft, review] = [made.stages.find((st) => st.key === "draft")!, made.stages.find((st) => st.key === "review")!];
      await ctx.request("PUT", `${base()}/pipelines/${made.id}/transitions`, { transitions: [{ fromStageId: draft.id, toStageId: review.id }, { fromStageId: review.id, toStageId: draft.id }] });
      expect((await ctx.request("PATCH", `${base()}/business-functions/${functionId}`, { pipelineId: made.id })).status).toBe(200);
      const card = await aCard();
      const move = async (body: Record<string, unknown>, headers: Record<string, string>) => expect((await ctx.request("POST", `${base()}/tasks/${card.id}/move`, body, headers)).status).toBe(200);
      const writer = await asWriter(card.id);
      // Part 8: a new card starts in the first stage.
      await move({ stageKey: "review", note: "Drafted." }, writer);
      const editor = await asReviewer(card.id);
      await move({ stageKey: "draft", note: "The pricing is two years old." }, editor);
      await move({ stageKey: "review", note: "Fixed the pricing." }, writer);
      expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, editor)).status).toBe(200);
      const woken = await lookBacks();
      expect(woken).toHaveLength(1);
      expect(woken[0]).toMatchObject({ taskId: card.id, payload: { lookBack: { sendBacks: 0, failedReviews: 1, notes: [{ kind: "failed_review", note: "The pricing is two years old." }] } } });
      expect(await lookBacks(reviewer.id)).toHaveLength(0);
    });

    it("a card the writer filed and the editor holds wakes the writer, the maker, and not the editor", async () => {
      await holdEveryCard();
      const card = await aCard();
      await ctx.db.update(tasksTable).set({ assigneeKind: "agent", assigneeId: reviewer.id }).where(eq(tasksTable.id, card.id));
      const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asReviewer(card.id))).json()).error.details.requestId);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
      expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asReviewer(card.id))).status).toBe(409);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {})).status).toBe(200);
      expect(await lookBacks()).toHaveLength(1);
      expect(await lookBacks(reviewer.id)).toHaveLength(0);
    });

    it("a card whose filer is no longer active wakes the agent that holds it", async () => {
      await holdEveryCard();
      const card = await aCard();
      await ctx.db.update(tasksTable).set({ assigneeKind: "agent", assigneeId: reviewer.id }).where(eq(tasksTable.id, card.id));
      await ctx.db.update(agentsTable).set({ status: "retired" }).where(eq(agentsTable.id, agentId));
      const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asReviewer(card.id))).json()).error.details.requestId);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
      expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asReviewer(card.id))).status).toBe(409);
      expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {})).status).toBe(200);
      expect(await lookBacks(reviewer.id)).toHaveLength(1);
      expect(await lookBacks()).toHaveLength(0);
    });

    it("the writer's look-back is retained once as lookback:<task>:<agent>, with kind, fn tag and entity", async () => {
      const card = await aCard();
      const body = { taskId: card.id, whatWentWrong: "The pricing tier was missing.", why: "I did not read the pricing page.", nextTime: "I read the pricing page first." };
      const res = await ctx.request("POST", "/api/v1/agents/me/lookbacks", body, asAgent(agentKey));
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ taskId: card.id, documentId: `lookback:${card.id}:${agentId}` });
      const item = await retainedAs(`lookback:${card.id}:${agentId}`);
      expect(item).toMatchObject({ tags: expect.arrayContaining(["agent:writer", "fn:battlecards", `task:${card.identifier}`, "kind:lookback"]), entities: ["competitor:mem0"] });
      expect(item?.content).toContain("What went wrong: The pricing tier was missing.");
      expect(item?.content).toContain("Why: I did not read the pricing page.");
      expect(item?.content).toContain("Next time: I read the pricing page first.");
      // A second look-back on the same task replaces the first.
      expect((await ctx.request("POST", "/api/v1/agents/me/lookbacks", { ...body, nextTime: "I read the pricing page and quote it." }, asAgent(agentKey))).status).toBe(201);
      await settle();
      const kept = retainedWith(`lookback:${card.id}:`);
      expect(kept).toHaveLength(1);
      expect(kept[0]!.content).toContain("I read the pricing page and quote it.");
    });

    it("an agent that did not work or file the task is refused with 403, and nothing is retained", async () => {
      const card = await aCard();
      const outsider = await hireAgent(ctx, companyId, { role: "engineer", name: "Outsider" });
      const res = await ctx.request("POST", "/api/v1/agents/me/lookbacks", { taskId: card.id, whatWentWrong: "a", why: "b", nextTime: "c" }, asAgent(outsider.apiKey.token));
      expect(res.status).toBe(403);
      await settle();
      expect(retainedWith("lookback:")).toHaveLength(0);
    });
  });

  it("a reading for a card is retained as reading:<fact id> with the measure, the value, the time and the choices", async () => {
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "win-rate", name: "Win rate", source: "agent", from: "The CRM", readAtClock: "07:00" }));
    const card = await aCard();
    const readAt = new Date(Math.floor((Date.now() - 60 * 60_000) / 60_000) * 60_000).toISOString();
    const res = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "win-rate", value: 42, taskId: card.id, readAt }, asAgent(agentKey));
    expect(res.status).toBe(201);
    const fact = (await res.json()) as { id: string };
    const item = await retainedAs(`reading:${fact.id}`);
    expect(item).toMatchObject({ tags: expect.arrayContaining(["agent:writer", "fn:battlecards", `task:${card.identifier}`, "kind:result"]), entities: ["competitor:mem0"], timestamp: readAt });
    expect(item?.content).toContain("Win rate");
    expect(item?.content).toContain("42");
    expect(item?.content).toContain(readAt);
  });
});

describe("answers", () => {
  it("a person's answer to an agent's question is retained once as answer:<request id>, in the asking agent's scope", async () => {
    const t = await createTask(ctx, companyId, { title: "Pick a hook", assignee: me(), status: "in_progress" });
    const asked = await ctx.services.interactions.ask(companyId, agentId, t.id, null, {
      kind: "questions",
      title: "Which hook?",
      payload: { questions: [{ id: "hook", prompt: "Which hook leads?", selectionMode: "single", required: true, allowOther: true, options: [{ id: "price", label: "The price" }, { id: "speed", label: "The speed" }] }] },
    } as never);
    const res = await ctx.request("POST", `${base()}/interactions/${asked.id}/respond`, { answers: [{ questionId: "hook", optionIds: ["price"], otherText: "Say it in the first line." }] });
    expect(res.status).toBe(200);
    const item = await retainedAs(`answer:${asked.id}`);
    expect(item).toMatchObject({ tags: expect.arrayContaining(["agent:writer", "company", `task:${t.identifier}`, `person:${ctx.operator.id}`, "kind:answer"]), context: "a person answered an agent's question" });
    expect(item?.content).toContain("Which hook leads?");
    expect(item?.content).toContain("The price");
    expect(item?.content).toContain("Say it in the first line.");
    expect(ctx.hindsight.retained(bankId).filter((i) => i.documentId === `answer:${asked.id}`)).toHaveLength(1);
  });
});

describe("changes", () => {
  const actor = () => ({ kind: "user" as const, id: ctx.operator.id });

  it("a change to the organization's mission, with its reason, is retained as change:<document id>:r<revision>", async () => {
    const owned = await ctx.services.documents.list(companyId, "company", companyId);
    const existing = owned.find((d) => d.key === "mission");
    const doc = existing ?? (await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "mission", title: "The organization's mission", body: "Win deals." }, actor()));
    await settle();
    // Revision 1 is the text the install wrote. It is not a change.
    expect(retainedWith("change:")).toHaveLength(0);
    const revised = await ctx.services.documents.revise(companyId, doc.id, { body: "Win deals on price.", summary: "The last three losses were on price." }, actor());
    const n = revised.currentRevision.revisionNumber;
    const item = await retainedAs(`change:${doc.id}:r${n}`);
    expect(item).toMatchObject({ tags: ["company", "kind:change"] });
    expect(item?.content).toContain("Reason: The last three losses were on price.");
    expect(item?.content).toContain("Win deals on price.");
  });

  it("a change to an agent's charter is retained in the agent's scope; any other document is not", async () => {
    const charter = (await ctx.services.documents.list(companyId, "agent", agentId)).find((d) => d.key === "charter");
    expect(charter).toBeTruthy();
    const revised = await ctx.services.documents.revise(companyId, charter!.id, { body: "Write short hooks.", summary: "Long hooks lost viewers." }, actor());
    const item = await retainedAs(`change:${charter!.id}:r${revised.currentRevision.revisionNumber}`);
    expect(item?.tags).toEqual(expect.arrayContaining(["agent:writer", "company", "kind:change"]));

    const notes = await ctx.services.documents.create(companyId, { ownerKind: "agent", ownerId: agentId, key: "notes", title: "Notes", body: "a" }, actor());
    await ctx.services.documents.revise(companyId, notes.id, { body: "b", summary: "more" }, actor());
    await settle();
    expect(retainedWith(`change:${notes.id}:`)).toHaveLength(0);
  });

  it("a person's charter edit through the agent PATCH is retained as a change, with no reason given", async () => {
    expect((await ctx.request("PATCH", `${base()}/agents/${agentId}`, { charter: "Write hooks under ten words." })).status).toBe(200);
    const charter = (await ctx.services.documents.list(companyId, "agent", agentId)).find((d) => d.key === "charter")!;
    const n = (await ctx.services.documents.get(companyId, charter.id)).currentRevision.revisionNumber;
    const item = await retainedAs(`change:${charter.id}:r${n}`);
    expect(item?.tags).toEqual(expect.arrayContaining(["agent:writer", "company", "kind:change"]));
    expect(item?.content).toContain("Write hooks under ten words.");
    expect(item?.content).toContain("Reason: No reason was given.");
    // The same text again writes no revision, so nothing more is retained.
    expect((await ctx.request("PATCH", `${base()}/agents/${agentId}`, { charter: "Write hooks under ten words." })).status).toBe(200);
    await settle();
    expect(retainedWith(`change:${charter.id}:`)).toHaveLength(1);
  });
});

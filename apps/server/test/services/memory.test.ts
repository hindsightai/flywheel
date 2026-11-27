import { eq } from "drizzle-orm";
import { agents as agentsTable, businessFunctions as businessFunctionsTable, deliverableTypes as deliverableTypesTable, memoryPages, newId, taskActivity, tasks as tasksTable, teams as teamsTable, workProducts as workProductsTable } from "@hindsight-os/db";
import { HindsightError, type RetainItem } from "@hindsight-os/hindsight-client";
import { DeliverableTypeCreate, MeasureDefine } from "@hindsight-os/shared";
import { aWorkProduct, aWrittenTask, stagesForType, asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { SYSTEM_SPEAKER } from "../../src/services/speaker";

// Spec §7a and Part 5, through the fake: recall at run start, and each event retained once with a stable id.
let ctx: TestContext;
let companyId: string;
let agentId: string;
let agentKey: string;
let teamId: string;
/** Part A: the writer's team bank. A describe that moves the writer to another team sets the other team's bank. */
let bankId = "hos-acme-media-network";
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const hired = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
  agentId = hired.id;
  agentKey = hired.apiKey.token;
  teamId = (await createTeam(ctx, companyId, { name: "Media Network", slug: "media-network", agentIds: [agentId] })).id;
  bankId = "hos-acme-media-network";
});
afterAll(() => ctx.close());

const me = () => ({ kind: "agent" as const, id: agentId });
const run = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};
const base = () => `/api/v1/companies/${companyId}`;
const comment = (taskId: string, body: string, headers?: Record<string, string>) => ctx.request("POST", `${base()}/tasks/${taskId}/comments`, { body }, headers);
/** Task B4: a task the person creates is retained as `brief:<task id>`. These tests count the other items. */
const notBrief = (item: RetainItem) => !item.documentId?.startsWith("brief:");
const retainedNow = () => ctx.hindsight.retained(bankId).filter(notBrief);
const retainCalls = () => ctx.hindsight.calls.filter((c) => c.operation === "retain");
/** Retains run after the write commits (fire-and-forget), so wait for the fake bank to hold `n` items, bounded. */
async function retained(n: number) {
  const deadline = Date.now() + 2000;
  for (;;) {
    const items = retainedNow();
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
  /** Plan 2026-11-22, Task F3 (spec §8.5): the recall by the task's title goes away. */
  it("a run on a task with no goal does not recall by the task's title, and the run log counts no memory", async () => {
    await ctx.hindsight.retain(bankId, [{ content: "The ICP dislikes jargon.", tags: ["agent:writer", "company", "kind:feedback"], scopes: [["agent:writer"], ["company"]], documentId: null }]);
    const t = await createTask(ctx, companyId, { title: "Write the jargon-free hook", assignee: me(), status: "todo" });
    ctx.hindsight.calls.length = 0;
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.prompt).not.toContain("## What you and your team already know");
    expect(call.prompt).not.toContain("The ICP dislikes jargon.");
    expect(ctx.hindsight.calls.filter((c) => c.operation === "recall")).toEqual([]);
    const runRow = (await (await ctx.request("GET", `${base()}/runs?taskId=${t.id}`)).json()).items[0];
    const events = await (await ctx.request("GET", `${base()}/runs/${runRow.id}/events`)).json();
    const built = events.items.find((e: { kind: string; data: { message?: string } }) => e.kind === "system" && e.data.message === "prompt built");
    expect(built.data.memories).toBe(0);
  });

  it("a run leaves its own task's brief out of the recall, so the prompt holds the task once", async () => {
    const t = await createTask(ctx, companyId, { title: "Write the subscriber hook", assignee: me(), status: "todo" });
    expect(await retainedAs(`brief:${t.id}`)).toBeTruthy();
    await run();
    const prompt = ctx.fakeAdapter.calls.at(-1)!.prompt;
    // The task section gives the title 1 time. The brief is not in the prompt a second time.
    expect(prompt.split("Write the subscriber hook").length - 1).toBe(1);
    expect(prompt).not.toContain(`${t.identifier}: Write the subscriber hook`);
    expect(prompt).not.toContain("## What you and your team already know");
  });

  it("a person's comment on an agent's task is retained once, as comment:<id>, with the scope tags and kind:feedback", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_progress" });
    const posted = await comment(t.id, "Less jargon, please.");
    expect(posted.status).toBe(201);
    const id = (await posted.json()).id as string;
    const items = await retained(1);
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      content: "Boss (the person) wrote:\nLess jargon, please.",
      tags: ["agent:writer", "company", `task:${t.identifier}`, `person:${ctx.operator.id}`, "kind:feedback"],
      scopes: [["agent:writer"], ["company"]],
      context: `operator comment on ${t.identifier}`,
      documentId: `comment:${id}`,
      metadata: { authority: "person", speaker: "Boss" },
    });
  });

  it("a person's comment on a task with no function and no holder has no team, so it is not retained", async () => {
    const t = await createTask(ctx, companyId, { title: "Unassigned" });
    expect((await comment(t.id, "Nobody holds this yet.")).status).toBe(201);
    await settle();
    expect(ctx.hindsight.calls.filter((c) => c.operation === "retain")).toHaveLength(0);
  });

  it("a person's comment queued behind a running run is retained when the next run delivers it", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    const before = ctx.fakeAdapter.calls.length;
    await ctx.runtime.tick();
    // tick() resolves when the run is running, before it builds its prompt. A comment queued before the prompt is built
    // goes to this run. Wait until the adapter has the call, so the comment waits for the next run.
    const deadline = Date.now() + 2000;
    while (ctx.fakeAdapter.calls.length === before && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    expect(ctx.fakeAdapter.calls.length).toBe(before + 1);
    expect((await ctx.request("POST", `${base()}/tasks/${t.id}/queued-comments`, { body: "Lead with the offer.", mode: "interrupt" })).status).toBe(201);
    await ctx.runtime.drain(); // the interrupt cancelled the run; nothing is retained until the comment is delivered
    expect(retainedNow()).toHaveLength(0);
    ctx.fakeAdapter.behave({});
    await run();
    const items = await retained(1);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ content: "Boss (the person) wrote:\nLead with the offer.", tags: expect.arrayContaining(["agent:writer", `task:${t.identifier}`, "kind:feedback"]), context: `operator comment on ${t.identifier}` });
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
      content: "Boss (the person) wrote:\nThe operator marked this as not helpful:\n\nHere is a hook with three buzzwords.",
      tags: expect.arrayContaining(["agent:writer", `task:${t.identifier}`, "kind:feedback"]),
      context: `operator reaction on ${t.identifier}`,
      documentId: `reaction:${theirs.id}`,
    });
    expect((await ctx.request("POST", `${base()}/comments/${theirs.id}/reaction`, { verdict: "up" })).status).toBe(204);
    await settle();
    expect(retainedWith("reaction:")).toHaveLength(1);
    expect(retainedWith("reaction:")[0]!.content).toMatch(/^Boss \(the person\) wrote:\nThe operator marked this as helpful:/);

    const mine = await (await comment(t.id, "Noted.")).json();
    await retained(2); // the person's comment itself is retained
    expect((await ctx.request("POST", `${base()}/comments/${mine.id}/reaction`, { verdict: "up" })).status).toBe(204);
    await settle();
    expect(retainedNow()).toHaveLength(2);
    expect((await ctx.request("POST", `${base()}/comments/${theirs.id}/reaction`, { verdict: "sideways" })).status).toBe(400);
  });

  it("an agent's own comment on its task retains nothing", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_progress" });
    expect((await comment(t.id, "On it.", { authorization: `Bearer ${agentKey}` })).status).toBe(201);
    await settle();
    expect(retainedNow()).toHaveLength(0);
    // The one retain is the brief of the person's task.
    expect(await retainedAs(`brief:${t.id}`)).toBeTruthy();
    expect(retainCalls()).toHaveLength(1);
  });

  it("a status change alone retains nothing", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_review" });
    expect((await ctx.request("PATCH", `${base()}/tasks/${t.id}`, { status: "todo" })).status).toBe(200);
    expect((await ctx.request("PATCH", `${base()}/tasks/${t.id}`, { status: "done" })).status).toBe(200);
    await settle();
    expect(retainedNow()).toHaveLength(0);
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
    const event = { company: await company(), teamId, documentId: "verdict:t1:r1", kind: "verdict" as const, content: "A person approved it.", context: "a person's verdict", speaker: { kind: "person" as const, name: "Boss" }, tags: ["company", "fn:battlecards"], entities: ["competitor:mem0"] };
    await ctx.services.memory.retainEvent(event);
    await ctx.services.memory.retainEvent({ ...event, content: "A person approved it, after a second look." });
    const items = ctx.hindsight.retained(bankId).filter((i) => i.documentId === "verdict:t1:r1");
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      content: "Boss (the person) wrote:\nA person approved it, after a second look.",
      tags: ["company", "fn:battlecards", "kind:verdict"],
      scopes: [["company"], ["fn:battlecards"]],
      context: "a person's verdict",
      documentId: "verdict:t1:r1",
      metadata: { authority: "person", speaker: "Boss" },
      entities: ["competitor:mem0"],
    });
    expect(ctx.hindsight.calls.filter((c) => c.operation === "retain")).toHaveLength(2);
  });

  it("logs a Hindsight failure and does not throw", async () => {
    ctx.hindsight.setUnreachable("down");
    await expect(ctx.services.memory.retainEvent({ company: await company(), teamId, documentId: "x:1", kind: "feedback", content: "c", context: "c", speaker: SYSTEM_SPEAKER, tags: ["company"] })).resolves.toBe(false);
    ctx.hindsight.setUnreachable(null);
  });

  it("retains nothing for an event with no team, and logs it at debug", async () => {
    const debug = vi.spyOn(silentLog, "debug");
    try {
      await ctx.services.memory.retainEvent({ company: await company(), teamId: null, documentId: "x:2", kind: "feedback", content: "c", context: "c", speaker: SYSTEM_SPEAKER, tags: ["company"] });
      expect(ctx.hindsight.calls.filter((c) => c.operation === "retain")).toHaveLength(0);
      expect(debug).toHaveBeenCalledWith("an event with no team is not retained", expect.objectContaining({ documentId: "x:2" }));
    } finally {
      debug.mockRestore();
    }
  });
});

/** Part 5: the models a run reads, when Hindsight is slow or another caller races the create. */
describe("models under a slow or racing Hindsight", () => {
  const company = async () => (await ctx.db.query.companies.findFirst({ where: (t, { eq: is }) => is(t.id, companyId) }))!;
  const aFunction = async () => {
    const teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", agentIds: [agentId] })).id;
    bankId = "hos-acme-battlecards-team";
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
    // The bank template made the model with the function. It goes, so the create runs.
    ctx.hindsight.banks.get(bankId)!.models.delete(`what-works-${functionId}`);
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
    bankId = "hos-acme-battlecards-team";
    const made = await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Battlecards",
      slug: "battlecards",
      traits: { reviewableOutput: true },
      deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }] }],
    });
    functionId = made.id;
    cardTypeId = made.deliverableTypes[0]!.id;
    // Spec 2026-11-03: the card goes Draft, held by the writer, then Published. The Draft task's done sends it out.
    await stagesForType(ctx, companyId, cardTypeId, [{ key: "draft", name: "Draft", ownerAgentId: agentId }, { key: "published", name: "Published" }]);
  });
  /**
   * The Draft task of a card the writer filed: the task's creator is the writer agent.
   *
   * The work product holds the type and the fields. Its create makes the model of its identity value after the call,
   * so the helper waits for it.
   */
  const aCard = async () => {
    const { task } = await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Mem0", fields: { competitor: "Mem0" } });
    await ctx.db.update(tasksTable).set({ createdByKind: "agent", createdById: agentId }).where(eq(tasksTable.id, task!.id));
    await settle();
    return task! as { id: string; identifier: string; workProductId: string };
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
    it("a task with no work product creates no entity model", async () => {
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
      // The bank template made its models with the function, before the outage.
      const before = ctx.hindsight.banks.get(bankId)?.models.size ?? 0;
      ctx.hindsight.setUnreachable("down");
      try {
        const card = await aCard();
        const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).json()).error.details.requestId);
        expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {})).status).toBe(200);
        await settle();
      } finally {
        ctx.hindsight.setUnreachable(null);
      }
      expect(ctx.hindsight.banks.get(bankId)?.models.size ?? 0).toBe(before);
    });
  });

  it("a person sends a held card back, then approves it: verdict r1 and r2, then the card goes out", async () => {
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

    const published = await retainedAs(`deliverable:${card.workProductId}`);
    expect(published).toMatchObject({ tags: expect.arrayContaining(["fn:battlecards", `task:${card.identifier}`, "kind:published"]), entities: ["competitor:mem0"] });
    expect(published?.content).toContain("competitor: Mem0");
    expect(published?.content).toContain("The Mem0 card is ready.");
    expect(retainedWith(`deliverable:${card.workProductId}`)).toHaveLength(1);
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

  it("with no hold, the writer's done sends the card out, and a done after a reopen sends nothing out again", async () => {
    const card = await aCard();
    expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, await asWriter(card.id))).status).toBe(200);
    expect(await retainedAs(`deliverable:${card.workProductId}`)).toBeTruthy();
    // The writer filed it, so the writer's own done is not a review.
    expect(retainedWith("review:")).toHaveLength(0);
    expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "todo" })).status).toBe(200);
    expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" })).status).toBe(200);
    // The card is out. A work product goes out once.
    await settle();
    expect(retainedWith(`deliverable:${card.workProductId}`)).toHaveLength(1);
  });

  /** A person moves the card straight to Published. No task sent it out, so the event carries the team and the card's identity value. */
  it("a person's move into Published sends the card out, and memory keeps it", async () => {
    const card = await aCard();
    expect((await ctx.request("POST", `${base()}/work-products/${card.workProductId}/move`, { stageKey: "published" })).status).toBe(200);
    const published = await retainedAs(`deliverable:${card.workProductId}`);
    expect(published).toMatchObject({ tags: expect.arrayContaining(["company", "fn:battlecards", "competitor:mem0", "kind:published"]), entities: ["competitor:mem0"] });
    expect(published?.content).toContain("Mem0 went out.");
    expect(published?.content).toContain("competitor: Mem0");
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

    it("a card an agent moved back with a note, then sent out, wakes the agent that reworked it", async () => {
      // Draft (the writer), Review (the editor), Published.
      const fn = await ctx.services.businessFunctions.addDeliverableType(companyId, functionId, DeliverableTypeCreate.parse({ key: "brief", label: "Brief", isDeliverable: true, fields: [] }));
      const typeId = fn.deliverableTypes.find((type) => type.key === "brief")!.id;
      const stages = await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: agentId }, { key: "review", name: "Review", ownerAgentId: reviewer.id }, { key: "published", name: "Published" }]);
      const { workProduct, task: draft } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Mem0 brief" });
      const openIn = async (stageKey: string) => (await ctx.db.select().from(tasksTable).where(eq(tasksTable.workProductId, workProduct.id))).find((row) => row.workProductStageId === stages.get(stageKey) && row.status === "todo")!;
      await aWrittenTask(ctx, companyId, workProduct.id, "review");
      expect((await ctx.request("PATCH", `${base()}/tasks/${draft!.id}`, { status: "done" }, await asWriter(draft!.id))).status).toBe(200);
      const review = await openIn("review");
      await ctx.db.transaction((tx) => ctx.services.workProducts.moveWithin(tx, { companyId, workProductId: workProduct.id, toStageKey: "draft", by: { kind: "agent", id: reviewer.id }, note: "The pricing is two years old.", taskId: review.id, task: { title: "Draft the brief again", description: "Use the pricing of this year." } }));
      await ctx.db.update(tasksTable).set({ status: "cancelled" }).where(eq(tasksTable.id, review.id));
      const rework = await openIn("draft");
      await aWrittenTask(ctx, companyId, workProduct.id, "review");
      expect((await ctx.request("PATCH", `${base()}/tasks/${rework.id}`, { status: "done" }, await asWriter(rework.id))).status).toBe(200);
      const second = await openIn("review");
      expect((await ctx.request("PATCH", `${base()}/tasks/${second.id}`, { status: "done" }, await asReviewer(second.id))).status).toBe(200);
      const woken = await lookBacks();
      expect(woken).toHaveLength(1);
      expect(woken[0]).toMatchObject({ taskId: rework.id, payload: { lookBack: { sendBacks: 0, failedReviews: 1, notes: [{ kind: "failed_review", note: "The pricing is two years old." }] } } });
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
    // Task G2: the read time is the item's timestamp, and the line does not repeat it.
    expect(item?.content).not.toContain(readAt);
  });

  /** Task G2: the server compares a reading with the readings of the type's other deliverables at the same offset. */
  describe("a reading compared with the baseline", () => {
    const HOUR = 3_600_000;
    const minute = (at: number) => new Date(Math.floor(at / 60_000) * 60_000);
    beforeEach(async () => {
      await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "win-rate", name: "Win rate", source: "agent", from: "The CRM", unit: "percent", readAtClock: "07:00" }));
      await ctx.db.update(deliverableTypesTable).set({ resultReadsAtHours: [24, 72, 168] }).where(eq(deliverableTypesTable.id, cardTypeId));
    });
    /** A piece that went out `hoursAgo` hours ago and was read one hour ago, with this value. */
    const aReadPiece = async (title: string, value: number, hoursAgo: number, readHoursAgo = 1) => {
      const piece = (await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title, fields: { competitor: title } })).workProduct as { id: string };
      await ctx.db.update(workProductsTable).set({ sentOutAt: minute(Date.now() - hoursAgo * HOUR) }).where(eq(workProductsTable.id, piece.id));
      const res = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "win-rate", value, workProductId: piece.id, readAt: minute(Date.now() - readHoursAgo * HOUR).toISOString() }, asAgent(agentKey));
      expect(res.status).toBe(201);
      return { piece, fact: (await res.json()) as { id: string } };
    };

    it("a reading at day 3 below the middle half of 5 peers at day 3 says Below, and a peer at day 7 does not count", async () => {
      for (const [index, value] of [30, 35, 40, 45, 50].entries()) await aReadPiece(`Peer ${index}`, value, 73);
      await aReadPiece("Late peer", 99, 169);
      const { fact } = await aReadPiece("Mem0", 20, 71);
      const item = await retainedAs(`reading:${fact.id}`);
      expect(item?.content.split("\n")).toContain("Win rate for Mem0 at day 3: 20%. Baseline 40% (n=5, middle half 35.0 to 45.0). Below.");
    });

    it("a peer read after this reading does not count", async () => {
      for (const [index, value] of [30, 35, 40, 45, 50].entries()) await aReadPiece(`Peer ${index}`, value, 73);
      // Mem0 went out 74 hours ago and was read 2 hours ago: day 3, before each peer's reading.
      const { fact } = await aReadPiece("Mem0", 20, 74, 2);
      expect((await retainedAs(`reading:${fact.id}`))?.content).toContain("Win rate for Mem0 at day 3: 20%. Too few earlier deliverables to compare (n=0).");
    });

    it("a reading with too few peers says so", async () => {
      await aReadPiece("Peer", 30, 73);
      const { fact } = await aReadPiece("Mem0", 20, 73);
      expect((await retainedAs(`reading:${fact.id}`))?.content).toContain("Too few earlier deliverables to compare (n=1).");
    });

    it("a reading of a work product that has not gone out gets no comparison", async () => {
      const piece = (await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Draft", fields: { competitor: "Draft" } })).workProduct as { id: string };
      const res = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "win-rate", value: 10, workProductId: piece.id, readAt: minute(Date.now() - HOUR).toISOString() }, asAgent(agentKey));
      const fact = (await res.json()) as { id: string };
      const content = (await retainedAs(`reading:${fact.id}`))?.content ?? "";
      expect(content.split("\n")).toContain("Win rate for Draft: 10%.");
      expect(content).not.toContain("Baseline");
      expect(content).not.toContain("Too few");
    });
  });

  /** Part E1: a look-back on the result of one piece of work. The server compares the piece with the team's median. */
  describe("a look-back on a result", () => {
    const minutesAgo = (minutes: number) => new Date(Math.floor((Date.now() - minutes * 60_000) / 60_000) * 60_000).toISOString();
    beforeEach(async () => {
      await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "win-rate", name: "Win rate", source: "agent", from: "The CRM", readAtClock: "07:00" }));
    });
    const aPiece = async (competitor: string) => (await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: competitor, fields: { competitor } })).workProduct as { id: string };
    const read = async (workProductId: string, value: number, minutes: number) => {
      const res = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "win-rate", value, workProductId, readAt: minutesAgo(minutes) }, asAgent(agentKey));
      expect(res.status).toBe(201);
    };
    const lookBack = (body: Record<string, unknown>, key = agentKey) => ctx.request("POST", "/api/v1/agents/me/lookbacks", { parts: "The card leads with the price.", nextTime: "Lead each card with the price.", ...body }, asAgent(key));

    it("a piece above the median is retained with kind:result and result:high, with its readings and the median", async () => {
      const others = [await aPiece("Zep"), await aPiece("Letta"), await aPiece("Cognee")];
      for (const [index, piece] of others.entries()) await read(piece.id, [20, 30, 40][index]!, 120);
      const piece = await aPiece("Mem0");
      await read(piece.id, 55, 180);
      await read(piece.id, 70, 60);
      const res = await lookBack({ workProductId: piece.id, measureKey: "win-rate" });
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({ workProductId: piece.id, documentId: `result:${piece.id}:win-rate`, measureKey: "win-rate", median: 30, result: "high" });
      const item = await retainedAs(`result:${piece.id}:win-rate`);
      expect(item?.tags).toEqual(expect.arrayContaining(["agent:writer", "fn:battlecards", "competitor:mem0", "kind:result", "result:high"]));
      expect(item?.tags).not.toContain("kind:lookback");
      expect(item?.content).toContain(`70 on ${minutesAgo(60)}`);
      expect(item?.content).toContain(`55 on ${minutesAgo(180)}`);
      expect(item?.content).toContain("The median of Win rate is 30");
      expect(item?.content).toContain("3 other pieces");
      expect(item?.content).toContain("The card leads with the price.");
      expect(item?.content).toContain("Next time: Lead each card with the price.");
    });

    it("a piece below the median is retained with result:low, and the measure may be left out when the piece has one", async () => {
      const others = [await aPiece("Zep"), await aPiece("Letta")];
      for (const piece of others) await read(piece.id, 50, 120);
      const piece = await aPiece("Mem0");
      await read(piece.id, 10, 60);
      const res = await lookBack({ workProductId: piece.id });
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({ result: "low", median: 50 });
      expect((await retainedAs(`result:${piece.id}:win-rate`))?.tags).toContain("result:low");
    });

    it("a piece under the median of a number where lower is better is retained with result:high", async () => {
      // The SEO entry declares that a lower average position is better.
      await ctx.db.update(businessFunctionsTable).set({ solutionKey: "automate-seo-strategy" }).where(eq(businessFunctionsTable.id, functionId));
      await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "average-position-in-search", name: "Average position in search", source: "agent", from: "Search Console", readAtClock: "07:00" }));
      const readPosition = async (workProductId: string, value: number) => {
        const res = await ctx.request("POST", "/api/v1/agents/me/facts", { measureKey: "average-position-in-search", value, workProductId, readAt: minutesAgo(60) }, asAgent(agentKey));
        expect(res.status).toBe(201);
      };
      for (const piece of [await aPiece("Zep"), await aPiece("Letta")]) await readPosition(piece.id, 12);
      const piece = await aPiece("Mem0");
      await readPosition(piece.id, 4);
      const res = await lookBack({ workProductId: piece.id, measureKey: "average-position-in-search" });
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({ result: "high", median: 12 });
      expect((await retainedAs(`result:${piece.id}:average-position-in-search`))?.content).toContain("below the median, and a lower number is better, so it is better than the median.");
    });

    it("a piece of a routine's task carries routine:<routine id>", async () => {
      const routine = await (await ctx.request("POST", `${base()}/routines`, { name: "Daily card", taskTitle: "Card for {date}", agentId })).json();
      const { run: fired } = await (await ctx.request("POST", `${base()}/routines/${routine.id}/run`)).json();
      const piece = await aPiece("Mem0");
      await ctx.db.update(workProductsTable).set({ createdByTaskId: fired.taskId }).where(eq(workProductsTable.id, piece.id));
      await read(piece.id, 10, 60);
      expect((await lookBack({ workProductId: piece.id })).status).toBe(201);
      expect((await retainedAs(`result:${piece.id}:win-rate`))?.tags).toContain(`routine:${routine.id}`);
    });

    /** Team pages PRD AC 7: a team page whose tags are all on the look-back refreshes now. Another does not. */
    it("refreshes each team page whose tags are all on the look-back", async () => {
      const [fn] = await ctx.db.select().from(businessFunctionsTable).where(eq(businessFunctionsTable.id, functionId));
      const page = async (slug: string, tags: string[]) => {
        const made = await ctx.hindsight.createPage(bankId, { name: slug, sourceQuery: "q", parentId: null, tags, maxTokens: 1500, trigger: { refreshAfterConsolidation: true } });
        await ctx.db.insert(memoryPages).values({ id: newId(), companyId, teamId: fn!.teamId, businessFunctionId: functionId, kind: "team", slug: `team-${slug}`, pageId: made.pageId, modelId: made.modelId, name: slug, sourceQuery: "q", tags });
        return made.modelId;
      };
      const matching = await page("results", ["fn:battlecards", "kind:result"]);
      const other = await page("answers", ["fn:battlecards", "kind:answer"]);
      const piece = await aPiece("Mem0");
      await read(piece.id, 10, 60);
      expect((await lookBack({ workProductId: piece.id })).status).toBe(201);
      await settle();
      expect(ctx.hindsight.banks.get(bankId)!.models.get(matching)!.refreshes).toBe(1);
      expect(ctx.hindsight.banks.get(bankId)!.models.get(other)!.refreshes).toBe(0);
    });

    it("a piece with no reading is refused with a sentence that names record_reading, and nothing is retained", async () => {
      const piece = await aPiece("Mem0");
      const res = await lookBack({ workProductId: piece.id });
      expect(res.status).toBe(400);
      expect(JSON.stringify(await res.json())).toContain("record_reading");
      await settle();
      expect(retainedWith("result:")).toHaveLength(0);
    });

    it("an agent of another team is refused, and a look-back on a result needs the parts", async () => {
      const piece = await aPiece("Mem0");
      await read(piece.id, 10, 60);
      const outsider = (await hireAgent(ctx, companyId, { role: "engineer", name: "Outsider" })) as { id: string; apiKey: { token: string } };
      await createTeam(ctx, companyId, { name: "Other", slug: "other", agentIds: [outsider.id] });
      expect((await lookBack({ workProductId: piece.id }, outsider.apiKey.token)).status).toBe(403);
      expect((await ctx.request("POST", "/api/v1/agents/me/lookbacks", { workProductId: piece.id, nextTime: "x" }, asAgent(agentKey))).status).toBe(400);
    });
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

  it("a change to the organization's mission goes into every team bank", async () => {
    await createTeam(ctx, companyId, { name: "Search", slug: "search" });
    const doc = (await ctx.services.documents.list(companyId, "company", companyId)).find((d) => d.key === "mission")!;
    const revised = await ctx.services.documents.revise(companyId, doc.id, { body: "Win deals on price.", summary: "The last three losses were on price." }, actor());
    const documentId = `change:${doc.id}:r${revised.currentRevision.revisionNumber}`;
    expect(await retainedAs(documentId)).toBeTruthy();
    const deadline = Date.now() + 2000;
    while (!ctx.hindsight.retained("hos-acme-search").some((i) => i.documentId === documentId) && Date.now() < deadline) await settle();
    expect(ctx.hindsight.retained("hos-acme-search").filter((i) => i.documentId === documentId)).toHaveLength(1);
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

/** Part A: one bank for each team. */
describe("one bank for each team", () => {
  let other: { id: string; apiKey: { token: string } };
  let otherTeamId: string;
  beforeEach(async () => {
    other = (await hireAgent(ctx, companyId, { name: "Searcher", title: "S", harness: { kind: "fake", config: {} } })) as typeof other;
    otherTeamId = (await createTeam(ctx, companyId, { name: "Search", slug: "search", agentIds: [other.id] })).id;
  });

  it("a new team gets its own bank, with the retain mission and the memory defense of every bank", async () => {
    const bank = ctx.hindsight.banks.get("hos-acme-search");
    expect(bank).toBeTruthy();
    expect(bank?.retainMission).toBeTruthy();
    expect(bank?.memoryDefense?.enabled).toBe(true);
    const [row] = await ctx.db.query.teams.findMany({ where: (t, { eq: is }) => is(t.id, otherTeamId) });
    expect(row?.hindsightBankId).toBe("hos-acme-search");
    // The organization keeps no bank.
    expect(ctx.hindsight.banks.has("hos-acme")).toBe(false);
  });

  it("a comment on a task of team 1 goes only to bank 1, and a run of team 2 does not recall it", async () => {
    const t = await createTask(ctx, companyId, { title: "Write the jargon-free hook", assignee: me(), status: "in_progress" });
    const id = (await (await comment(t.id, "The jargon-free hook works.")).json()).id as string;
    expect(await retainedAs(`comment:${id}`)).toBeTruthy();
    // The brief of the person's task goes to bank 1 too.
    expect(new Set(retainCalls().map((c) => c.bankId))).toEqual(new Set(["hos-acme-media-network"]));
    expect(ctx.hindsight.retained("hos-acme-search")).toHaveLength(0);

    // The writer's own task is done, so the only run is the run of team 2.
    expect((await ctx.request("PATCH", `${base()}/tasks/${t.id}`, { status: "done" })).status).toBe(200);
    ctx.hindsight.calls.length = 0;
    await createTask(ctx, companyId, { title: "Write the jargon-free hook", assignee: { kind: "agent", id: other.id }, status: "todo" });
    await run();
    expect(ctx.fakeAdapter.calls).toHaveLength(1);
    expect(ctx.fakeAdapter.calls[0]!.prompt).not.toContain("The jargon-free hook works.");
    // Plan Task F3: a run on a task with no goal makes no recall.
    expect(ctx.hindsight.calls.filter((c) => c.operation === "recall").map((c) => c.bankId)).toEqual([]);
  });

  it("a team made before the team banks gets its bank on its first memory", async () => {
    await ctx.db.update(teamsTable).set({ hindsightBankId: null }).where(eq(teamsTable.id, teamId));
    ctx.hindsight.reset();
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_progress" });
    const id = (await (await comment(t.id, "Shorter.")).json()).id as string;
    expect(await retainedAs(`comment:${id}`)).toBeTruthy();
    expect(ctx.hindsight.calls.find((c) => c.operation === "ensureBank")?.bankId).toBe("hos-acme-media-network");
    const [row] = await ctx.db.query.teams.findMany({ where: (t, { eq: is }) => is(t.id, teamId) });
    expect(row?.hindsightBankId).toBe("hos-acme-media-network");
  });

  it("a comment on a routine's task carries routine:<routine id>", async () => {
    const routine = await (await ctx.request("POST", `${base()}/routines`, { name: "Daily hook", taskTitle: "Hook for {date}", agentId })).json();
    const { run: fired } = await (await ctx.request("POST", `${base()}/routines/${routine.id}/run`)).json();
    expect(fired.taskId).toBeTruthy();
    const id = (await (await comment(fired.taskId, "Lead with the price.")).json()).id as string;
    const item = await retainedAs(`comment:${id}`);
    expect(item?.tags).toContain(`routine:${routine.id}`);
    // A tag, so a read can filter on it. Not a scope, so each routine adds no consolidation pass.
    expect(item?.scopes).not.toContainEqual([`routine:${routine.id}`]);
  });
});

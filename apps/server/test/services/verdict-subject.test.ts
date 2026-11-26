import { and, eq } from "drizzle-orm";
import type { RetainItem } from "@hindsight-os/hindsight-client";
import { documentAnnotations, documents, newId, tasks as tasksTable } from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { verdictSubject } from "../../src/services/verdict-subject";

// A test waits up to 5 s for a retain that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/** Plan Part B, Task B1: a retained verdict names the version and the part of the deliverable the note is about. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let cardTypeId: string;
let writer: { id: string; apiKey: { token: string } };

const BANK = "hos-acme-battlecards-team";

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "verdictsubject" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } })) as typeof writer;
  const team = await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", agentIds: [writer.id] });
  const made = await createBusinessFunction(ctx, companyId, {
    teamId: team.id,
    name: "Battlecards",
    slug: "battlecards",
    traits: { reviewableOutput: true },
    deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }] }],
  });
  functionId = made.id;
  cardTypeId = made.deliverableTypes[0]!.id;
  await stagesForType(ctx, companyId, cardTypeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "published", name: "Published" }]);
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
async function retainedAs(documentId: string): Promise<RetainItem | undefined> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const item = ctx.hindsight.retained(BANK).find((i) => i.documentId === documentId);
    if (item || Date.now() > deadline) return item;
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A held card with the bodies written as its versions, in order. It returns the card and the open request. */
async function aHeldCard(bodies: string[]): Promise<{ card: { id: string }; requestId: string; workProductId: string; key: Record<string, string> }> {
  await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
  const { task, workProduct } = await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Mem0", fields: { competitor: "Mem0" } });
  await ctx.db.update(tasksTable).set({ createdByKind: "agent", createdById: writer.id }).where(eq(tasksTable.id, task!.id));
  const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task!.id)).id);
  for (const [i, body] of bodies.entries()) {
    const wrote = await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body, note: `Version ${i + 1}.` }, key);
    expect(wrote.status).toBe(200);
  }
  const held = await ctx.request("PATCH", `${base()}/tasks/${task!.id}`, { status: "done" }, key);
  expect(held.status).toBe(409);
  return { card: task!, requestId: String((await held.json()).error.details.requestId), workProductId: workProduct.id, key };
}

const deliverableOf = async (workProductId: string) =>
  (await ctx.db.select().from(documents).where(and(eq(documents.ownerKind, "work_product"), eq(documents.ownerId, workProductId), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY))))[0]!;

describe("a retained verdict", () => {
  it("names the version and the passage the person marked", async () => {
    const { card, requestId, workProductId } = await aHeldCard(["Mem0 is a memory layer.", "Mem0 is a memory layer.\n\nPricing: call us."]);
    const doc = await deliverableOf(workProductId);
    await ctx.services.annotations.create(companyId, doc.id, { quote: "Pricing: call us.", body: "Say the price." }, { kind: "user", id: ctx.operator.id });
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
    const item = await retainedAs(`verdict:${card.id}:r1`);
    const lines = item!.content.split("\n");
    expect(lines[0]).toBe("Boss (the person) wrote:");
    expect(lines[1]).toMatch(/^Sent back for a change ".+" on Mem0, version 2\.$/);
    expect(lines[2]).toBe("The note: Name the pricing.");
    expect(lines[3]).toBe("The part the note is about: Pricing: call us.");
  });

  it("quotes the first 600 characters of the version when the person marked no passage", async () => {
    const long = "Mem0 stores facts. ".repeat(50);
    const { card, requestId } = await aHeldCard(["A draft.", long]);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Too long." })).status).toBe(200);
    const item = await retainedAs(`verdict:${card.id}:r1`);
    expect(item!.content).toContain("on Mem0, version 2.");
    expect(item!.content).toContain(`The part the note is about: ${long.slice(0, 600)}`);
    expect(item!.content).not.toContain(long.slice(0, 601));
  });

  it("keeps the text it had for a card with no work product", async () => {
    const task = await createTask(ctx, companyId, { title: "Hook", assignee: { kind: "agent", id: writer.id }, status: "in_progress", businessFunctionId: functionId });
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task.id)).id);
    const asked = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Post it" }, key);
    expect(asked.status).toBe(201);
    const requestId = ((await asked.json()) as { id: string }).id;
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Not yet." })).status).toBe(200);
    const item = await retainedAs(`verdict:${task.id}:r1`);
    expect(item!.content).toBe('Boss (the person) wrote:\nA person sent back for a change "Post it".\n\nNot yet.');
  });

  it("names the version alone when the person approves with no note", async () => {
    const { card, requestId } = await aHeldCard(["A draft.", "The final."]);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/accept`, {})).status).toBe(200);
    const item = await retainedAs(`verdict:${card.id}:r1`);
    expect(item!.content).toMatch(/^Boss \(the person\) wrote:\nApproved ".+" on Mem0, version 2\.$/);
  });

  it("ignores a passage that another person marked or that is resolved", async () => {
    const { card, requestId, workProductId } = await aHeldCard(["Mem0 is a memory layer.\n\nPricing: call us."]);
    const doc = await deliverableOf(workProductId);
    const mark = (quote: string, createdById: string, resolved: boolean) =>
      ctx.db.insert(documentAnnotations).values({ id: newId(), companyId, documentId: doc.id, revisionId: doc.currentRevisionId, quote, createdByKind: "user", createdById, ...(resolved ? { resolvedAt: new Date(), resolvedByUserId: ctx.operator.id } : {}) });
    await mark("Pricing: call us.", crypto.randomUUID(), false);
    await mark("Pricing: call us.", ctx.operator.id, true);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
    const item = await retainedAs(`verdict:${card.id}:r1`);
    expect(item!.content).toContain("The part the note is about: Mem0 is a memory layer.\n\nPricing: call us.");
  });
});

describe("the subject of a verdict", () => {
  const person = () => ({ kind: "user" as const, id: ctx.operator.id });
  const aDocument = async (bodies: string[]) => {
    const task = await createTask(ctx, companyId, { title: "Brief", businessFunctionId: functionId });
    const doc = await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: task.id, key: "brief", title: "Brief", body: bodies[0]! }, person());
    for (const body of bodies.slice(1)) await ctx.services.documents.revise(companyId, doc.id, { body, summary: "A change." }, person());
    return { taskId: task.id, documentId: doc.id };
  };

  it("reads the version a plan subject names", async () => {
    const { taskId, documentId } = await aDocument(["Plan one.", "Plan two."]);
    const plan = (revisionNumber: number) => ({ taskId, payload: { subject: { kind: "plan", businessFunctionId: functionId, documentId, revisionNumber, title: "The plan", body: "", previousBody: null, strategy: null } } });
    expect(await verdictSubject(ctx.db, companyId, plan(1), ctx.operator.id)).toEqual({ workProductTitle: "The plan", revisionNumber: 1, excerpt: "Plan one." });
    expect(await verdictSubject(ctx.db, companyId, plan(9), ctx.operator.id)).toBeNull();
  });

  it("reads the current version of the document a document subject names", async () => {
    const { taskId, documentId } = await aDocument(["Brief one.", "Brief two."]);
    const row = { taskId, payload: { subject: { kind: "document", title: "The brief", body: "", previousBody: null, documentId } } };
    expect(await verdictSubject(ctx.db, companyId, row, ctx.operator.id)).toEqual({ workProductTitle: "The brief", revisionNumber: 2, excerpt: "Brief two." });
  });

  it("gives null for a held skill write on a task with a work product", async () => {
    const { card } = await aHeldCard(["A draft."]);
    const row = { taskId: card.id, payload: { effect: { kind: "write_skill" }, subject: { kind: "document", title: "The skill notes", body: "", previousBody: null, documentId: null } } };
    expect(await verdictSubject(ctx.db, companyId, row, ctx.operator.id)).toBeNull();
    const asked = { taskId: card.id, payload: { subject: { kind: "task_action", action: "Post it", taskIdentifier: "ACME-1", taskTitle: "Mem0", taskId: card.id } } };
    expect(await verdictSubject(ctx.db, companyId, asked, ctx.operator.id)).toBeNull();
  });

  it("gives null for a held preview on a task with a work product", async () => {
    const { card, workProductId } = await aHeldCard(["A draft."]);
    const row = { taskId: card.id, payload: { effect: { kind: "send_out", taskId: card.id }, previewWorkProductId: workProductId, subject: { kind: "task_action", action: "Approve the preview", taskIdentifier: "ACME-1", taskTitle: "Mem0", taskId: card.id } } };
    expect(await verdictSubject(ctx.db, companyId, row, ctx.operator.id)).toBeNull();
  });

  it("reads the work product for a request with no subject", async () => {
    const { card } = await aHeldCard(["A draft.", "The final."]);
    expect(await verdictSubject(ctx.db, companyId, { taskId: card.id, payload: {} }, ctx.operator.id)).toEqual({ workProductTitle: "Mem0", revisionNumber: 2, excerpt: "The final." });
  });
});

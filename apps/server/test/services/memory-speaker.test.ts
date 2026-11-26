import { eq } from "drizzle-orm";
import type { RetainItem } from "@hindsight-os/hindsight-client";
import { businessFunctions, pipelines, tasks as tasksTable } from "@hindsight-os/db";
import { aWorkProduct, asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

// A test waits up to 5 s for a retain that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/** Plan Part A, Task A4: each retained event names its speaker, its authority and its scopes. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let cardTypeId: string;
let writer: { id: string; apiKey: { token: string } };

const BANK = "hos-acme-battlecards-team";

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "memoryspeaker" });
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
const comment = (taskId: string, body: string, headers?: Record<string, string>) => ctx.request("POST", `${base()}/tasks/${taskId}/comments`, { body }, headers);
async function retainedAs(documentId: string): Promise<RetainItem | undefined> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const item = ctx.hindsight.retained(BANK).find((i) => i.documentId === documentId);
    if (item || Date.now() > deadline) return item;
    await new Promise((r) => setTimeout(r, 10));
  }
}
/** The Draft task of a card that the writer filed. */
const aCard = async () => {
  const { task } = await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Mem0", fields: { competitor: "Mem0" } });
  await ctx.db.update(tasksTable).set({ createdByKind: "agent", createdById: writer.id }).where(eq(tasksTable.id, task!.id));
  return task! as { id: string; identifier: string };
};

describe("the speaker of a retained event", () => {
  it("retains a person's comment with the person's name and authority person", async () => {
    const task = await createTask(ctx, companyId, { title: "Hook", assignee: { kind: "agent", id: writer.id }, status: "in_progress", businessFunctionId: functionId });
    const posted = await comment(task.id, "Never praise a competitor.");
    expect(posted.status).toBe(201);
    const item = await retainedAs(`comment:${(await posted.json()).id}`);
    expect(item!.metadata).toEqual({ authority: "person", speaker: "Boss" });
    expect(item!.content.startsWith("Boss (the person) wrote:")).toBe(true);
    expect(item!.content).toContain("Never praise a competitor.");
  });

  it("retains a verdict with the person's name", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
    const card = await aCard();
    const asWriter = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, asWriter)).json()).error.details.requestId);
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
    const item = await retainedAs(`verdict:${card.id}:r1`);
    expect(item!.metadata).toEqual({ authority: "person", speaker: "Boss" });
    expect(item!.content.startsWith("Boss (the person) wrote:")).toBe(true);
    expect(item!.content).toContain("Name the pricing.");
  });

  it("retains an agent's look-back with authority agent", async () => {
    const card = await aCard();
    const res = await ctx.request("POST", "/api/v1/agents/me/lookbacks", { taskId: card.id, whatWentWrong: "The pricing was missing.", why: "I did not read it.", nextTime: "I read the pricing first." }, asAgent(writer.apiKey.token));
    expect(res.status).toBe(201);
    const item = await retainedAs(`lookback:${card.id}:${writer.id}`);
    expect(item!.metadata).toEqual({ authority: "agent", speaker: "Writer" });
    expect(item!.content.startsWith("Writer (agent) wrote:")).toBe(true);
  });

  it("retains a person's edit of the plan with the person's name and authority person", async () => {
    const person = { kind: "user" as const, id: ctx.operator.id };
    // The function gets a pipeline that owns the plan, as the install makes it.
    const pipelineId = (await ctx.db.insert(pipelines).values({ id: crypto.randomUUID(), companyId, key: "cards", name: "Cards", description: "", intakeForm: [], businessFunctionId: functionId }).returning())[0]!.id;
    await ctx.db.update(businessFunctions).set({ pipelineId }).where(eq(businessFunctions.id, functionId));
    const plan = await ctx.services.documents.create(companyId, { ownerKind: "pipeline", ownerId: pipelineId, key: "plan", title: "Plan", body: "Write one card a week." }, person);
    const revised = await ctx.services.documents.revise(companyId, plan.id, { body: "Write two cards a week.", summary: "One card a week is too slow." }, person);
    const item = await retainedAs(`change:${plan.id}:r${revised.currentRevision.revisionNumber}`);
    expect(item!.metadata).toEqual({ authority: "person", speaker: "Boss" });
    expect(item!.content.startsWith("Boss (the person) wrote:")).toBe(true);
    expect(item!.content).toContain("Write two cards a week.");
  });

  it("uses the scopes it is given in place of scopes from the tags", async () => {
    const task = await createTask(ctx, companyId, { title: "Hook", assignee: { kind: "agent", id: writer.id }, status: "in_progress", businessFunctionId: functionId });
    await ctx.services.memory.retainTaskEvent({
      companyId,
      taskId: task.id,
      documentId: "scoped:1",
      kind: "result",
      content: "A result.",
      context: "a result",
      speaker: { kind: "system", name: "Hindsight OS" },
      tags: ["wp:1"],
      scopes: [["fn:x"]],
    });
    const item = await retainedAs("scoped:1");
    expect(item!.tags).toEqual(expect.arrayContaining(["wp:1", "kind:result"]));
    expect(item!.scopes).toEqual([["fn:x"]]);
    expect(item!.metadata).toEqual({ authority: "system", speaker: "Hindsight OS" });
    expect(item!.content.startsWith("Hindsight OS (system) wrote:")).toBe(true);
  });
});

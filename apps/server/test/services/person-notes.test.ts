import { eq } from "drizzle-orm";
import { agents, businessFunctions, documentAnnotations, newId, requestThreads, taskComments, tasks } from "@hindsight-os/db";
import { TaskCreate, WORK_PRODUCT_DELIVERABLE_KEY, type Task } from "@hindsight-os/shared";
import { deliverableBase, aWorkProduct, writeTestDeliverable, boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { findDocumentByOwnerKey } from "../../src/repos/documents";
import { createTestContext, type TestContext } from "../support/harness";

// A test waits up to 5 s for work that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/** The notes of the person, each read by its source. */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let writer: { id: string; apiKey: { token: string } };
let typeId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "personnotes" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } })) as typeof writer;
  await ctx.db.update(agents).set({ solutionRoleKey: "writer" }).where(eq(agents.id, writer.id));
  const team = await createTeam(ctx, companyId, { name: "Videos", slug: "videos-team", agentIds: [writer.id] });
  const made = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Videos", slug: "videos", deliverableTypes: [{ key: "script", label: "Script", isDeliverable: true }] });
  functionId = made.id;
  typeId = made.deliverableTypes[0]!.id;
  await stagesForType(ctx, companyId, made.deliverableTypes[0]!.id, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "published", name: "Published" }]);
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
/** A task of the function. The service writes it with no `fromPerson`, so the task itself is no note. */
const aTask = () => ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Hook video", assignee: { kind: "agent", id: writer.id }, status: "in_progress", businessFunctionId: functionId }), { kind: "user", id: ctx.operator.id });
async function comment(taskId: string, body: string): Promise<string> {
  const posted = await ctx.request("POST", `${base()}/tasks/${taskId}/comments`, { body });
  expect(posted.status).toBe(201);
  return `comment:${((await posted.json()) as { id: string }).id}`;
}

const by = () => ({ kind: "user" as const, id: ctx.operator.id });

describe("a note of the person", () => {
  const readNote = (sourceId: string) => ctx.services.personNotes.readNote({ companyId, sourceId });

  it("in a comment is read with its words, its writer, its task, its function and its team", async () => {
    const task = await aTask();
    const sourceId = await comment(task.id, "  Never praise Mem0 in a script.  ");
    const [fn] = await ctx.db.select({ teamId: businessFunctions.teamId }).from(businessFunctions).where(eq(businessFunctions.id, functionId));
    expect(await readNote(sourceId)).toMatchObject({ companyId, sourceId, taskId: task.id, personId: ctx.operator.id, businessFunctionId: functionId, teamId: fn!.teamId, speaker: ctx.operator.displayName, text: "Never praise Mem0 in a script." });
  });

  it("in a verdict is read with the note of the verdict", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every script for my approval before it goes out.", act: "send_out_deliverable" }, by());
    const { task, workProduct } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Mem0 video" });
    await writeTestDeliverable(ctx, companyId, workProduct.id);
    await ctx.db.update(tasks).set({ createdByKind: "agent", createdById: writer.id }).where(eq(tasks.id, task!.id));
    const asWriter = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task!.id)).id);
    const requestId = String((await (await ctx.request("PATCH", `${base()}/tasks/${task!.id}`, { status: "done" }, asWriter)).json()).error.details.requestId);
    const requests = await (await ctx.request("GET", `${base()}/tasks/${task!.id}/interactions`)).json();
    const attemptId = requests.items.find((row: { id: string }) => row.id === requestId).payload.requestAttemptId;
    expect((await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name the price in each script.", shownAttemptId: attemptId })).status).toBe(200);
    expect(await readNote(`verdict:${task!.id}:r1`)).toMatchObject({ taskId: task!.id, personId: ctx.operator.id, businessFunctionId: functionId, text: "Name the price in each script." });
    expect(await readNote(`verdict:${task!.id}:r2`)).toBeNull();
  });

  it("in a send-back is read with the version of the work product and the passage that the person marked", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every script for my approval before it goes out.", act: "send_out_deliverable" }, by());
    const { task, workProduct } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Mem0 video" });
    await ctx.db.update(tasks).set({ createdByKind: "agent", createdById: writer.id }).where(eq(tasks.id, task!.id));
    const asWriter = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task!.id)).id);
    for (const body of ["Mem0 is a memory layer.", "Mem0 is a memory layer.\n\nPricing: call us."]) expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { ...await deliverableBase(ctx, asWriter), body, note: "A version." }, asWriter)).status).toBe(200);
    const held = async (reviewOffer?: Record<string, string>) => {
      const response = await ctx.request("PATCH", `${base()}/tasks/${task!.id}`, { status: "done", reviewOffer }, asWriter);
      const result = await response.json();
      expect(result.error.details, JSON.stringify(result)).toHaveProperty("requestId");
      return String(result.error.details.requestId);
    };
    const sendBack = async (note: string, reviewOffer?: Record<string, string>) => {
      const requestId = await held(reviewOffer);
      const response = await ctx.request("GET", `${base()}/tasks/${task!.id}/interactions`);
      const { items } = await response.json();
      const shownAttemptId = items.find((item: { id: string }) => item.id === requestId).payload.requestAttemptId;
      const result = await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note, shownAttemptId });
      expect(result.status, await result.clone().text()).toBe(200);
    };

    await sendBack("Make it shorter.");
    expect((await readNote(`verdict:${task!.id}:r1`))?.version).toEqual({ workProductTitle: "Mem0 video", revisionNumber: 2, marked: null });

    const [thread] = await ctx.db.select().from(requestThreads).where(eq(requestThreads.sourceTaskId, task!.id));
    const revised = await ctx.request("PUT", "/api/v1/agents/me/deliverable", { ...await deliverableBase(ctx, asWriter),
      body: "Memory layer.\n\nPricing: call us.", note: "Shortened the opening." }, asWriter);
    expect(revised.status, await revised.clone().text()).toBe(200);
    const doc = (await findDocumentByOwnerKey(ctx.db, companyId, "work_product", workProduct.id, WORK_PRODUCT_DELIVERABLE_KEY))!;
    const mark = (quote: string, createdById: string, resolved: boolean) =>
      ctx.db.insert(documentAnnotations).values({ id: newId(), companyId, documentId: doc.id, revisionId: doc.currentRevisionId, quote, createdByKind: "user", createdById, ...(resolved ? { resolvedAt: new Date(), resolvedByUserId: ctx.operator.id } : {}) });
    // A passage of another person and a resolved passage do not count.
    await mark("Mem0 is a memory layer.", crypto.randomUUID(), false);
    await mark("Mem0 is a memory layer.", ctx.operator.id, true);
    await ctx.services.annotations.create(companyId, doc.id, { quote: "Pricing: call us.", body: "Say the price." }, by());
    await sendBack("Name the price in each script.", { threadId: thread!.id, expectedAttemptId: thread!.handoff!.attemptId,
      expectedOwnerMessageId: thread!.handoff!.ownerMessageId, revisionId: doc.currentRevisionId!, subject: "Review the shorter script",
      body: "I shortened the opening.", deliveryKey: newId() });
    expect(await readNote(`verdict:${task!.id}:r2`)).toMatchObject({ text: "Name the price in each script.", version: { workProductTitle: "Mem0 video", revisionNumber: 3, marked: "Pricing: call us." } });
  });

  it("in a comment has no version", async () => {
    const task = await aTask();
    expect((await readNote(await comment(task.id, "Open each video with a number.")))?.version).toBeNull();
  });

  it("in a task the person creates is read with the title and the description", async () => {
    const res = await ctx.request("POST", `${base()}/tasks`, { title: "Every video opens with a number", description: "Do this on each video from now on.", businessFunctionId: functionId });
    expect(res.status).toBe(201);
    const task = (await res.json()) as Task;
    expect(await readNote(`brief:${task.id}`)).toMatchObject({ taskId: task.id, text: "Every video opens with a number\n\nDo this on each video from now on." });
  });

  it("is not in a stage task that the server opens for the person", async () => {
    const { task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Mem0 video" });
    expect(task).toBeTruthy();
    expect(await readNote(`brief:${task!.id}`)).toBeNull();
  });

  it("is not in a comment of an agent, or in a source the server does not know", async () => {
    const task = await aTask();
    const id = newId();
    await ctx.db.insert(taskComments).values({ id, companyId, taskId: task.id, authorKind: "agent", authorId: writer.id, body: "The work is done." });
    expect(await readNote(`comment:${id}`)).toBeNull();
    expect(await readNote(`comment:${newId()}`)).toBeNull();
    expect(await readNote("other:1")).toBeNull();
  });
});

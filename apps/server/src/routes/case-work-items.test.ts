import { eq } from "drizzle-orm";
import { agentWakeupRequests, businessFunctions, cases as casesTable } from "@hindsight-os/db";
import type { Case } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * A work item is a `cases` row.
 *
 * So this file pushes on the three things P2 added to that row: the business function it belongs to, the type
 * whose field list its answers are checked against, and what it asks a person for.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;

/** The channel, with the one type a short video is. `sha256` is optional; the duration is not. */
async function theChannel() {
  const made = await createBusinessFunction(ctx, companyId, {
    teamId,
    name: "Generated Genius AI",
    slug: "generated-genius-ai",
    traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true },
    deliverableTypes: [
      {
        key: "short-video",
        label: "Short video",
        fields: [
          { name: "duration-seconds", kind: "number", required: true },
          { name: "published-on", kind: "date" },
          { name: "paid", kind: "boolean" },
          { name: "sha256", kind: "text" },
        ],
      },
    ],
  });
  return { functionId: made.id, typeId: made.deliverableTypes[0]!.id };
}

/** The row itself, because the `Case` response does not carry the three new links yet. */
const row = async (caseId: string) => (await ctx.db.select().from(casesTable).where(eq(casesTable.id, caseId)))[0]!;

describe("a work item and its business function", () => {
  it("files a case under a function and a type, and keeps only the fields the type declares", async () => {
    const { functionId, typeId } = await theChannel();
    const filed = await json<Case>("POST", "/cases", {
      title: "Why bridges stand up",
      businessFunctionId: functionId,
      deliverableTypeId: typeId,
      fields: { "duration-seconds": 58, sha256: "abc123", unasked: "dropped" },
    });
    expect(filed.fields).toEqual({ "duration-seconds": 58, sha256: "abc123" });
    expect(await row(filed.id)).toMatchObject({ businessFunctionId: functionId, deliverableTypeId: typeId });
  });

  /** Decision 5: a missing required field is a 400, not a screen that renders nothing. */
  it("refuses a work item that does not answer a required field of its type", async () => {
    const { typeId } = await theChannel();
    const res = await ctx.request("POST", `${base()}/cases`, { title: "No duration", deliverableTypeId: typeId, fields: { sha256: "abc123" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.details.field).toBe("fields.duration-seconds");
  });

  it("checks each kind the type declares", async () => {
    const { typeId } = await theChannel();
    const file = (fields: Record<string, unknown>) => ctx.request("POST", `${base()}/cases`, { title: "x", deliverableTypeId: typeId, fields });
    expect((await file({ "duration-seconds": "58" })).status).toBe(400);
    expect((await file({ "duration-seconds": 58, "published-on": "soon" })).status).toBe(400);
    expect((await file({ "duration-seconds": 58, paid: "yes" })).status).toBe(400);
    expect((await file({ "duration-seconds": 58, sha256: 7 })).status).toBe(400);
    expect((await file({ "duration-seconds": 58, "published-on": "2026-10-28", paid: true, sha256: "abc" })).status).toBe(201);
  });

  it("refuses a function or a type from another company, and an id that names nothing", async () => {
    const { functionId, typeId } = await theChannel();
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const unknownFunction = await ctx.request("POST", `${base()}/cases`, { title: "x", businessFunctionId: UNKNOWN_ID });
    expect(unknownFunction.status).toBe(404);
    expect((await unknownFunction.json()).error.details.field).toBe("businessFunctionId");
    const unknownType = await ctx.request("POST", `${base()}/cases`, { title: "x", deliverableTypeId: UNKNOWN_ID });
    expect(unknownType.status).toBe(404);
    expect((await unknownType.json()).error.details.field).toBe("deliverableTypeId");
    // The same ids are not reachable from the other company either.
    expect((await ctx.request("POST", `/api/v1/companies/${other.id}/cases`, { title: "x", businessFunctionId: functionId })).status).toBe(404);
    expect((await ctx.request("POST", `/api/v1/companies/${other.id}/cases`, { title: "x", deliverableTypeId: typeId })).status).toBe(404);
  });

  it("re-checks the fields when the type changes, and keeps the ask the work item carries", async () => {
    const { functionId, typeId } = await theChannel();
    const filed = await json<Case>("POST", "/cases", {
      title: "What should this channel be about",
      businessFunctionId: functionId,
      asks: { verb: "decide", options: [{ key: "how-things-work", label: "How things work", detail: "Engineering, nature, history" }, { key: "ai-news", label: "AI news" }] },
    });
    expect(await row(filed.id)).toMatchObject({ asks: { verb: "decide" } });

    // Giving it the type now checks the answers it already holds, and it has none.
    const typed = await ctx.request("PATCH", `${base()}/cases/${filed.id}`, { deliverableTypeId: typeId });
    expect(typed.status).toBe(400);
    expect(await (await ctx.request("PATCH", `${base()}/cases/${filed.id}`, { deliverableTypeId: typeId, fields: { "duration-seconds": 58 } })).json()).toMatchObject({ fields: { "duration-seconds": 58 } });

    const answered = await ctx.request("PATCH", `${base()}/cases/${filed.id}`, { asks: null });
    expect(answered.status).toBe(200);
    expect((await row(filed.id)).asks).toBeNull();
  });

  it("takes a do ask, with its instruction and its button", async () => {
    const { functionId } = await theChannel();
    const filed = await json<Case>("POST", "/cases", {
      title: "Connect YouTube",
      businessFunctionId: functionId,
      asks: { verb: "do", instruction: "Sign in to YouTube Studio in the built-in browser.", confirmLabel: "I signed in" },
    });
    expect((await row(filed.id)).asks).toEqual({ verb: "do", instruction: "Sign in to YouTube Studio in the built-in browser.", confirmLabel: "I signed in" });
    // Two verbs and no more.
    expect((await ctx.request("POST", `${base()}/cases`, { title: "x", asks: { verb: "wait" } })).status).toBe(400);
  });

  /** A case filed with none of this still works, which is every case the product filed before P2. */
  it("still files a case that names no function, no type and no ask", async () => {
    const filed = await json<Case>("POST", "/cases", { title: "Just a case" });
    expect(await row(filed.id)).toMatchObject({ businessFunctionId: null, deliverableTypeId: null, asks: null });
  });
});

describe("one open version per identity", () => {
  /** The cards, with the competitor as the identity of each one. */
  async function theCards() {
    const made = await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Battlecards",
      slug: "battlecards",
      traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true },
      deliverableTypes: [
        {
          key: "battlecard",
          label: "Battlecard",
          fields: [
            { name: "competitor", kind: "text", required: true, identity: true },
            { name: "what-changed", kind: "text" },
          ],
        },
      ],
    });
    return { functionId: made.id, typeId: made.deliverableTypes[0]!.id };
  }

  /** Run three filed CASE-13 and CASE-14: a second Mem0 card and a second Zep card. */
  it("updates the open card of the same competitor and answers 200 with reused", async () => {
    const { functionId, typeId } = await theCards();
    const card = (competitor: string, description: string) => ({ title: `${competitor} battlecard`, description, businessFunctionId: functionId, deliverableTypeId: typeId, fields: { competitor, "what-changed": description } });
    const first = await ctx.request("POST", `${base()}/cases`, card("Mem0", "First card."));
    expect(first.status).toBe(201);
    const filed = (await first.json()) as Case & { reused?: boolean };
    expect(filed.reused).toBeUndefined();

    const again = await ctx.request("POST", `${base()}/cases`, card(" mem0 ", "Second card."));
    expect(again.status).toBe(200);
    const reused = (await again.json()) as Case & { reused?: boolean };
    expect(reused).toMatchObject({ id: filed.id, reused: true, description: "Second card.", fields: { "what-changed": "Second card." } });
    const events = await ctx.services.pipelines.events(companyId, filed.id);
    expect(events.some((event) => event.kind === "note")).toBe(true);

    const zep = await ctx.request("POST", `${base()}/cases`, card("Zep", "Zep card."));
    expect(zep.status).toBe(201);
    const open = await ctx.db.select().from(casesTable).where(eq(casesTable.deliverableTypeId, typeId));
    expect(open).toHaveLength(2);
  });

  /** Two runs file the same competitor at the same moment. One card comes out. */
  it("keeps one open card when five of the same competitor are filed at once", async () => {
    const { functionId, typeId } = await theCards();
    const body = (n: number) => ({ title: "Mem0 battlecard", description: `Version ${n}.`, businessFunctionId: functionId, deliverableTypeId: typeId, fields: { competitor: "Mem0" } });
    const codes = (await Promise.all([1, 2, 3, 4, 5].map((n) => ctx.request("POST", `${base()}/cases`, body(n))))).map((res) => res.status).sort();
    expect(codes).toEqual([200, 200, 200, 200, 201]);
    const open = await ctx.db.select().from(casesTable).where(eq(casesTable.deliverableTypeId, typeId));
    expect(open).toHaveLength(1);
  });

  /** The note on a new version names the run, like the created event, so the card counts as filed from that run. */
  it("writes the run on the note of a new version", async () => {
    const { functionId, typeId } = await theCards();
    const writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, companyId, { title: "Write the cards", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const run = await startRun(ctx, companyId, writer.id, task.id);
    const body = { title: "Mem0 battlecard", businessFunctionId: functionId, deliverableTypeId: typeId, fields: { competitor: "Mem0" } };
    const first = await json<Case>("POST", "/cases", body);
    expect((await ctx.request("POST", `${base()}/cases`, body, boundAgent(writer.apiKey.token, run.id))).status).toBe(200);
    const notes = (await ctx.services.pipelines.events(companyId, first.id)).filter((event) => event.kind === "note");
    expect(notes.at(-1)?.data).toMatchObject({ runId: run.id });
  });

  /** The person is reading the card. A new version under their eyes would change what they approve. */
  it("refuses a new version while the card waits for the person's approval", async () => {
    const { functionId, typeId } = await theCards();
    const body = { title: "Mem0 battlecard", businessFunctionId: functionId, deliverableTypeId: typeId, fields: { competitor: "Mem0" } };
    const first = await json<Case>("POST", "/cases", body);
    await ctx.services.approvals.create(
      companyId,
      { title: `Publish: ${first.identifier}`, rationale: "", payload: {}, subject: { kind: "task_action", action: "Publish", taskIdentifier: first.identifier, taskTitle: first.title, taskId: null }, taskIds: [], effect: { kind: "publish_deliverable", caseId: first.id } },
      { kind: "user", id: ctx.operator.id },
    );
    const again = await ctx.request("POST", `${base()}/cases`, { ...body, description: "A change." });
    expect(again.status).toBe(409);
    expect((await again.json()).error.message).toBe(`${first.identifier} waits for the person's approval. File a change after they decide.`);
    expect((await row(first.id)).description).toBe("");
  });

  /** A function built before the identity flag stores the competitor field without it. The catalog entry has it. */
  it("keeps one card per competitor on a function whose stored type has no identity flag", async () => {
    const made = await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Battlecards",
      slug: "battlecards",
      traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true },
      deliverableTypes: [{ key: "battlecard", label: "Battlecard", fields: [{ name: "competitor", kind: "text", required: true }] }],
    });
    await ctx.db.update(businessFunctions).set({ solutionKey: "watch-competitors" }).where(eq(businessFunctions.id, made.id));
    const body = { title: "Mem0 battlecard", businessFunctionId: made.id, deliverableTypeId: made.deliverableTypes[0]!.id, fields: { competitor: "Mem0" } };
    const first = await json<Case>("POST", "/cases", body);
    const again = await ctx.request("POST", `${base()}/cases`, body);
    expect(again.status).toBe(200);
    expect(((await again.json()) as Case).id).toBe(first.id);
  });

  /** A published card is history. The next version of it is a new card. */
  it("files a new card when the card of that competitor is resolved", async () => {
    const { functionId, typeId } = await theCards();
    const body = { title: "Mem0 battlecard", businessFunctionId: functionId, deliverableTypeId: typeId, fields: { competitor: "Mem0" } };
    const first = await json<Case>("POST", "/cases", body);
    await ctx.db.update(casesTable).set({ status: "resolved", resolvedAt: new Date() }).where(eq(casesTable.id, first.id));
    const next = await ctx.request("POST", `${base()}/cases`, body);
    expect(next.status).toBe(201);
    expect(((await next.json()) as Case).id).not.toBe(first.id);
  });
});

describe("a note on a work item", () => {
  /** A note is a comment on the work task, so the agent is woken for it. The timeline row alone wakes nobody. */
  it("posts the note to the work task's thread, and queues a wake for its agent", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Watcher" })) as { id: string };
    const task = await ctx.services.tasks.create(companyId, { title: "Read the pages", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: agent.id }, parentTaskId: null, projectId: null, dueDate: null }, actor);
    const item = await ctx.services.pipelines.createCase(companyId, { title: "Read the pages", description: "", fields: {}, priority: 0, pipelineId: null, parentCaseId: null, labelIds: [] }, actor);
    await ctx.services.pipelines.linkTask(companyId, item.id, task.id, "work", actor);
    await ctx.services.pipelines.note(companyId, item.id, "The competitors are Hindsight, Mem0, Zep and Letta.", actor);
    const thread = await ctx.services.tasks.thread(companyId, task.id);
    const comments = thread.items.flatMap((entry) => (entry.type === "comment" ? [entry.comment.body] : []));
    expect(comments).toContain("The competitors are Hindsight, Mem0, Zep and Letta.");
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id));
    expect(wakes.some((wake) => wake.reason === "commented")).toBe(true);
  });

  /** The board draws the agent's face and the sentence it stopped on, so the link carries both. */
  it("says who has each linked task, and why it is stopped", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Watcher" })) as { id: string; name: string };
    const task = await ctx.services.tasks.create(companyId, { title: "Read", description: "", status: "in_progress", priority: 0, assignee: { kind: "agent", id: agent.id }, parentTaskId: null, projectId: null, dueDate: null }, actor);
    const item = await ctx.services.pipelines.createCase(companyId, { title: "Read", description: "", fields: {}, priority: 0, pipelineId: null, parentCaseId: null, labelIds: [] }, actor);
    await ctx.services.pipelines.linkTask(companyId, item.id, task.id, "work", actor);
    await ctx.db.transaction((tx) => ctx.services.blockers.block(tx, { companyId, taskId: task.id, cause: "agent_blocked", params: { agent: agent.name, detail: "No competitors named." } }));
    const view = await ctx.services.pipelines.getCase(companyId, item.id);
    expect(view.tasks[0]).toMatchObject({ assignee: { kind: "agent", id: agent.id }, blocked: { code: "agent_blocked", params: { detail: "No competitors named." } } });
  });

  /** A work item with no work task keeps its note on the timeline and nowhere else. */
  it("keeps a note on a work item with no work task on the timeline", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const item = await ctx.services.pipelines.createCase(companyId, { title: "Just a case", description: "", fields: {}, priority: 0, pipelineId: null, parentCaseId: null, labelIds: [] }, actor);
    const events = await ctx.services.pipelines.note(companyId, item.id, "Noted.", actor);
    expect(events.some((event) => event.kind === "note")).toBe(true);
  });
});

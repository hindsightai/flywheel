import { seedApproval } from "../support/decisions";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { deliverableTypes, newId, tasks, type Executor } from "@hindsightai/db";
import { OrganizationEvent, type OrganizationEventType, type Task } from "@hindsightai/shared";
import type { AppEnv } from "../../src/env";
import { insertActivity } from "../../src/repos/task-activity";
import { createBusinessFunction, createCompany, createTask, createTeam, finishRun, hireAgent, startRun, firstTaskOf } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { OrganizationEventBus } from "../../src/services/organization-events";
import { KEEPALIVE_MS, organizationEventRoutes } from "../../src/routes/organization-events";

let ctx: TestContext;
let companyId: string;
let agent: { id: string; name: string };
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  agent = (await hireAgent(ctx, companyId, { name: "Wren Ito", title: "Writer" })) as { id: string; name: string };
});
afterAll(() => ctx.close());

interface Frame {
  event: string;
  id: string;
  data: OrganizationEvent;
}

/**
 * Opens the organization stream and keeps every frame it sends. `until` waits for a frame that matches.
 *
 * Cancelling the reader is what reaches the server's `stream.onAbort`.
 */
async function openStream() {
  const res = await ctx.app.request(`/api/v1/companies/${companyId}/events/stream`);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const frames: Frame[] = [];
  let buffer = "";
  let done = false;
  const pump = (async () => {
    while (!done) {
      const chunk = await reader.read().catch(() => ({ done: true, value: undefined }));
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const raw = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (raw.startsWith(":")) continue;
        const fields: Record<string, string> = Object.fromEntries(raw.split("\n").map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]));
        frames.push({ event: fields.event ?? "", id: fields.id ?? "", data: OrganizationEvent.parse(JSON.parse(fields.data ?? "null")) });
      }
    }
  })();
  // The bus has the subscriber once the stream loop runs.
  await vi.waitFor(() => expect(ctx.services.organizationEvents.bus.listenerCount(companyId)).toBe(1));
  return {
    frames,
    of: <T extends OrganizationEventType>(type: T) => frames.filter((f) => f.event === type).map((f) => f.data as Extract<OrganizationEvent, { type: T }>),
    async until<T extends OrganizationEventType>(type: T, match: (event: Extract<OrganizationEvent, { type: T }>) => boolean = () => true) {
      let found: Extract<OrganizationEvent, { type: T }> | undefined;
      await vi.waitFor(
        () => {
          found = frames.filter((f) => f.event === type).map((f) => f.data as Extract<OrganizationEvent, { type: T }>).find(match);
          expect(found, `a ${type} frame`).toBeDefined();
        },
        { timeout: 3000 },
      );
      return found!;
    },
    async close() {
      done = true;
      await reader.cancel();
      await pump;
      await vi.waitFor(() => expect(ctx.services.organizationEvents.bus.listenerCount(companyId)).toBe(0));
    },
  };
}

const aTask = async (body: Record<string, unknown> = {}) => (await createTask(ctx, companyId, { title: "Write the launch post", ...body })) as Task;

describe("the organization stream: runs", () => {
  it("sends run.started with the agent and the task, and the frame names the type and the event id", async () => {
    const task = await aTask();
    const stream = await openStream();
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const started = await stream.until("run.started");
    expect(started).toMatchObject({ v: 1, companyId, id: `${run.id}:started`, forYou: true, run: { id: run.id, routine: false, startedByAnswer: false }, agent: { id: agent.id, name: "Wren Ito" }, task: { id: task.id, identifier: task.identifier, title: "Write the launch post" } });
    expect(stream.frames.find((f) => f.event === "run.started")?.id).toBe(`${run.id}:started`);
    await stream.close();
  });

  it("sends run.ended with the outcome and what the run left for a person", async () => {
    const task = await aTask({ assignee: { kind: "agent", id: agent.id } });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const stream = await openStream();
    await ctx.services.interactions.ask(companyId, agent.id, task.id, run.id, { kind: "questions", title: "Which tone?", payload: { questions: [{ id: "tone", prompt: "Which tone?", selectionMode: "single", required: true, options: [], allowOther: true }] } });
    await finishRun(ctx, run.id, { status: "completed", outcome: "needs_followup" });
    const ended = await stream.until("run.ended");
    expect(ended).toMatchObject({ run: { id: run.id, status: "completed", outcome: "needs_followup" }, agent: { name: "Wren Ito" }, task: { id: task.id }, produced: { waiting: 1, documents: 0, workProducts: 0 } });
    await stream.close();
  });

  it("counts a question that does not stop the task in what the run left for a person", async () => {
    const task = await aTask({ assignee: { kind: "agent", id: agent.id } });
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const stream = await openStream();
    const options = [{ id: "plain", label: "Plain" }, { id: "warm", label: "Warm" }];
    await ctx.services.interactions.ask(companyId, agent.id, task.id, run.id, { kind: "questions", title: "Which tone?", payload: { questions: [{ id: "tone", prompt: "Which tone?", selectionMode: "single", required: true, options, allowOther: true }], blocksTask: false } });
    await finishRun(ctx, run.id, { status: "completed", outcome: "needs_followup" });
    expect(await stream.until("run.ended")).toMatchObject({ run: { id: run.id }, produced: { waiting: 1 } });
    await stream.close();
  });

  it("marks a run of a routine's task as a routine", async () => {
    const task = await aTask();
    await ctx.db.update(tasks).set({ routineRunId: newId() }).where(eq(tasks.id, task.id));
    const stream = await openStream();
    await startRun(ctx, companyId, agent.id, task.id);
    expect((await stream.until("run.started")).run.routine).toBe(true);
    await stream.close();
  });

  it("marks a run the clock started as a routine, with no task", async () => {
    const stream = await openStream();
    await startRun(ctx, companyId, agent.id, null, "timer");
    const started = await stream.until("run.started");
    expect(started).toMatchObject({ task: null, forYou: true, run: { routine: true, invocationSource: "timer" } });
    await stream.close();
  });
});

describe("the organization stream: tasks", () => {
  it("sends task.created with who made it and the function", async () => {
    const stream = await openStream();
    const task = await aTask();
    const created = await stream.until("task.created");
    expect(created).toMatchObject({ id: expect.any(String), task: { id: task.id, status: task.status, businessFunctionId: null }, by: { kind: "user", id: ctx.operator.id, name: expect.any(String) }, forYou: true });
    await stream.close();
  });

  it("sends task.status_changed with the two statuses", async () => {
    const task = await aTask();
    const stream = await openStream();
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { status: "in_review" });
    expect(res.status).toBe(200);
    const changed = await stream.until("task.status_changed");
    expect(changed).toMatchObject({ task: { id: task.id, status: "in_review" }, before: task.status, after: "in_review", by: { kind: "user" } });
    await stream.close();
  });

  it("sends task.comment_posted with the agent and the first line in plain text", async () => {
    const task = await aTask();
    const stream = await openStream();
    const body = `## Draft **ready** for [review](https://example.com)\n\nThe rest of the note.`;
    await ctx.services.tasks.addComment(companyId, task.id, { body }, { kind: "agent", id: agent.id });
    const posted = await stream.until("task.comment_posted");
    expect(posted).toMatchObject({ task: { id: task.id }, author: { kind: "agent", id: agent.id, name: "Wren Ito" }, summary: "Draft ready for review" });
    await stream.close();
  });

  it("cuts a long first line at 140 characters", async () => {
    const task = await aTask();
    const stream = await openStream();
    await ctx.services.tasks.addComment(companyId, task.id, { body: "word ".repeat(80) }, { kind: "agent", id: agent.id });
    const posted = await stream.until("task.comment_posted");
    expect(posted.summary.length).toBeLessThanOrEqual(140);
    expect(posted.summary.endsWith("…")).toBe(true);
    await stream.close();
  });

  it("sends task.updated for any other change, with the activity kind", async () => {
    const task = await aTask();
    const stream = await openStream();
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { priority: 1 });
    expect(await stream.until("task.updated")).toMatchObject({ task: { id: task.id }, change: "priority_changed" });
    await stream.close();
  });
});

describe("the organization stream: requests", () => {
  it("sends request.waiting when an agent asks, with the kind and the plain title", async () => {
    const task = await aTask();
    const stream = await openStream();
    const asked = await ctx.services.interactions.ask(companyId, agent.id, task.id, null, { kind: "questions", title: "Which tone?", payload: { questions: [{ id: "tone", prompt: "Which tone?", selectionMode: "single", required: true, options: [], allowOther: true }] } });
    const waiting = await stream.until("request.waiting");
    expect(waiting).toMatchObject({ task: { id: task.id }, request: { id: asked.id, kind: "questions", category: "question", title: "Which tone?", held: null }, agent: { id: agent.id, name: "Wren Ito" }, forYou: true });
    await stream.close();
  });

  it("sends request.settled when a person answers", async () => {
    const task = await aTask();
    const asked = await ctx.services.interactions.ask(companyId, agent.id, task.id, null, { kind: "questions", title: "Which tone?", payload: { questions: [{ id: "tone", prompt: "Which tone?", selectionMode: "single", required: true, options: [], allowOther: true }] } });
    const stream = await openStream();
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/respond`, { answers: [{ questionId: "tone", otherText: "Warm" }] });
    expect(res.status).toBeLessThan(300);
    expect(await stream.until("request.settled")).toMatchObject({ task: { id: task.id }, requestId: asked.id, by: { kind: "user", id: ctx.operator.id } });
    await stream.close();
  });

  it("sends a held hire as held_hire, with the held facts", async () => {
    const task = await aTask();
    const stream = await openStream();
    await ctx.db.transaction((tx) =>
      seedApproval(ctx, tx,
        companyId,
        task.id,
        { title: "Hire Ada Park", effect: { kind: "hire_agent", agentId: agent.id }, subject: { kind: "hire", name: "Ada Park", role: "general", title: "Researcher", charter: "" } } as never,
        { kind: "agent", id: agent.id },
      ),
    );
    const waiting = await stream.until("request.waiting");
    expect(waiting.request).toMatchObject({ kind: "approve", category: "held_hire", held: { kind: "hire", name: "Ada Park", title: "Researcher" } });
    await stream.close();
  });
});

describe("the organization stream: work products", () => {
  it("sends work_product.stage_changed with the title and the stage name", async () => {
    const teamId = (await createTeam(ctx, companyId, { name: "Articles", slug: "articles-team", agentIds: [agent.id] })).id;
    const made = await createBusinessFunction(ctx, companyId, { teamId, name: "Articles", slug: "articles", deliverableTypes: [{ key: "ticket", label: "Ticket", isDeliverable: false, fields: [] }] });
    const typeId = made.deliverableTypes[0]!.id;
    const by = { kind: "user" as const, id: ctx.operator.id };
    const pipeline = await ctx.services.pipelines.createPipeline(
      companyId,
      { key: "ticket-stages", name: "Ticket stages", description: "", intakeForm: [], stages: [{ key: "open", name: "Open", description: "", ownerAgentId: null, isTerminal: false, slaMinutes: null, position: 0 }, { key: "doing", name: "Doing", description: "", ownerAgentId: null, isTerminal: false, slaMinutes: null, position: 1 }] },
      by,
    );
    const ids = new Map(pipeline.stages.map((s) => [s.key, s.id]));
    await ctx.services.pipelines.putTransitions(companyId, pipeline.id, [{ fromStageId: ids.get("open")!, toStageId: ids.get("doing")! }]);
    await ctx.db.update(deliverableTypes).set({ pipelineId: pipeline.id }).where(eq(deliverableTypes.id, typeId));
    const stream = await openStream();
    const { workProduct } = await firstTaskOf(ctx, typeId).then((task) => ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId: made.id, typeId, title: "Fix the sign-up form", fields: {}, source: "person", by, task, scheduled: null })));
    expect(await stream.until("work_product.stage_changed", (e) => e.change === "created")).toMatchObject({ workProduct: { id: workProduct.id, title: "Fix the sign-up form", businessFunctionId: made.id }, stage: { name: "Open" } });
    await ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: workProduct.id, toStageKey: "doing", by, note: null }));
    expect(await stream.until("work_product.stage_changed", (e) => e.change === "moved")).toMatchObject({ stage: { name: "Doing" }, by: { kind: "user" } });
    await stream.close();
  });
});

describe("the organization stream: who is told", () => {
  it("sends every reader the event, and marks forYou false on a task the reader is not part of", async () => {
    const mine = await aTask({ title: "Mine" });
    const theirs = await aTask({ title: "Theirs" });
    await ctx.db.update(tasks).set({ createdByKind: null, createdById: null, assigneeKind: null, assigneeId: null }).where(eq(tasks.id, theirs.id));
    const stream = await openStream();
    const hidden = await startRun(ctx, companyId, agent.id, theirs.id);
    await finishRun(ctx, hidden.id, { status: "failed", outcome: "failed" });
    const shown = await startRun(ctx, companyId, agent.id, mine.id);
    await finishRun(ctx, shown.id, { status: "failed", outcome: "failed" });
    const ofTheirs = await stream.until("run.ended", (e) => e.task?.id === theirs.id);
    const ofMine = await stream.until("run.ended", (e) => e.task?.id === mine.id);
    expect(ofTheirs.forYou).toBe(false);
    expect(ofMine.forYou).toBe(true);
    await stream.close();
  });

  it("marks forYou on a run the reader's answer started, on a task they are not otherwise part of", async () => {
    const theirs = await aTask({ title: "Theirs" });
    await ctx.db.update(tasks).set({ createdByKind: null, createdById: null, assigneeKind: null, assigneeId: null }).where(eq(tasks.id, theirs.id));
    const outcome = await ctx.services.wakes.enqueue(null, { companyId, agentId: agent.id, taskId: theirs.id, reason: "question_answered", detail: "answer", requestedBy: { kind: "user", id: ctx.operator.id }, payload: {} });
    expect(outcome.kind).toBe("enqueued");
    const wakeId = outcome.kind === "enqueued" ? outcome.wake.id : null;
    const stream = await openStream();
    const created = await ctx.runtime.runs.create(null, { companyId, agentId: agent.id, taskId: theirs.id, wakeId, invocationSource: "question_answered", harness: "fake" });
    await ctx.runtime.runs.start(created.id);
    const started = await stream.until("run.started");
    expect(started).toMatchObject({ forYou: true, run: { startedByAnswer: true } });
    await stream.close();
  });

  it("replays nothing from before the stream opened", async () => {
    await aTask({ title: "Before" });
    const stream = await openStream();
    await aTask({ title: "After" });
    await stream.until("task.created", (e) => e.task.title === "After");
    expect(stream.of("task.created").map((e) => e.task.title)).toEqual(["After"]);
    await stream.close();
  });
});

describe("the publish point", () => {
  it("tells the stream nothing about a change that rolled back", async () => {
    const task = await aTask();
    const stream = await openStream();
    await expect(
      ctx.db.transaction(async (tx: Executor) => {
        await insertActivity(tx, { id: newId(), companyId, taskId: task.id, actorKind: null, actorId: null, kind: "priority_changed", data: { before: "medium", after: "high" } });
        throw new Error("roll back");
      }),
    ).rejects.toThrow("roll back");
    // A change after it proves the stream is live, and that the rolled-back one never arrived before it.
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { status: "in_review" });
    await stream.until("task.status_changed");
    expect(stream.of("task.updated")).toEqual([]);
    await stream.close();
  });

  it("tells the stream only after the transaction commits", async () => {
    const task = await aTask();
    const stream = await openStream();
    await ctx.db.transaction(async (tx: Executor) => {
      await insertActivity(tx, { id: newId(), companyId, taskId: task.id, actorKind: null, actorId: null, kind: "priority_changed", data: { before: "medium", after: "high" } });
      await new Promise((r) => setTimeout(r, 300));
      expect(stream.of("task.updated")).toEqual([]);
    });
    await stream.until("task.updated");
    await stream.close();
  });
});

describe("the keepalive", () => {
  it("sends a comment frame every 25 seconds, which an EventSource never dispatches", async () => {
    expect(KEEPALIVE_MS).toBe(25_000);
    const bus = new OrganizationEventBus();
    const routes = organizationEventRoutes({
      bus,
      db: ctx.db,
      principal: (async () => ({ kind: "user", user: { id: ctx.operator.id } })) as never,
      companies: { get: async () => ({}) as never },
      keepaliveMs: 20,
    });
    const app = new Hono<AppEnv>().route("/", routes);
    const res = await app.request(`/api/v1/companies/${companyId}/events/stream`);
    const reader = res.body!.getReader();
    let raw = "";
    while (!raw.includes("\n\n")) raw += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(raw).toBe(": ping\n\n");
  });
});

it("announces a committed hire before a run ends without creating a task alert", async () => {
  const stream = await openStream();
  try {
    const hired = await hireAgent(ctx, companyId, { name: "Mina Chan", title: "Editor" }) as { id: string };
    const event = await stream.until("agent.hired", e => e.id === hired.id);
    expect(event).toMatchObject({ companyId, forYou: true });
    expect(event).not.toHaveProperty("task");
  } finally {
    await stream.close();
  }
});

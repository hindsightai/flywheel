import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { pipelineStages } from "@hindsight-os/db";
import type { Pipeline, Task } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * Part 8, Task 8.3: a stage holds until its owner moves the task on, and work hangs under its goal.
 *
 * Battlecards run five: the Writer filed a card and moved it through the Watcher's stage in its own run. The
 * Watcher never researched the card. The setup task that produced the cards was not their parent.
 */
type Agent = { id: string; apiKey: { token: string } };
let ctx: TestContext;
let companyId: string;
let watcher: Agent;
let writer: Agent;
let analyst: Agent;
let functionId: string;
let cardTypeId: string;
let stage: (key: string) => { id: string; key: string; name: string };

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { role: "engineer", name, claims: { extra: ["delegation:tasks:create"] } })) as Agent;
  watcher = await hire("Watcher");
  writer = await hire("Writer");
  analyst = await hire("Analyst");
  const made = await json<Pipeline>("POST", "/pipelines", {
    key: "cards",
    name: "Cards",
    stages: [
      { key: "watched", name: "Watched", position: 0, ownerAgentId: watcher.id },
      { key: "drafted", name: "Drafted", position: 1, ownerAgentId: writer.id },
      { key: "review", name: "Review", position: 2, ownerAgentId: analyst.id },
      { key: "published", name: "Published", position: 3, isTerminal: true },
    ],
  });
  const ordered = [...made.stages].sort((a, b) => a.position - b.position);
  const transitions = ordered.slice(0, -1).map((from, index) => ({ fromStageId: from.id, toStageId: ordered[index + 1]!.id }));
  const linked = await json<Pipeline>("PUT", `/pipelines/${made.id}/transitions`, { transitions });
  stage = (key: string) => linked.stages.find((entry) => entry.key === key)!;
  const teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", leadAgentId: analyst.id, agentIds: [watcher.id, writer.id, analyst.id] })).id;
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId,
    name: "Battlecards",
    slug: "battlecards",
    pipelineId: made.id,
    deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }, { name: "where-we-win", kind: "text", required: false }] }],
  });
  functionId = fn.id;
  cardTypeId = fn.deliverableTypes[0]!.id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;
const move = (taskId: string, body: Record<string, unknown>, headers?: Record<string, string>) => ctx.request("POST", `${base()}/tasks/${taskId}/move`, body, headers);
const messageOf = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;
const taskOf = (taskId: string) => json<Task>("GET", `/tasks/${taskId}`);

/** The setup work task on the Writer, and a run of the Writer on it. */
async function writerOnSetup(): Promise<{ setup: Task; key: Record<string, string> }> {
  const setup = (await createTask(ctx, companyId, { title: "Write the first card for each competitor", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } })) as Task;
  const run = await startRun(ctx, companyId, writer.id, setup.id);
  return { setup, key: boundAgent(writer.apiKey.token, run.id) };
}

/** The Writer files a card the way Codex sends it: every optional field present, the parent as null. */
async function fileCard(key: Record<string, string>, competitor: string, extra: Record<string, unknown> = {}): Promise<Task> {
  const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: `Battlecard: ${competitor}`, description: "The card.", parentTaskId: null, deliverableTypeId: cardTypeId, fields: { competitor }, ...extra }, key);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Task;
}

describe("a newly filed card", () => {
  it("starts in the first stage, held by that stage's owner, and wakes the owner", async () => {
    const { key } = await writerOnSetup();
    const card = await fileCard(key, "Letta");
    expect(card.stageId).toBe(stage("watched").id);
    expect(card.assignee).toEqual({ kind: "agent", id: watcher.id });
    expect((await wakesFor(ctx, companyId, watcher.id)).filter((w) => w.taskId === card.id && w.reason === "assigned")).toHaveLength(1);
  });

  it("the agent that filed it cannot move it out of the first stage in the same run", async () => {
    const { key } = await writerOnSetup();
    const card = await fileCard(key, "Letta");
    const refused = await move(card.id, { stageKey: "drafted", note: "Drafted." }, key);
    expect(refused.status).toBe(403);
    expect(await messageOf(refused)).toBe("You filed this task in this run. Watched belongs to Watcher, so the task waits for Watcher's run.");
    expect((await taskOf(card.id)).stageId).toBe(stage("watched").id);
  });

  it("the team lead that filed it in a run cannot skip the first stage in that run", async () => {
    const setup = (await createTask(ctx, companyId, { title: "Start the cards", businessFunctionId: functionId, assignee: { kind: "agent", id: analyst.id } })) as Task;
    const key = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, setup.id)).id);
    const card = await fileCard(key, "Zep");
    const refused = await move(card.id, { stageKey: "drafted" }, key);
    expect(refused.status).toBe(403);
    expect(await messageOf(refused)).toBe("You filed this task in this run. Watched belongs to Watcher, so the task waits for Watcher's run.");
  });
});

/**
 * Run six, fault 10: the Writer wrote each full card in its setup run, before the Watcher's research. A new card
 * starts in Watched with the Watcher. The filer gives what it knows of the subject, and each stage writes its part.
 */
describe("the drafting comes after the research", () => {
  it("refuses a field beyond the required ones from a filer that does not own the first stage", async () => {
    const { key } = await writerOnSetup();
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Battlecard: Mem0", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0", "where-we-win": "Recall." } }, key);
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("A new Battlecard starts in Watched, which belongs to Watcher. File it with its required fields only: competitor. Write where-we-win in a later stage.");
  });

  it("takes an empty optional field, because Codex sends every field", async () => {
    const { key } = await writerOnSetup();
    const card = await fileCard(key, "Mem0", { fields: { competitor: "Mem0", "where-we-win": null } });
    expect(card.stageId).toBe(stage("watched").id);
  });

  it("refuses the filer's field change while another agent holds the card's stage, and takes it in the filer's stage", async () => {
    const { key } = await writerOnSetup();
    const card = await fileCard(key, "Mem0");
    const early = await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { fields: { "where-we-win": "Recall." } }, key);
    expect(early.status).toBe(403);
    expect(await messageOf(early)).toBe("Watched belongs to Watcher, who holds this task. Write its fields when the task reaches your stage.");
    const onCard = boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, card.id)).id);
    expect((await move(card.id, { stageKey: "drafted", note: "Read the pages." }, onCard)).status).toBe(200);
    const drafted = await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { fields: { "where-we-win": "Recall." } }, key);
    expect(drafted.status, await drafted.clone().text()).toBe(200);
  });
});

describe("a stage holds until its owner moves the task on", () => {
  /** A card in Watched, filed by the person. */
  const cardInWatched = async () => {
    const card = (await createTask(ctx, companyId, { title: "Battlecard: Mem0", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } })) as Task;
    expect(card.stageId).toBe(stage("watched").id);
    return card;
  };
  const keyOn = async (agent: Agent, taskId: string) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, taskId)).id);

  it("refuses a team member that does not own the stage, and names the owner", async () => {
    const card = await cardInWatched();
    const refused = await move(card.id, { stageKey: "drafted" }, await keyOn(writer, card.id));
    expect(refused.status).toBe(403);
    expect(await messageOf(refused)).toBe("Watched belongs to Watcher. Only Watcher, the team lead or a person moves the task out of it. Leave the task in Watched, and Watcher works it next.");
  });

  it("lets the stage owner move it on, and the next owner gets it", async () => {
    const card = await cardInWatched();
    const res = await move(card.id, { stageKey: "drafted", note: "Researched." }, await keyOn(watcher, card.id));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Task).assignee).toEqual({ kind: "agent", id: writer.id });
  });

  it("lets the team lead move it out of a stage it does not own", async () => {
    const card = await cardInWatched();
    expect((await move(card.id, { stageKey: "drafted" }, await keyOn(analyst, card.id))).status).toBe(200);
  });

  it("lets a person move it out of any stage", async () => {
    const card = await cardInWatched();
    expect((await move(card.id, { stageKey: "drafted" })).status).toBe(200);
  });
});

describe("work hangs under its goal", () => {
  it("a card filed during a run on a task is that task's child, even when the agent sends the parent as null", async () => {
    const { setup, key } = await writerOnSetup();
    const card = await fileCard(key, "Letta");
    expect(card.parentTaskId).toBe(setup.id);
  });

  it("a card filed during a run on another card hangs beside it, under that card's parent", async () => {
    const { setup, key } = await writerOnSetup();
    const first = await fileCard(key, "Letta");
    const onCard = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, first.id)).id);
    const second = await fileCard(onCard, "Zep");
    expect(second.parentTaskId).toBe(setup.id);
  });

  it("a card that names its parent keeps it", async () => {
    const { key } = await writerOnSetup();
    const other = (await createTask(ctx, companyId, { title: "Another goal", businessFunctionId: functionId })) as Task;
    const card = await fileCard(key, "Letta", { parentTaskId: other.id });
    expect(card.parentTaskId).toBe(other.id);
  });
});

describe("a child task for work a stage owns", () => {
  it("goes to that stage's owner when the agent names the stage", async () => {
    const { key } = await writerOnSetup();
    const card = await fileCard(key, "Mem0");
    const onCard = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, card.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Correct the pricing copy", description: "Read the card's description.", forStage: "Drafted" }, onCard);
    expect(res.status, await res.clone().text()).toBe(201);
    const child = (await res.json()) as Task;
    expect(child.parentTaskId).toBe(card.id);
    expect(child.assignee).toEqual({ kind: "agent", id: writer.id });
    // The child is a step. It does not move through the stages.
    expect(child.stageId).toBeNull();
  });

  it("refuses an assignee that is not the owner of the stage it names", async () => {
    const { key } = await writerOnSetup();
    const card = await fileCard(key, "Mem0");
    const onCard = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, card.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Correct the pricing copy", forStage: "drafted", assigneeAgentId: watcher.id }, onCard);
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("Drafted belongs to Writer. Leave the assignee out, or name Writer.");
  });

  /** Run five: Codex sends null for each optional field it does not set. Null means the field is not set. */
  it("takes null for each optional field as not set", async () => {
    const { key } = await writerOnSetup();
    const card = await fileCard(key, "Mem0");
    const onCard = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, card.id)).id);
    const res = await ctx.request(
      "POST",
      "/api/v1/agents/me/tasks",
      { title: "Check the pricing page", description: null, priority: null, blockedByTaskIds: null, fields: null, forStage: null, assigneeAgentId: null, projectId: null, businessFunctionId: null, deliverableTypeId: null, moves: null, parentTaskId: card.id },
      onCard,
    );
    expect(res.status, await res.clone().text()).toBe(201);
    const child = (await res.json()) as Task;
    expect(child.parentTaskId).toBe(card.id);
  });

  /**
   * Run six: a catalog worker role may not use the "Agent" tool, so its install revokes `delegation:tasks:create`.
   * The prompt still tells every stage owner to file a child for another stage's work. The Writer's `create_task`
   * with `forStage: "Review"` was refused twice. The stage names the assignee, so the child is no delegation.
   */
  it("files a child for a stage of its team's function without the delegation claim", async () => {
    await ctx.services.trust.patch(companyId, writer.id, { canAssignTasks: false });
    const { key } = await writerOnSetup();
    const card = await fileCard(key, "Mem0");
    const onCard = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Review the Mem0 card", description: "Read the card.", forStage: "Review", assigneeAgentId: null, businessFunctionId: functionId }, onCard);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(((await res.json()) as Task).assignee).toEqual({ kind: "agent", id: analyst.id });
    // Work no stage names is still delegation.
    const plain = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Check the pricing page", parentTaskId: card.id }, onCard);
    expect(plain.status).toBe(403);
  });

  it("refuses a stage child without the claim to an agent outside the function's team", async () => {
    const outsider = (await hireAgent(ctx, companyId, { role: "engineer", name: "Outsider" })) as Agent;
    await ctx.services.trust.patch(companyId, outsider.id, { canAssignTasks: false });
    const task = (await createTask(ctx, companyId, { title: "Goal", businessFunctionId: functionId })) as Task;
    const onTask = boundAgent(outsider.apiKey.token, (await startRun(ctx, companyId, outsider.id, task.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Review it", forStage: "Review" }, onTask);
    expect(res.status).toBe(403);
  });

  it("refuses a stage the function does not have, and names the stages it has", async () => {
    const { key } = await writerOnSetup();
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Check the facts", forStage: "fact-check" }, key);
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("This function has no stage fact-check. Its stages are Watched, Drafted, Review, Published.");
  });
});

/**
 * Run six, fault 4: the person sent the Zep card back from Published. It stayed in Published, and the Writer sent
 * the rework to the person with no review. A send-back now puts the card in the reworker's earlier stage, and an
 * agent sends a staged card out only from a stage the card finishes in.
 */
describe("a card sent back goes through review again", () => {
  const holdEveryCard = () => ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });

  /** A card the Writer holds in Published, as the catalog's Published stage gives it to the Writer. */
  async function cardInPublished(): Promise<Task> {
    await ctx.db.update(pipelineStages).set({ ownerAgentId: writer.id }).where(eq(pipelineStages.id, stage("published").id));
    const card = (await createTask(ctx, companyId, { title: "Battlecard: Zep", deliverableTypeId: cardTypeId, fields: { competitor: "Zep" } })) as Task;
    for (const key of ["drafted", "review", "published"]) expect((await move(card.id, { stageKey: key, note: "On." })).status).toBe(200);
    expect((await taskOf(card.id)).assignee).toEqual({ kind: "agent", id: writer.id });
    return card;
  }
  const done = async (taskId: string, agent: Agent) => ctx.request("PATCH", `${base()}/tasks/${taskId}`, { status: "done" }, boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, taskId)).id));

  it("puts the card in the Writer's earlier stage, so it goes out again only after review", async () => {
    await holdEveryCard();
    const card = await cardInPublished();
    const held = await done(card.id, writer);
    expect(held.status).toBe(409);
    const requestId = String(((await held.json()) as { error: { details: { requestId: string } } }).error.details.requestId);

    const back = await ctx.request("POST", `${base()}/interactions/${requestId}/request-change`, { note: "Name one capability Zep does not offer." });
    expect(back.status, await back.clone().text()).toBe(200);
    const after = await taskOf(card.id);
    expect(after.stageId).toBe(stage("drafted").id);
    expect(after.assignee).toEqual({ kind: "agent", id: writer.id });
    expect(after.status).toBe("todo");

    const early = await done(card.id, writer);
    expect(early.status).toBe(409);
    expect(await messageOf(early)).toBe("This task is in Drafted. It goes out from Published only. Move it on through the stages first.");

    expect((await move(card.id, { stageKey: "review", note: "Reworked." }, boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id))).status).toBe(200);
    expect((await move(card.id, { stageKey: "published", note: "Signed off." }, boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, card.id)).id))).status).toBe(200);
    const again = await done(card.id, writer);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: { details: { code: string } } }).error.details.code).toBe("held");
  });

  it("lets a person mark a card done in any stage", async () => {
    const card = (await createTask(ctx, companyId, { title: "Battlecard: Letta", deliverableTypeId: cardTypeId, fields: { competitor: "Letta" } })) as Task;
    const res = await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" });
    expect(res.status).toBe(200);
  });
});

/** Run seven, fault N3: the move took the stage key only, and `forStage` took the name. Both take either now. */
describe("a stage named by its key or its name", () => {
  it("moves a task to a stage named by its name, in any case", async () => {
    const card = (await createTask(ctx, companyId, { title: "Battlecard: Mem0", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } })) as Task;
    expect((await move(card.id, { stageKey: "Drafted" })).status).toBe(200);
    expect((await move(card.id, { stageKey: "REVIEW" })).status).toBe(200);
    expect((await taskOf(card.id)).stageId).toBe(stage("review").id);
  });

  it("refuses a stage the function does not have, and names the stages it has", async () => {
    const card = (await createTask(ctx, companyId, { title: "Battlecard: Mem0", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } })) as Task;
    const refused = await move(card.id, { stageKey: "fact-check" });
    expect(refused.status).toBe(404);
    expect(await messageOf(refused)).toBe("That stage is not one of the stages of Battlecards. Its stages are Watched, Drafted, Review, Published.");
  });

  it("files a child for a stage named by its key, in any case", async () => {
    const { key } = await writerOnSetup();
    const card = await fileCard(key, "Mem0");
    const onCard = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Check the pricing page", forStage: "WATCHED" }, onCard);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(((await res.json()) as Task).assignee).toEqual({ kind: "agent", id: watcher.id });
  });
});

/**
 * Run seven, fault N2: a child filed with forStage had no stage, so a move to Review was refused. The agents set
 * `in_review` by hand, which woke nobody. A child that needs review now enters the function's review stage, and
 * the owner of that stage decides.
 */
describe("a child task that needs review", () => {
  const keyOn = async (agent: Agent, taskId: string) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, taskId)).id);
  const patch = (taskId: string, body: Record<string, unknown>, headers?: Record<string, string>) => ctx.request("PATCH", `${base()}/tasks/${taskId}`, body, headers);

  /** A card in Drafted with the Writer, and a child the Writer filed on it for the Watcher's stage. */
  async function childForWatcher(): Promise<{ card: Task; child: Task }> {
    const card = (await createTask(ctx, companyId, { title: "Battlecard: Letta", deliverableTypeId: cardTypeId, fields: { competitor: "Letta" } })) as Task;
    expect((await move(card.id, { stageKey: "drafted" })).status).toBe(200);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Check Letta's self-hosted runtime", description: "Read the docs.", forStage: "Watched" }, await keyOn(writer, card.id));
    expect(res.status, await res.clone().text()).toBe(201);
    return { card, child: (await res.json()) as Task };
  }
  /** The Watcher hands the child on for review. */
  const handOn = async (child: Task) => move(child.id, { stageKey: "Review", note: "Checked the runtime docs." }, await keyOn(watcher, child.id));

  it("enters the review stage when its owner hands it on, held by the reviewer, who is woken at once", async () => {
    const { child } = await childForWatcher();
    const res = await handOn(child);
    expect(res.status, await res.clone().text()).toBe(200);
    const after = await taskOf(child.id);
    expect(after.stageId).toBe(stage("review").id);
    expect(after.assignee).toEqual({ kind: "agent", id: analyst.id });
    const wake = (await wakesFor(ctx, companyId, analyst.id)).find((w) => w.taskId === child.id);
    expect(wake?.payload).toMatchObject({ childReview: { round: 1, maxRounds: 3, note: "Checked the runtime docs." } });
  });

  it("closes when the reviewer approves it, and the parent's owner wakes with children_completed", async () => {
    const { card, child } = await childForWatcher();
    expect((await handOn(child)).status).toBe(200);
    const res = await patch(child.id, { status: "done", resolution: "The runtime claim holds on both pages." }, await keyOn(analyst, child.id));
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await taskOf(child.id)).status).toBe("done");
    expect((await wakesFor(ctx, companyId, writer.id)).filter((w) => w.taskId === card.id && w.reason === "children_completed")).toHaveLength(1);
  });

  it("refuses an approval with no resolution, because each decision carries a note", async () => {
    const { child } = await childForWatcher();
    expect((await handOn(child)).status).toBe(200);
    const res = await patch(child.id, { status: "done" }, await keyOn(analyst, child.id));
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("Give resolution with done: one sentence on what you checked and why it passes.");
  });

  it("goes back to the agent that handed it on when the reviewer sends it back, with the note", async () => {
    const { child } = await childForWatcher();
    expect((await handOn(child)).status).toBe(200);
    const res = await move(child.id, { stageKey: "watched", note: "Cite the MemFS page with its read date." }, await keyOn(analyst, child.id));
    expect(res.status, await res.clone().text()).toBe(200);
    const after = await taskOf(child.id);
    expect(after.stageId).toBeNull();
    expect(after.assignee).toEqual({ kind: "agent", id: watcher.id });
    const wake = (await wakesFor(ctx, companyId, watcher.id)).find((w) => w.taskId === child.id && (w.payload as Record<string, unknown>).failedReview);
    expect(wake?.payload).toMatchObject({ failedReview: { note: "Cite the MemFS page with its read date." } });
  });

  it("refuses a move past the review stage, and says how to approve", async () => {
    const { child } = await childForWatcher();
    expect((await handOn(child)).status).toBe(200);
    const res = await move(child.id, { stageKey: "published", note: "Approved." }, await keyOn(analyst, child.id));
    expect(res.status).toBe(409);
    expect(await messageOf(res)).toBe("A child task does not move past Review. To approve it, mark it done with update_task and a resolution. To send it back, move it to an earlier stage with a note.");
  });

  it("refuses a send-back with no note", async () => {
    const { child } = await childForWatcher();
    expect((await handOn(child)).status).toBe(200);
    const res = await move(child.id, { stageKey: "watched", note: "" }, await keyOn(analyst, child.id));
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("Say in the note what must change before this task passes review.");
  });

  it("refuses a third send-back, so the reviewer approves or cancels it", async () => {
    const { child } = await childForWatcher();
    for (let round = 1; round <= 2; round += 1) {
      expect((await handOn(child)).status).toBe(200);
      expect((await move(child.id, { stageKey: "watched", note: `Round ${round}: cite the page.` }, await keyOn(analyst, child.id))).status).toBe(200);
    }
    expect((await handOn(child)).status).toBe(200);
    const res = await move(child.id, { stageKey: "watched", note: "Round 3: cite the page." }, await keyOn(analyst, child.id));
    expect(res.status).toBe(409);
    expect(await messageOf(res)).toBe("This is review round 3 of 3. Approve the task with update_task done and a resolution, or cancel it and file the work again with a new brief.");
  });

  it("refuses its owner's done while the reviewer holds it", async () => {
    const { child } = await childForWatcher();
    expect((await handOn(child)).status).toBe(200);
    const res = await patch(child.id, { status: "done", resolution: "Done." }, await keyOn(watcher, child.id));
    expect(res.status).toBe(403);
    expect(await messageOf(res)).toBe("This task is in Review with Analyst. Analyst approves it or sends it back.");
  });

  it("closes with its result and no review when it is a check", async () => {
    const { card, child } = await childForWatcher();
    const res = await patch(child.id, { status: "done", resolution: "The runtime page did not change." }, await keyOn(watcher, child.id));
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await wakesFor(ctx, companyId, writer.id)).filter((w) => w.taskId === card.id && w.reason === "children_completed")).toHaveLength(1);
  });
});

/** Run seven, fault N2: `in_review` set by hand woke nobody. An agent asks for review by a move or by request_review. */
describe("in_review set by hand", () => {
  it("is refused for an agent, with the sentence that names the right way", async () => {
    const task = (await createTask(ctx, companyId, { title: "Check the pages", businessFunctionId: functionId, assignee: { kind: "agent", id: watcher.id } })) as Task;
    const key = boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, task.id)).id);
    const res = await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { status: "in_review" }, key);
    expect(res.status).toBe(409);
    expect(await messageOf(res)).toBe("Setting in_review by hand wakes no reviewer. To ask an agent to review this task, move it to Review with move_task. To ask the person, use request_review.");
  });

  it("names no stage for a task outside a function with a review stage", async () => {
    const task = (await createTask(ctx, companyId, { title: "Loose work", assignee: { kind: "agent", id: watcher.id } })) as Task;
    const key = boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, task.id)).id);
    const res = await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { status: "in_review" }, key);
    expect(res.status).toBe(409);
    expect(await messageOf(res)).toBe("Setting in_review by hand wakes no reviewer. To ask the person to review this task, use request_review.");
  });
});

/**
 * Run seven, fault N4: the person's comment opened the done Letta card again. It stayed in Published while four
 * children did the work, and the Analyst never read the refreshed card. A deliverable that went out and opens again
 * now goes back to its drafting stage, and through review before it goes out again.
 */
describe("a deliverable that went out and opens again", () => {
  async function cardSentOut(): Promise<Task> {
    await ctx.db.update(pipelineStages).set({ ownerAgentId: writer.id }).where(eq(pipelineStages.id, stage("published").id));
    const card = (await createTask(ctx, companyId, { title: "Battlecard: Letta", deliverableTypeId: cardTypeId, fields: { competitor: "Letta" } })) as Task;
    for (const key of ["drafted", "review", "published"]) expect((await move(card.id, { stageKey: key, note: "On." })).status).toBe(200);
    expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" })).status).toBe(200);
    return card;
  }

  it("goes back to the drafting stage and its owner when a person's comment opens it", async () => {
    const card = await cardSentOut();
    expect((await ctx.request("POST", `${base()}/tasks/${card.id}/comments`, { body: "Refresh the Letta card." })).status).toBe(201);
    const after = await taskOf(card.id);
    expect(after.status).toBe("todo");
    expect(after.stageId).toBe(stage("drafted").id);
    expect(after.assignee).toEqual({ kind: "agent", id: writer.id });
    expect((await wakesFor(ctx, companyId, writer.id)).filter((w) => w.taskId === card.id && w.reason === "reopened")).toHaveLength(1);
    const early = await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id));
    expect(early.status).toBe(409);
    expect(await messageOf(early)).toBe("This task is in Drafted. It goes out from Published only. Move it on through the stages first.");
  });

  it("goes back to the drafting stage when a person opens it again by its status", async () => {
    const card = await cardSentOut();
    expect((await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "todo" })).status).toBe(200);
    expect((await taskOf(card.id)).stageId).toBe(stage("drafted").id);
  });

  it("opens again in the drafting stage when an agent files a refresh under it, and the drafting owner wakes when the child closes", async () => {
    const card = await cardSentOut();
    const routine = (await createTask(ctx, companyId, { title: "Watch the competitors", businessFunctionId: functionId, assignee: { kind: "agent", id: watcher.id } })) as Task;
    const key = boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, routine.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Letta changed its schedules page", parentTaskId: card.id, forStage: "Drafted" }, key);
    expect(res.status, await res.clone().text()).toBe(201);
    const child = (await res.json()) as Task;
    const reopened = await taskOf(card.id);
    expect(reopened.status).toBe("todo");
    expect(reopened.stageId).toBe(stage("drafted").id);
    const done = await ctx.request("PATCH", `${base()}/tasks/${child.id}`, { status: "done", resolution: "Read the change." }, boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, child.id)).id));
    expect(done.status, await done.clone().text()).toBe(200);
    expect((await wakesFor(ctx, companyId, writer.id)).filter((w) => w.taskId === card.id && w.reason === "children_completed")).toHaveLength(1);
  });
});

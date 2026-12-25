import { and, asc, eq } from "drizzle-orm";
import { agents, businessFunctions, deliverableTypes, newId, pipelineStages, rules, skills, tasks, workProducts } from "@hindsightai/db";
import { TaskCreate } from "@hindsightai/shared";
import { deliverableBase, aWorkProduct, aWrittenTask, boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { pilotApproved } from "../support/open-the-plan";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { deliverableTypesOfTeam, functionOfTask, scopeOfCall, skillOfTask, workProductOfTask } from "../../src/repos/function-of-task";
import { listActiveRules } from "../../src/repos/rules";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  // Its own database: a pick holds the company row lock across one long transaction.
  // Legacy fixture for channel metrics, roles and scheduled tasks from the original package.
  ctx = await createLegacyWorkflowContext({}, { databaseSuffix: "function_of_task" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const pick = () => ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: {} }, { kind: "user", id: ctx.operator.id });

describe("the function a task works for", () => {
  /** Part 3, Task 3.5: a task's function is its own `businessFunctionId`. */
  it("finds it on the task itself, for a setup task", async () => {
    const made = await pick();
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId)).orderBy(tasks.createdAt);
    expect(task!.businessFunctionId).toBe(made.businessFunctionId);
    const found = await functionOfTask(ctx.db, companyId, task!.id);
    expect(found).toMatchObject({ functionId: made.businessFunctionId, pipelineId: made.pipelineId });
    // Task 3.9: the function names no case.
    expect(found).not.toHaveProperty("caseIdentifier");
    // Only the type the entry sends out. A type the function only tracks is never a deliverable.
    expect(found?.deliverables.map((d) => d.label)).toEqual(["Video"]);
  });

  it("finds it on a task a routine made, which carries the routine's function", async () => {
    const made = await pick();
    await ctx.db.update(businessFunctions).set({ status: "running", planAcceptedAt: new Date() }).where(eq(businessFunctions.id, made.businessFunctionId));
    await pilotApproved(ctx, companyId, made.businessFunctionId);
    const run = await ctx.services.routines.runNow(companyId, made.routineIds[0]!, { kind: "user", id: ctx.operator.id });
    const [row] = await ctx.db.select().from(tasks).where(eq(tasks.id, run.taskId!));
    expect(row!.businessFunctionId).toBe(made.businessFunctionId);
    const found = await functionOfTask(ctx.db, companyId, run.taskId!);
    expect(found).toMatchObject({ functionId: made.businessFunctionId });
  });

  it("finds it through the routine when the task names no function", async () => {
    const made = await pick();
    await ctx.db.update(businessFunctions).set({ status: "running", planAcceptedAt: new Date() }).where(eq(businessFunctions.id, made.businessFunctionId));
    await pilotApproved(ctx, companyId, made.businessFunctionId);
    const run = await ctx.services.routines.runNow(companyId, made.routineIds[0]!, { kind: "user", id: ctx.operator.id });
    await ctx.db.update(tasks).set({ businessFunctionId: null }).where(eq(tasks.id, run.taskId!));
    expect(await functionOfTask(ctx.db, companyId, run.taskId!)).toMatchObject({ functionId: made.businessFunctionId });
  });

  it("finds it on a task filed with a function, and on a child that names none", async () => {
    const made = await pick();
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const parent = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Plan the week", businessFunctionId: made.businessFunctionId }), operator);
    const child = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Draft Monday", parentTaskId: parent.id }), operator);
    expect(child.businessFunctionId).toBe(made.businessFunctionId);
    expect(await functionOfTask(ctx.db, companyId, parent.id)).toMatchObject({ functionId: made.businessFunctionId });
    expect(await functionOfTask(ctx.db, companyId, child.id)).toMatchObject({ functionId: made.businessFunctionId });
  });

  /** A task filed by hand for a team agent carries the team's documents, because the agent's team owns one function. */
  it("finds it through the assignee's team when the task has no work item and no routine", async () => {
    const made = await pick();
    const [writer] = await ctx.db.select().from(agents).where(eq(agents.teamId, made.teamId)).limit(1);
    const task = await ctx.services.tasks.create(
      companyId,
      { title: "Write the first cards", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: writer!.id }, parentTaskId: null, dueDate: null },
      { kind: "user", id: ctx.operator.id },
    );
    expect(await functionOfTask(ctx.db, companyId, task.id)).toMatchObject({ functionId: made.businessFunctionId, pipelineId: made.pipelineId });
  });

  it("answers null for a task under no function", async () => {
    const task = await ctx.services.tasks.create(companyId, { title: "Loose", description: "", status: "todo", priority: 0, assignee: null, parentTaskId: null, dueDate: null }, { kind: "user", id: ctx.operator.id });
    expect(await functionOfTask(ctx.db, companyId, task.id)).toBeNull();
  });

  /**
   * Task 6.6, B14: the function's counts, as the server takes them.
   *
   * Three battlecards went out. The setup tasks of the install are not battlecards, so the count is three.
   */
  it("excludes unverified handoffs from the function’s publication count", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch competitors", variables: {} }, operator);
    const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    const found = await functionOfTask(ctx.db, companyId, (await firstTaskOf(made.businessFunctionId))!);
    const battlecard = found!.deliverables[0]!.id;
    // The send-out is written on the row. The moves that send a card out are tested in `work-products.test.ts`.
    for (const title of ["Initech", "Letta", "Zep"]) {
      const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: fn!.id, typeId: battlecard, title, fields: { competitor: title, "what-changed": "Pricing" } });
      await ctx.db.update(workProducts).set({ sentOutAt: new Date() }).where(eq(workProducts.id, workProduct.id));
    }
    const again = await functionOfTask(ctx.db, companyId, (await firstTaskOf(made.businessFunctionId))!);
    // The entry reports one number.
    expect(again?.counts).toEqual([{ name: "Battlecards published", value: 0, unit: "count" }]);
  });

  it("carries each measure that an agent reads, with its key and its page, and no measure that the server counts", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const channel = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "The channel", variables: {} }, operator);
    const read = await functionOfTask(ctx.db, companyId, (await firstTaskOf(channel.businessFunctionId))!);
    expect(read?.measures).toEqual([
      { key: "average-percentage-viewed", name: "Average percentage viewed", origin: "https://studio.youtube.com" },
      { key: "channel-daily-views", name: "Channel daily views", origin: "https://studio.youtube.com" },
      { key: "video-comments", name: "Video comments", origin: "https://studio.youtube.com" },
      { key: "video-likes", name: "Video likes", origin: "https://studio.youtube.com" },
      { key: "video-views", name: "Video views", origin: "https://studio.youtube.com" },
    ]);
    const cards = await ctx.services.solutions.instantiate((await createCompany(ctx, { name: "Northwind", slug: "northwind" })).id, "watch-competitors", { name: "Watch competitors", variables: {} }, operator);
    const [task] = await ctx.db.select({ id: tasks.id, companyId: tasks.companyId }).from(tasks).where(eq(tasks.businessFunctionId, cards.businessFunctionId)).limit(1);
    expect((await functionOfTask(ctx.db, task!.companyId, task!.id))?.measures).toEqual([]);
  });

  it("answers the identity field of a type, and null for a type with no such field", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch competitors", variables: {} }, operator);
    const taskId = (await firstTaskOf(made.businessFunctionId))!;
    const battlecard = (await functionOfTask(ctx.db, companyId, taskId))!.deliverables[0]!;
    expect(battlecard.identityField).toBe("competitor");
    const stored = (await ctx.db.select({ fields: deliverableTypes.fields }).from(deliverableTypes).where(eq(deliverableTypes.id, battlecard.id)))[0]!.fields;
    await ctx.db.update(deliverableTypes).set({ key: "a-type-of-no-entry", fields: stored.map((field) => ({ ...field, identity: false })) }).where(eq(deliverableTypes.id, battlecard.id));
    expect((await functionOfTask(ctx.db, companyId, taskId))!.deliverables.find((type) => type.id === battlecard.id)!.identityField).toBeNull();
  });
});

/** Task 3.9 and spec 2026-11-03: the prompt names the work product of the task, its stage and what done does. */
describe("the work product a task is a step of", () => {
  it("answers the work product's type, fields, stages and stage, what done does, and null for a plain task", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch competitors", variables: {} }, operator);
    const found = await functionOfTask(ctx.db, companyId, (await firstTaskOf(made.businessFunctionId))!);
    const battlecard = found!.deliverables[0]!;
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: made.businessFunctionId, typeId: battlecard.id, title: "Mem0", fields: { competitor: "Mem0", "what-changed": "Pricing" } });
    const card = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Check the Mem0 pricing", workProductId: workProduct.id }), operator);
    const [stage] = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.id, workProduct.stageId!));
    const found2 = await workProductOfTask(ctx.db, companyId, card.id);
    expect(found2).toMatchObject({ id: workProduct.id, title: "Mem0", typeId: battlecard.id, label: battlecard.label, sendsOut: true, fields: { competitor: "Mem0", "what-changed": "Pricing" }, stage: stage!.name, taskStage: { key: stage!.key, name: stage!.name, description: stage!.description, skill: null }, resolution: null });
    expect(found2!.stages.map((entry) => entry.name)).toEqual(["Watched", "Drafted", "Review", "Published"]);
    // The stage of the task carries what a person or the lead wrote on it: its description and its skill.
    const skillId = newId();
    await ctx.db.insert(skills).values({ id: skillId, companyId, teamId: made.teamId, slug: "watching-a-source", name: "Watching a source", description: "Open this when you watch a source." });
    await ctx.db.update(pipelineStages).set({ description: "Each change is noted with its source.", skillId }).where(eq(pipelineStages.id, stage!.id));
    expect((await workProductOfTask(ctx.db, companyId, card.id))!.taskStage).toMatchObject({ key: stage!.key, description: "Each change is noted with its source.", skill: "watching-a-source" });
    // The first stage has no hired owner, so it opened no task. This task is the only open one, and done moves it on.
    expect(found2!.done).toMatchObject({ kind: "moves", to: "Drafted" });

    // Part E: a task written for the next stage waits for that stage. Done does not wait for it. Any other open task holds the done.
    const written = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Draft the Mem0 card", status: "backlog", workProductId: workProduct.id }), operator);
    await ctx.db.update(tasks).set({ waitsForStage: true }).where(eq(tasks.id, written.id));
    expect((await workProductOfTask(ctx.db, companyId, card.id))!.done).toMatchObject({ kind: "moves", to: "Drafted" });
    await ctx.db.update(tasks).set({ waitsForStage: false }).where(eq(tasks.id, written.id));
    expect((await workProductOfTask(ctx.db, companyId, card.id))!.done).toEqual({ kind: "waits", open: 1 });

    const plain = await ctx.services.tasks.create(companyId, { title: "Loose", description: "", status: "todo", priority: 0, assignee: null, parentTaskId: null, dueDate: null }, operator);
    expect(await workProductOfTask(ctx.db, companyId, plain.id)).toBeNull();
  });

  it("answers the writer and the day of the version, the version that the person approved, and each move with a note", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    type Hired = { id: string; apiKey: { token: string } };
    const writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })) as Hired;
    const reviewer = (await hireAgent(ctx, companyId, { name: "Reviewer", title: "R", harness: { kind: "fake", config: {} } })) as Hired;
    const teamId = (await createTeam(ctx, companyId, { name: "Pages", slug: "pages-team", agentIds: [writer.id, reviewer.id] })).id;
    const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Pages", slug: "pages", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] });
    const typeId = made.deliverableTypes[0]!.id;
    await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "review", name: "Review", ownerAgentId: reviewer.id }, { key: "published", name: "Published" }]);
    const { workProduct, task: draft } = await aWorkProduct(ctx, companyId, { functionId: made.id, typeId, title: "Vector database pricing" });
    const today = new Date().toISOString().slice(0, 10);
    expect(await workProductOfTask(ctx.db, companyId, draft!.id)).toMatchObject({ deliverable: null, approved: null, moves: [] });

    const doneBy = async (agent: Hired, taskId: string, before: (key: Record<string, string>) => Promise<void> = async () => {}) => {
      const key = boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, taskId)).id);
      await before(key);
      return ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${taskId}`, { status: "done", resolution: "Done." }, key);
    };
    await aWrittenTask(ctx, companyId, workProduct.id, "review");
    const first = await doneBy(writer, draft!.id, async (key) => {
      expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { ...await deliverableBase(ctx, key), body: "The page.", note: "First draft" }, key)).status).toBe(200);
    });
    expect(first.status, await first.clone().text()).toBe(200);
    // The done of the Writer moved the work with no note. The prompt gives only a move with a note.
    const back = await ctx.services.workProducts.move(companyId, workProduct.id, { stageKey: "draft", note: "The prices\nare wrong." }, operator);
    const change = back.tasks.items.find((item) => item.title === "Change: Vector database pricing")!;
    await aWrittenTask(ctx, companyId, workProduct.id, "review");
    expect((await doneBy(writer, change.id)).status).toBe(200);
    const [review] = await ctx.db.select().from(tasks).where(and(eq(tasks.workProductId, workProduct.id), eq(tasks.status, "todo"), eq(tasks.assigneeId, reviewer.id)));
    await ctx.services.rules.create(companyId, { businessFunctionId: made.id, text: "Hold every page for my approval before it goes out.", act: "send_out_deliverable", setting: null }, operator);
    const held = await doneBy(reviewer, review!.id);
    expect(held.status, await held.clone().text()).toBe(409);
    const found = await workProductOfTask(ctx.db, companyId, review!.id);
    expect(found!.deliverable).toEqual({ version: 1, note: "First draft", writer: "Writer", writtenOn: today });
    expect(found!.approved).toBeNull();
    expect(found!.moves).toEqual([{ kind: "sent_back", on: today, by: ctx.operator.displayName, from: "Review", to: "Draft", note: "The prices\nare wrong." }]);

    const requestId = String((await held.json()).error.details.requestId);
    const detail = await ctx.request("GET", `/api/v1/companies/${companyId}/work-products/${workProduct.id}`);
    const shownRevision = (await detail.json()).deliverable.revisions[0].id;
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${requestId}/accept`, { shownRevision })).status).toBe(200);
    expect((await workProductOfTask(ctx.db, companyId, review!.id))!.approved).toEqual({ version: 1, on: today });
  });

  it("the skill of a task is the skill of its stage now, else the skill in the task's own row", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch competitors", variables: {} }, operator);
    const found = await functionOfTask(ctx.db, companyId, (await firstTaskOf(made.businessFunctionId))!);
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: made.businessFunctionId, typeId: found!.deliverables[0]!.id, title: "Mem0", fields: { competitor: "Mem0", "what-changed": "Pricing" } });
    const aSkill = async (slug: string) => {
      const id = newId();
      await ctx.db.insert(skills).values({ id, companyId, teamId: made.teamId, slug, name: slug, description: "Open this for the test." });
      return id;
    };
    const [first, second, own] = [await aSkill("skill-one"), await aSkill("skill-two"), await aSkill("skill-three")];
    const stageSkill = (skillId: string | null) => ctx.db.update(pipelineStages).set({ skillId }).where(eq(pipelineStages.id, workProduct.stageId!));
    await stageSkill(null);
    const onStage = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Check the Mem0 pricing", workProductId: workProduct.id }), operator);
    expect(await skillOfTask(ctx.db, companyId, onStage.id)).toBeNull();
    await stageSkill(first);
    expect(await skillOfTask(ctx.db, companyId, onStage.id)).toEqual({ id: first, ofStage: true });
    await stageSkill(second);
    expect(await skillOfTask(ctx.db, companyId, onStage.id)).toEqual({ id: second, ofStage: true });
    // The skill of the stage comes before a skill in the row of the task.
    await ctx.db.update(tasks).set({ skillId: own }).where(eq(tasks.id, onStage.id));
    expect(await skillOfTask(ctx.db, companyId, onStage.id)).toEqual({ id: second, ofStage: true });
    await stageSkill(null);
    expect(await skillOfTask(ctx.db, companyId, onStage.id)).toEqual({ id: own, ofStage: false });

    const plain = await ctx.services.tasks.create(companyId, { title: "Loose", description: "", status: "todo", priority: 0, assignee: null, parentTaskId: null, dueDate: null }, operator);
    expect(await skillOfTask(ctx.db, companyId, plain.id)).toBeNull();
    await ctx.db.update(tasks).set({ skillId: own }).where(eq(tasks.id, plain.id));
    expect(await skillOfTask(ctx.db, companyId, plain.id)).toEqual({ id: own, ofStage: false });
  });

  /** Part E: the prompt asks for the next stage's task only when the server accepts it. The move says what the server reads. */
  it("gives the next stage's key, owner and server flag, the count of next stages, and the task written for it", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch competitors", variables: {} }, operator);
    const battlecard = (await functionOfTask(ctx.db, companyId, (await firstTaskOf(made.businessFunctionId))!))!.deliverables[0]!;
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: made.businessFunctionId, typeId: battlecard.id, title: "Mem0", fields: { competitor: "Mem0", "what-changed": "Pricing" } });
    const card = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Check the Mem0 pricing", workProductId: workProduct.id }), operator);
    const [first] = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.id, workProduct.stageId!));
    const [drafted] = await ctx.db.select().from(pipelineStages).where(and(eq(pipelineStages.pipelineId, first!.pipelineId), eq(pipelineStages.name, "Drafted")));
    const [owner] = drafted!.ownerAgentId ? await ctx.db.select().from(agents).where(eq(agents.id, drafted!.ownerAgentId)) : [];
    expect((await workProductOfTask(ctx.db, companyId, card.id))!.done).toMatchObject({ kind: "moves", to: "Drafted", toKey: drafted!.key, owner: owner?.name ?? null, nextStages: 1, written: null });

    // A marked open task of that stage is the written task. A cancelled one is not.
    const written = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Draft the Mem0 card", status: "backlog", workProductId: workProduct.id }), operator);
    await ctx.db.update(tasks).set({ waitsForStage: true, workProductStageId: drafted!.id }).where(eq(tasks.id, written.id));
    expect((await workProductOfTask(ctx.db, companyId, card.id))!.done).toMatchObject({ kind: "moves", written: written.identifier });
    await ctx.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, written.id));
    expect((await workProductOfTask(ctx.db, companyId, card.id))!.done).toMatchObject({ kind: "moves", written: null });
  });

  /** The agent that ends a stage writes the task of the next stage. Only that stage is in full. */
  it("gives the next stage in full while its task is not written, and no stage in full after that", async () => {
    type Hired = { id: string };
    const writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })) as Hired;
    const reviewer = (await hireAgent(ctx, companyId, { name: "Reviewer", title: "R", harness: { kind: "fake", config: {} } })) as Hired;
    const teamId = (await createTeam(ctx, companyId, { name: "Pages", slug: "pages-team", agentIds: [writer.id, reviewer.id] })).id;
    const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Pages", slug: "pages", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] });
    const typeId = made.deliverableTypes[0]!.id;
    const stageIds = await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id, description: "The page is written." }, { key: "review", name: "Review", ownerAgentId: reviewer.id, description: "Each number has a source." }, { key: "published", name: "Published" }]);
    const skillMd = "---\nname: checking-a-page\ndescription: Open this when you check a page.\n---\n\n# Checking a page\n\nCheck each number.\n";
    const skillId = (await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: skillMd }] }, { kind: "user", id: ctx.operator.id }, { teamId })).id;
    await ctx.db.update(pipelineStages).set({ skillId }).where(eq(pipelineStages.id, stageIds.get("review")!));
    const rule = { id: newId(), companyId, businessFunctionId: made.id, effect: "hold", source: "person", status: "active", createdByKind: "user", createdById: ctx.operator.id } as const;
    await ctx.db.insert(rules).values([{ ...rule, text: "Each page has 1 table.", stageKey: "review", checkQuestion: "Does the page have 1 table?" }, { ...rule, id: newId(), text: "Write in plain words." }]);
    const { workProduct, task: draft } = await aWorkProduct(ctx, companyId, { functionId: made.id, typeId, title: "Prices" });

    const review = { key: "review", name: "Review", owner: { id: reviewer.id, name: "Reviewer" }, description: "Each number has a source.", skill: { slug: "checking-a-page", description: "Open this when you check a page.", version: 1 }, rules: [{ text: "Each page has 1 table.", roleKey: null, checkQuestion: "Does the page have 1 table?" }] };
    expect((await workProductOfTask(ctx.db, companyId, draft!.id))!.done).toMatchObject({ kind: "moves", toKey: "review", written: null, stage: review });

    // The task of the next stage is written, so the prompt does not need that stage.
    await aWrittenTask(ctx, companyId, workProduct.id, "review");
    expect((await workProductOfTask(ctx.db, companyId, draft!.id))!.done).toMatchObject({ kind: "moves", toKey: "review", stage: null });

    // An earlier stage is never in full. Its rule and the description of its skill are in no part of the answer.
    await ctx.db.insert(rules).values({ ...rule, id: newId(), text: "Each draft has 1 title.", stageKey: "draft" });
    await ctx.db.update(pipelineStages).set({ skillId }).where(eq(pipelineStages.id, stageIds.get("draft")!));
    await ctx.db.update(workProducts).set({ stageId: stageIds.get("review")! }).where(eq(workProducts.id, workProduct.id));
    const inReview = (await workProductOfTask(ctx.db, companyId, draft!.id))!;
    expect(inReview.done).toEqual({ kind: "sends_out" });
    expect(JSON.stringify(inReview)).not.toMatch(/Each draft has 1 title|Open this when you check a page/);
  });

  /** A last stage with an owner is work: the server moves the work product into it and opens a task for its owner. */
  it("says done moves the work product into a last stage with an owner, and sends it out when the last stage has none", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch competitors", variables: {} }, operator);
    const battlecard = (await functionOfTask(ctx.db, companyId, (await firstTaskOf(made.businessFunctionId))!))!.deliverables[0]!;
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: made.businessFunctionId, typeId: battlecard.id, title: "Mem0", fields: { competitor: "Mem0", "what-changed": "Pricing" } });
    const [first] = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.id, workProduct.stageId!));
    const stageOf = async (name: string) => (await ctx.db.select().from(pipelineStages).where(and(eq(pipelineStages.pipelineId, first!.pipelineId), eq(pipelineStages.name, name))))[0]!;
    await ctx.db.update(workProducts).set({ stageId: (await stageOf("Review")).id }).where(eq(workProducts.id, workProduct.id));
    await ctx.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.workProductId, workProduct.id));
    const card = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Review the Mem0 card", workProductId: workProduct.id }), operator);
    expect((await workProductOfTask(ctx.db, companyId, card.id))!.done).toEqual({ kind: "sends_out" });
    const [anyAgent] = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId)).limit(1);
    await ctx.db.update(pipelineStages).set({ ownerAgentId: anyAgent!.id }).where(eq(pipelineStages.id, (await stageOf("Published")).id));
    expect((await workProductOfTask(ctx.db, companyId, card.id))!.done).toMatchObject({ kind: "moves", to: "Published", owner: anyAgent!.name });
    const last = (await stageOf("Published")).id;
    await ctx.db.update(workProducts).set({ stageId: last }).where(eq(workProducts.id, workProduct.id));
    await ctx.db.update(tasks).set({ workProductStageId: last }).where(eq(tasks.id, card.id));
    expect((await workProductOfTask(ctx.db, companyId, card.id))!.done).toEqual({ kind: "sends_out" });
  });
});

/**
 * Functional teams, Task 11: a run with no task reads the agent's own function.
 *
 * "automate-seo-strategy" and "publish-long-form-content" land in one Marketing team. Both have a writer.
 */
describe("a team with two functions, for a run with no task", () => {
  const install = (key: string) => ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {}, harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
  const leadOf = async (businessFunctionId: string) => (await ctx.db.select({ leadAgentId: businessFunctions.leadAgentId }).from(businessFunctions).where(eq(businessFunctions.id, businessFunctionId)))[0]!.leadAgentId!;

  /** A writer on the team. With a function, it works for that function. With none, it works for the whole team. */
  async function aWriter(teamId: string, businessFunctionId: string | null, name: string) {
    const hired = (await hireAgent(ctx, companyId, { name, title: "Writer" })) as { id: string };
    await ctx.db.update(agents).set({ teamId, businessFunctionId, solutionRoleKey: "writer" }).where(eq(agents.id, hired.id));
    return hired.id;
  }

  async function twoFunctions() {
    const first = await install("automate-seo-strategy");
    const second = await install("publish-long-form-content");
    expect(second.teamId).toBe(first.teamId);
    const leadTwo = await leadOf(second.businessFunctionId);
    const writerOne = await aWriter(first.teamId, first.businessFunctionId, "Writer one");
    const writerTwo = await aWriter(first.teamId, second.businessFunctionId, "Writer two");
    return { first, second, leadTwo, writerOne, writerTwo };
  }

  it("gives the second lead the second function", async () => {
    const { second, leadTwo } = await twoFunctions();
    expect(await scopeOfCall(ctx.db, companyId, { agentId: leadTwo, taskId: null })).toEqual({ functionIds: [second.businessFunctionId], key: `function:${second.businessFunctionId}`, businessFunctionId: second.businessFunctionId });
  });

  it("gives a writer with no function every function of its team", async () => {
    const { first, second } = await twoFunctions();
    const loose = await aWriter(first.teamId, null, "Loose writer");
    const scope = await scopeOfCall(ctx.db, companyId, { agentId: loose, taskId: null });
    expect(scope.businessFunctionId).toBeNull();
    expect([...scope.functionIds].sort()).toEqual([first.businessFunctionId, second.businessFunctionId].sort());
  });

  it("lists for a writer only the types of its own function", async () => {
    const { first, second, writerTwo } = await twoFunctions();
    const listed = await deliverableTypesOfTeam(ctx.db, companyId, writerTwo);
    expect(listed.length).toBeGreaterThan(0);
    expect(new Set(listed.map((type) => type.businessFunctionId))).toEqual(new Set([second.businessFunctionId]));
    const loose = await aWriter(first.teamId, null, "Loose writer");
    expect(new Set((await deliverableTypesOfTeam(ctx.db, companyId, loose)).map((type) => type.businessFunctionId))).toEqual(new Set([first.businessFunctionId, second.businessFunctionId]));
  });

  it("gives the second lead only the second function's rules and the organization's rules", async () => {
    const { first, second, leadTwo } = await twoFunctions();
    const rule = (businessFunctionId: string | null, text: string) => ({ id: newId(), companyId, businessFunctionId, text, source: "person" as const, status: "active" as const, createdByKind: "user" as const, createdById: ctx.operator.id });
    await ctx.db.insert(rules).values([rule(first.businessFunctionId, "Rule of the first function."), rule(second.businessFunctionId, "Rule of the second function."), rule(null, "Rule of the organization.")]);
    const scope = await scopeOfCall(ctx.db, companyId, { agentId: leadTwo, taskId: null });
    const texts = (await listActiveRules(ctx.db, companyId, scope.functionIds)).map((row) => row.text);
    expect(texts).toContain("Rule of the second function.");
    expect(texts).toContain("Rule of the organization.");
    expect(texts).not.toContain("Rule of the first function.");
  });
});

/** The first task that names the function: the first path `functionOfTask` takes. */
async function firstTaskOf(functionId: string): Promise<string | undefined> {
  const [row] = await ctx.db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, functionId))).orderBy(asc(tasks.createdAt)).limit(1);
  return row?.id;
}

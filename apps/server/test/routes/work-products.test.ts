import { eq, sql } from "drizzle-orm";
import { artifacts, deliverableTypes, facts, measures, newId, taskInteractions, tasks as tasksTable, workProductActivity, workProducts } from "@hindsight-os/db";
import type { TaskDetail, TaskList, WorkProductDetail, WorkProductHistoryPage, WorkProductList } from "@hindsight-os/shared";
import { FIRST_TASK, aWorkProduct, aWrittenTask, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Spec 2026-11-03, section 4: the reads the Work page, the work product page and the Task Board draw from, and the
 * writes a person makes on a work product.
 */
let ctx: TestContext;
let companyId: string;
let writer: { id: string; name: string };
let editor: { id: string; name: string };
let teamId: string;
let functionId: string;
let articleTypeId: string;
let ticketTypeId: string;
let stages: Map<string, string>;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })) as typeof writer;
  editor = (await hireAgent(ctx, companyId, { name: "Editor", title: "E", harness: { kind: "fake", config: {} } })) as typeof editor;
  teamId = (await createTeam(ctx, companyId, { name: "Articles", slug: "articles-team", agentIds: [writer.id, editor.id] })).id;
  const made = await createBusinessFunction(ctx, companyId, {
    teamId,
    name: "Articles",
    slug: "articles",
    deliverableTypes: [
      { key: "article", label: "Article", isDeliverable: true, fields: [{ name: "term", kind: "text", required: true }] },
      { key: "ticket", label: "Ticket", isDeliverable: false, fields: [] },
    ],
  });
  functionId = made.id;
  articleTypeId = made.deliverableTypes.find((type) => type.key === "article")!.id;
  ticketTypeId = made.deliverableTypes.find((type) => type.key === "ticket")!.id;
  stages = await stagesForType(
    ctx,
    companyId,
    articleTypeId,
    [
      { key: "draft", name: "Draft", ownerAgentId: writer.id },
      { key: "review", name: "Review", ownerAgentId: editor.id },
      { key: "published", name: "Published" },
    ],
    [["review", "draft"]],
  );
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const read = async <T>(path: string) => {
  const res = await ctx.request("GET", `${base()}${path}`);
  expect(res.status).toBe(200);
  return (await res.json()) as T;
};

const anArticle = (title = "Agent memory") => aWorkProduct(ctx, companyId, { functionId, typeId: articleTypeId, title, fields: { term: "agent memory" } });

/** A measure of the function, and one reading of it. */
async function aReading(input: { workProductId?: string; taskId?: string; value: number; readAt: Date; key?: string }) {
  const key = input.key ?? "views";
  let [measure] = await ctx.db.select().from(measures).where(eq(measures.key, key));
  if (!measure) [measure] = await ctx.db.insert(measures).values({ id: newId(), companyId, businessFunctionId: functionId, key, name: key === "views" ? "Views" : key, source: "agent" }).returning();
  await ctx.db.insert(facts).values({ id: newId(), companyId, measureId: measure!.id, businessFunctionId: functionId, workProductId: input.workProductId ?? null, taskId: input.taskId ?? null, value: String(input.value), source: "agent", readAt: input.readAt });
}

/** A pending request on a task, as an agent's `request_approval` writes one. */
const aRequest = (taskId: string, payload: Record<string, unknown> = {}) =>
  ctx.db.insert(taskInteractions).values({ id: newId(), companyId, taskId, kind: "approve", title: "Approve the draft", payload, requestedByAgentId: editor.id });

describe("GET /work-products", () => {
  it("ranks the full card inventory before limiting it and excludes stopped work", async () => {
    const waiting = await anArticle("Needs approval");
    await anArticle("Newer article");
    const stopped = await anArticle("Stopped");
    await ctx.db.update(workProducts).set({stopReason:"Cancelled"}).where(eq(workProducts.id, stopped.workProduct.id));
    await ctx.db.update(tasksTable).set({status:"in_review"}).where(eq(tasksTable.id, waiting.task!.id));
    await aRequest(waiting.task!.id);
    const path = `/work-products?functionId=${functionId}&typeId=${articleTypeId}&order=dashboard`;
    expect((await read<WorkProductList>(path + "&limit=1")).items.map(row => row.title)).toEqual(["Needs approval"]);
    expect((await read<WorkProductList>(path)).items.map(row => row.title)).toEqual(["Needs approval", "Newer article"]);
  });

  it("pages a function inventory in deterministic order after filtering by type", async () => {
    const first = await anArticle("First article");
    const second = await anArticle("Second article");
    await aWorkProduct(ctx, companyId, { functionId, typeId: ticketTypeId, title: "Other type" });
    const path = `/work-products?functionId=${functionId}&typeId=${articleTypeId}&limit=1`;
    expect((await read<WorkProductList>(path)).items.map(item => item.id)).toEqual([second.workProduct.id]);
    expect((await read<WorkProductList>(path + "&offset=1")).items.map(item => item.id)).toEqual([first.workProduct.id]);
    expect((await read<WorkProductList>(path + "&offset=2")).items).toEqual([]);
  });

  it("lists each work product with its function, type, stage, task counts and flags", async () => {
    const { workProduct, task } = await anArticle();
    const { items } = await read<WorkProductList>("/work-products");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: workProduct.id,
      title: "Agent memory",
      fields: { term: "agent memory" },
      function: { id: functionId, name: "Articles", slug: "articles" },
      type: { id: articleTypeId, key: "article", label: "Article", isDeliverable: true },
      stage: { id: stages.get("draft"), key: "draft", name: "Draft", position: 0, isTerminal: false },
      sentOutAt: null,
      closedAt: null,
      source: "person",
      tasks: { done: 0, total: 1, open: 1 },
      workingNow: null,
      flags: { waitingOnYou: false, blocked: false, blockedReason: null },
      latestFacts: [],
    });
    expect(task).not.toBeNull();
  });

  it("names the agent working now: the open task with a running run", async () => {
    const { task } = await anArticle();
    const run = await startRun(ctx, companyId, writer.id, task!.id);
    const [item] = (await read<WorkProductList>("/work-products")).items;
    expect(item!.workingNow).toEqual({ agent: { id: writer.id, name: "Writer" }, task: { id: task!.id, identifier: task!.identifier, title: FIRST_TASK.title }, since: run.startedAt });
  });

  it("flags a work product whose open task waits on a person", async () => {
    const { task } = await anArticle();
    await ctx.db.update(tasksTable).set({ status: "in_review" }).where(eq(tasksTable.id, task!.id));
    expect((await read<WorkProductList>("/work-products")).items[0]!.flags.waitingOnYou).toBe(false);
    await aRequest(task!.id);
    expect((await read<WorkProductList>("/work-products")).items[0]!.flags).toEqual({ waitingOnYou: true, blocked: false, blockedReason: null });
  });

  it("does not flag an optional request", async () => {
    const { task } = await anArticle();
    await ctx.db.update(tasksTable).set({ status: "in_review" }).where(eq(tasksTable.id, task!.id));
    await aRequest(task!.id, { optional: true });
    expect((await read<WorkProductList>("/work-products")).items[0]!.flags.waitingOnYou).toBe(false);
  });

  it("flags a work product with a blocked open task", async () => {
    const { task } = await anArticle();
    await ctx.db.update(tasksTable).set({ status: "blocked" }).where(eq(tasksTable.id, task!.id));
    expect((await read<WorkProductList>("/work-products")).items[0]!.flags).toEqual({ waitingOnYou: false, blocked: true, blockedReason: null });
  });

  it("carries the three newest readings, by the work product or by one of its tasks", async () => {
    const { workProduct, task } = await anArticle();
    for (let day = 1; day <= 4; day += 1) await aReading({ workProductId: workProduct.id, value: day * 10, readAt: new Date(`2026-11-0${day}T08:00:00Z`) });
    await aReading({ taskId: task!.id, value: 99, readAt: new Date("2026-11-05T08:00:00Z") });
    const [item] = (await read<WorkProductList>("/work-products")).items;
    expect(item!.latestFacts.map((fact) => [fact.measureName, fact.value])).toEqual([
      ["Views", 99],
      ["Views", 40],
      ["Views", 30],
    ]);
    expect(item!.latestFacts[0]!.readAt).toBe("2026-11-05T08:00:00.000Z");
  });

  it("filters by function, type, team, open and sent out", async () => {
    const first = (await anArticle("First")).workProduct;
    const second = (await anArticle("Second")).workProduct;
    const ticket = (await aWorkProduct(ctx, companyId, { functionId, typeId: ticketTypeId, title: "A ticket" })).workProduct;
    await aWrittenTask(ctx, companyId, second.id, "review");
    const moved = await ctx.request("POST", `${base()}/work-products/${second.id}/move`, { stageKey: "review" });
    expect(moved.status).toBe(200);
    expect((await ctx.request("POST", `${base()}/work-products/${second.id}/move`, { stageKey: "published" })).status).toBe(200);
    const ids = async (query: string) => (await read<WorkProductList>(`/work-products${query}`)).items.map((item) => item.title).sort();

    expect(await ids("")).toEqual(["A ticket", "First", "Second"]);
    expect(await ids(`?typeId=${articleTypeId}`)).toEqual(["First", "Second"]);
    expect(await ids(`?functionId=${functionId}&typeId=${ticketTypeId}`)).toEqual(["A ticket"]);
    expect(await ids(`?teamId=${teamId}`)).toEqual(["A ticket", "First", "Second"]);
    expect(await ids(`?teamId=${UNKNOWN_ID}`)).toEqual([]);
    expect(await ids("?open=true")).toEqual(["A ticket", "First"]);
    expect(await ids("?open=false")).toEqual(["Second"]);
    expect(await ids("?sentOut=true")).toEqual(["Second"]);
    expect(await ids("?sentOut=false")).toEqual(["A ticket", "First"]);
    expect((await read<WorkProductList>("/work-products?limit=1")).items).toHaveLength(1);
    expect([first.id, ticket.id]).toHaveLength(2);
  });

  it("refuses a malformed flag", async () => {
    expect((await ctx.request("GET", `${base()}/work-products?open=yes`)).status).toBe(400);
  });
});

describe("GET /work-products/history", () => {
  const path = (query = "") => `/work-products/history?teamId=${teamId}&typeId=${ticketTypeId}${query}`;
  const history = (query = "") => read<WorkProductHistoryPage>(path(query));
  const row = (title: string, overrides: Partial<typeof workProducts.$inferInsert> = {}) => ({
    id: newId(), companyId, businessFunctionId: functionId, typeId: ticketTypeId, source: "person",
    title, closedAt: new Date("2026-10-02T00:00:00Z"), ...overrides,
  });

  it("classifies scoped terminal records from send-out, stop reason and closing activity", async () => {
    const last = (await stagesForType(ctx, companyId, ticketTypeId, [{ key: "resolved", name: "Resolved" }])).get("resolved")!;
    const sent = row("Sent", { sentOutAt: new Date("2026-10-03T00:00:00Z"), deliveryAuthorization: { kind: "policy", revisionId: null, ruleId: null, interactionId: null } });
    const closed = row("Resolved internally", { stageId: last });
    const stopped = row("Stopped", { stopReason: "Customer withdrew" });
    const legacy = row("Older closure");
    await ctx.db.insert(workProducts).values([sent, closed, stopped, legacy,
      row("Monitoring", { stageId: last, closedAt: null }), row("Other type", { typeId: articleTypeId })]);
    await ctx.db.insert(workProductActivity).values({ id: newId(), companyId, workProductId: closed.id, kind: "closed", toStageId: last });
    await ctx.db.insert(workProductActivity).values({ id: newId(), companyId, workProductId: sent.id, kind: "sent_out" });
    const page = await history();
    expect(page.nextCursor).toBeNull();
    expect(page.items.map(item => item.title)).toEqual(["Sent", "Older closure", "Stopped", "Resolved internally"]);
    expect(page.items[0]).toMatchObject({ outcome: "completed", finishedAt: expect.stringMatching(/^2026-10-03T/), stopReason: null });
    expect(page.items[1]).toMatchObject({ outcome: "closed", stageName: null });
    expect(page.items[3]).toMatchObject({ outcome: "completed", stageName: "Resolved" });
    expect((await history("&outcome=completed")).items.map(item => item.id)).toEqual([sent.id, closed.id]);
    expect((await history("&outcome=stopped")).items).toEqual([expect.objectContaining({ id: stopped.id, outcome: "stopped", stopReason: "Customer withdrew" })]);
    const otherTeam = await createTeam(ctx, companyId);
    expect((await read<WorkProductHistoryPage>(path().replace(teamId, otherTeam.id))).items).toEqual([]);
    const otherCompany = await createCompany(ctx, { name: "Elsewhere", slug: "elsewhere" });
    const foreign = await ctx.request("GET", `/api/v1/companies/${otherCompany.id}${path()}`);
    expect(foreign.status).toBe(200);
    expect(await foreign.json()).toEqual({ items: [], nextCursor: null });
  });

  it("uses the precise finish time and ID for stable pages as new completions arrive", async () => {
    const older = row("Created later, finished earlier", { createdAt: new Date("2026-09-01T00:00:00Z") });
    const tied = ["First tied", "Second tied"].map(title => row(title, { createdAt: new Date("2026-08-01T00:00:00Z") }));
    await ctx.db.insert(workProducts).values([older, ...tied]);
    await ctx.db.update(workProducts).set({ closedAt: sql`'2026-10-02T00:00:00.000701Z'::timestamptz` });
    await ctx.db.update(workProducts).set({ closedAt: sql`'2026-10-02T00:00:00.000100Z'::timestamptz` }).where(eq(workProducts.id, older.id));
    const first = await history("&limit=1");
    expect(first.items.map(item => item.title)).toEqual(["Second tied"]);
    expect(first.items[0]!.finishedAt).toBe("2026-10-02T00:00:00.000701Z");
    expect(first.nextCursor).toEqual(expect.any(String));
    await ctx.db.insert(workProducts).values(row("Just finished", { closedAt: new Date("2026-12-01T00:00:00Z") }));
    const after = `&cursor=${first.nextCursor}`;
    const second = await history(after);
    expect(second.items.map(item => item.title)).toEqual(["First tied", "Created later, finished earlier"]);
    expect(second.nextCursor).toBeNull();
    for (const invalid of [path(after + "&outcome=stopped"), path(after).replace(ticketTypeId, articleTypeId),
      path(after).replace(teamId, UNKNOWN_ID), path("&cursor=bad!"), path(after + "!")]) {
      expect((await ctx.request("GET", base() + invalid)).status).toBe(400);
    }
    const otherCompany = await createCompany(ctx, { name: "Elsewhere", slug: "elsewhere" });
    expect((await ctx.request("GET", `/api/v1/companies/${otherCompany.id}${path(after)}`)).status).toBe(400);
    await ctx.db.delete(workProducts).where(eq(workProducts.companyId, companyId));
    expect(await history(after)).toEqual({ items: [], nextCursor: null });
  });

  it("rejects valid base64url carrying invalid JSON or an invalid cursor tuple", async () => {
    const scope = { companyId, teamId, typeId: ticketTypeId, outcome: "all" };
    const finishedAt = "2026-10-02T00:00:00.000701Z";
    const payloads = [
      "{",
      JSON.stringify({ ...scope, finishedAt }),
      JSON.stringify({ ...scope, finishedAt, id: "invalid" }),
      JSON.stringify({ ...scope, finishedAt: "2026-02-30T00:00:00.000701Z", id: newId() }),
    ];
    for (const payload of payloads) {
      const cursor = Buffer.from(payload, "utf8").toString("base64url");
      const response = await ctx.request("GET", base() + path(`&cursor=${cursor}`));
      expect(response.status, payload).toBe(400);
    }
  });

  it("filters older matches before limiting, defaults to thirty and requires a bounded scope", async () => {
    const old = row("Stopped long ago", { closedAt: new Date("2026-01-01T00:00:00Z"), stopReason: "Withdrawn" });
    await ctx.db.insert(workProducts).values([old, ...Array.from({ length: 65 }, (_, i) => row(`Recent ${i}`))]);
    expect((await history()).items).toHaveLength(30);
    expect((await history("&limit=100")).items).toHaveLength(66);
    expect((await history("&outcome=stopped")).items.map(item => item.id)).toEqual([old.id]);
    for (const invalid of [path("&limit=101"), path("&outcome=closed"), "/work-products/history?teamId=" + teamId,
      "/work-products/history?typeId=" + ticketTypeId]) {
      expect((await ctx.request("GET", base() + invalid)).status).toBe(400);
    }
  });
});

describe("GET /work-products/{id}", () => {
  it.each(["repair", "replace"])("retains the chosen %s branch and a later return on a custom ticket", async branch => {
    await stagesForType(ctx, companyId, ticketTypeId, ["intake", "repair", "replace", "inspect", "archive"].map(key => ({ key })), [
      ["intake", "replace"], ["repair", "inspect"],
    ]);
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId, typeId: ticketTypeId, title: "Broken latch" });
    const path = `${base()}/work-products/${workProduct.id}/move`;
    for (const [stageKey, note] of [[branch], ["inspect"], [branch, "Latch still sticks"]]) {
      const response = await ctx.request("POST", path, { stageKey, note });
      expect(response.status, await response.clone().text()).toBe(200);
    }
    const detail = await read<WorkProductDetail>(`/work-products/${workProduct.id}`);
    expect(detail.stageVisits.map(visit => visit.stageName)).toEqual(["intake", branch, "inspect", branch]);
    expect(detail.stage?.key).toBe(branch);
  });

  it("answers the stages, the tasks with the stage each served, what happened, artifacts and facts", async () => {
    const { workProduct, task: draft } = await anArticle();
    await aWrittenTask(ctx, companyId, workProduct.id, "review", { title: "Review the draft of Agent memory", description: "Check each number." });
    await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { stageKey: "review" });
    await ctx.db.insert(artifacts).values({ id: newId(), companyId, kind: "text", title: "The draft", body: "Words", taskId: draft!.id });
    await aReading({ workProductId: workProduct.id, value: 7, readAt: new Date("2026-11-02T08:00:00Z") });

    const detail = await read<WorkProductDetail>(`/work-products/${workProduct.id}`);
    expect(detail.stages).toEqual([
      { id: stages.get("draft"), key: "draft", name: "Draft", description: "", skillSlug: null, position: 0, isTerminal: false, ownerAgentId: writer.id, ownerAgentName: "Writer" },
      { id: stages.get("review"), key: "review", name: "Review", description: "", skillSlug: null, position: 1, isTerminal: false, ownerAgentId: editor.id, ownerAgentName: "Editor" },
      { id: stages.get("published"), key: "published", name: "Published", description: "", skillSlug: null, position: 2, isTerminal: true, ownerAgentId: null, ownerAgentName: null },
    ]);
    // The edges let the page say what a done task does: one forward edge from each stage, and Review back to Draft.
    const edge = (from: string, to: string) => ({ fromStageId: stages.get(from), toStageId: stages.get(to) });
    expect(detail.transitions).toHaveLength(3);
    expect(detail.transitions).toEqual(expect.arrayContaining([edge("draft", "review"), edge("review", "published"), edge("review", "draft")]));
    expect(detail.stage?.key).toBe("review");
    expect(detail.stageVisits.map(visit => visit.stageName)).toEqual(["Draft", "Review"]);
    expect(detail.tasks).toMatchObject({ done: 0, total: 2, open: 2 });
    expect(detail.tasks.items.map((task) => [task.title, task.stageId, task.assignee])).toEqual([
      [FIRST_TASK.title, stages.get("draft"), { kind: "agent", id: writer.id, name: "Writer" }],
      ["Review the draft of Agent memory", stages.get("review"), { kind: "agent", id: editor.id, name: "Editor" }],
    ]);
    expect(detail.activity.map((entry) => [entry.kind, entry.fromStage?.name ?? null, entry.toStage?.name ?? null])).toEqual([
      ["moved", "Draft", "Review"],
      ["created", null, "Draft"],
    ]);
    expect(detail.activity[0]!.actor).toEqual({ kind: "user", id: ctx.operator.id, name: expect.any(String) });
    expect(detail.artifacts).toEqual([expect.objectContaining({ kind: "text", title: "The draft", taskId: draft!.id })]);
    expect(detail.facts).toEqual([expect.objectContaining({ measureName: "Views", value: 7, hoursAfterSentOut: null, early: false })]);
  });

  it("marks each reading with the hours after the work product went out, and the readings before the end of the result wait as early", async () => {
    const { workProduct } = await anArticle();
    const sentOutAt = new Date("2026-11-01T08:00:00Z");
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 168 }).where(eq(deliverableTypes.id, articleTypeId));
    await ctx.db.update(workProducts).set({ sentOutAt }).where(eq(workProducts.id, workProduct.id));
    for (const [hours, value] of [[24, 300], [72, 900], [168, 1500]] as const) await aReading({ workProductId: workProduct.id, value, readAt: new Date(sentOutAt.getTime() + hours * 3_600_000) });

    const detail = await read<WorkProductDetail>(`/work-products/${workProduct.id}`);
    expect(detail.facts.map((fact) => [fact.value, fact.hoursAfterSentOut, fact.early])).toEqual([[1500, 168, false], [900, 72, true], [300, 24, true]]);
    const [listed] = (await read<WorkProductList>(`/work-products?typeId=${articleTypeId}`)).items;
    expect(listed!.latestFacts.map((fact) => [fact.hoursAfterSentOut, fact.early])).toEqual([[168, false], [72, true], [24, true]]);
  });

  it("says why a blocked task waits, on the task and on the list item", async () => {
    const { workProduct, task } = await anArticle();
    const since = new Date("2026-11-02T08:00:00Z");
    await ctx.db.update(tasksTable).set({ status: "blocked", blockedReasonCode: "dependency", blockedReasonParams: { agent: "Writer", blocker: "WORKPR-9" }, blockedSince: since }).where(eq(tasksTable.id, task!.id));
    const reason = { code: "dependency", params: { agent: "Writer", blocker: "WORKPR-9" }, since: since.toISOString() };

    const detail = await read<WorkProductDetail>(`/work-products/${workProduct.id}`);
    expect(detail.tasks.items[0]!.blockedReason).toEqual(reason);
    expect(detail.flags).toEqual({ waitingOnYou: false, blocked: true, blockedReason: reason });
    const list = await read<WorkProductList>(`/work-products?teamId=${teamId}`);
    expect(list.items.find((item) => item.id === workProduct.id)!.flags.blockedReason).toEqual(reason);

    await ctx.db.update(tasksTable).set({ status: "todo", blockedReasonCode: null, blockedReasonParams: null, blockedSince: null }).where(eq(tasksTable.id, task!.id));
    const cleared = await read<WorkProductDetail>(`/work-products/${workProduct.id}`);
    expect(cleared.tasks.items[0]!.blockedReason).toBeNull();
    expect(cleared.flags.blockedReason).toBeNull();
  });

  it("answers 404 for a work product of no organization", async () => {
    expect((await ctx.request("GET", `${base()}/work-products/${UNKNOWN_ID}`)).status).toBe(404);
  });
});

describe("POST /work-products", () => {
  it("makes a work product in the first stage, and the stage owner gets the given task", async () => {
    const res = await ctx.request("POST", `${base()}/work-products`, { functionId, typeId: articleTypeId, title: "Memory for agents", fields: { term: "memory" }, task: FIRST_TASK });
    expect(res.status).toBe(201);
    const detail = (await res.json()) as WorkProductDetail;
    expect(detail).toMatchObject({ title: "Memory for agents", source: "person", stage: { key: "draft" }, tasks: { total: 1, open: 1 } });
    expect(detail.tasks.items[0]).toMatchObject({ title: FIRST_TASK.title, assignee: { kind: "agent", id: writer.id } });
  });

  it("refuses a work product with no task when the first stage has an owner", async () => {
    const res = await ctx.request("POST", `${base()}/work-products`, { functionId, typeId: articleTypeId, title: "Memory for agents", fields: { term: "memory" } });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("The server created no work product. The call gave no title and description of the task of Draft.");
  });

  it("refuses a field the type does not declare", async () => {
    const res = await ctx.request("POST", `${base()}/work-products`, { functionId, typeId: articleTypeId, title: "X", fields: { colour: "red" } });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("colour is not a field of this type");
  });

  it("refuses an unknown type", async () => {
    expect((await ctx.request("POST", `${base()}/work-products`, { functionId, typeId: UNKNOWN_ID, title: "X" })).status).toBe(404);
  });
});

describe("PATCH /work-products/{id}", () => {
  it("changes the title and the fields, and records fields_changed", async () => {
    const { workProduct } = await anArticle();
    const res = await ctx.request("PATCH", `${base()}/work-products/${workProduct.id}`, { title: "Agent memory, again", fields: { term: "recall" } });
    expect(res.status).toBe(200);
    const detail = (await res.json()) as WorkProductDetail;
    expect(detail).toMatchObject({ title: "Agent memory, again", fields: { term: "recall" } });
    expect(detail.activity[0]).toMatchObject({ kind: "fields_changed", note: "Changed title and fields" });
  });

  it("refuses a field the type does not declare", async () => {
    const { workProduct } = await anArticle();
    expect((await ctx.request("PATCH", `${base()}/work-products/${workProduct.id}`, { fields: { colour: "red" } })).status).toBe(400);
  });

  it("records nothing when nothing changed", async () => {
    const { workProduct } = await anArticle();
    const detail = (await (await ctx.request("PATCH", `${base()}/work-products/${workProduct.id}`, { title: "Agent memory" })).json()) as WorkProductDetail;
    expect(detail.activity.map((entry) => entry.kind)).toEqual(["created"]);
  });
});

describe("POST /work-products/{id}/move", () => {
  const message = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;

  it("moves along a transition, by key or by id, and sends back with a note", async () => {
    const { workProduct } = await anArticle();
    await aWrittenTask(ctx, companyId, workProduct.id, "review");
    const forward = await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { stageId: stages.get("review") });
    expect(((await forward.json()) as WorkProductDetail).stage?.key).toBe("review");
    const back = (await (await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { stageKey: "draft", note: "Name the source." })).json()) as WorkProductDetail;
    expect(back.stage?.key).toBe("draft");
    expect(back.activity[0]).toMatchObject({ kind: "sent_back", note: "Name the source.", fromStage: { name: "Review" }, toStage: { name: "Draft" } });
  });

  it("asks the owner of the stage when the next stage has no task, and commits the comment before the refusal", async () => {
    const { workProduct, task } = await anArticle();
    const res = await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { stageKey: "review" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string; message: string } }).error).toMatchObject({ code: "next_task_asked", message: `Review has no task yet. Writer was asked to write it on ${task!.identifier}. The work moves when Writer marks that task done.` });
    expect((await read<WorkProductDetail>(`/work-products/${workProduct.id}`)).stage?.key).toBe("draft");
    const thread = await read<{ items: Array<{ type: string; comment?: { body: string } }> }>(`/tasks/${task!.id}/thread`);
    expect(thread.items.filter((item) => item.type === "comment").map((item) => item.comment!.body)).toEqual([`${ctx.operator.displayName} asked to move this work to Review. Review has no task yet.`]);
  });

  it("refuses a move with no transition with 400 and the reason", async () => {
    const { workProduct } = await anArticle();
    const res = await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { stageKey: "published" });
    expect(res.status).toBe(400);
    expect(await message(res)).toBe("Draft cannot go straight to Published");
  });

  it("refuses a move to the stage it is in, and a move of a finished work product, with 409", async () => {
    const { workProduct } = await anArticle();
    const same = await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { stageKey: "draft" });
    expect(same.status).toBe(409);
    expect(await message(same)).toBe("That work product is already in Draft");
    await aWrittenTask(ctx, companyId, workProduct.id, "review");
    await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { stageKey: "review" });
    await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { stageKey: "published" });
    const finished = await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { stageKey: "review" });
    expect(finished.status).toBe(409);
    expect(await message(finished)).toBe("That work product is finished. It does not move.");
  });

  it("refuses a stage of another type with 404, and a body with no stage with 400", async () => {
    const { workProduct } = await anArticle();
    expect((await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { stageKey: "nowhere" })).status).toBe(404);
    expect((await ctx.request("POST", `${base()}/work-products/${workProduct.id}/move`, { note: "x" })).status).toBe(400);
  });
});

describe("task reads", () => {
  it("name the work product and its stage, or null for a one-off task", async () => {
    const { workProduct, task } = await anArticle();
    const oneOff = (await createTask(ctx, companyId, { title: "A one-off" })) as { id: string };
    const { items } = await read<TaskList>("/tasks");
    expect(items.find((item) => item.id === task!.id)).toMatchObject({ workProduct: { id: workProduct.id, title: "Agent memory", typeLabel: "Article", stageId: stages.get("draft"), stageName: "Draft" }, waitsOnPerson: false });
    expect(items.find((item) => item.id === oneOff.id)).toMatchObject({ workProduct: null, waitsOnPerson: false });
    const detail = await read<TaskDetail>(`/tasks/${task!.id}`);
    expect(detail.workProduct).toEqual({ id: workProduct.id, title: "Agent memory", typeLabel: "Article", stageId: stages.get("draft"), stageName: "Draft" });
  });

  it("say waitsOnPerson for an in_review task with a pending request or a person as assignee", async () => {
    const { task } = await anArticle();
    const personal = (await createTask(ctx, companyId, { title: "Sign the contract", assignee: { kind: "user", id: ctx.operator.id } })) as { id: string };
    const waits = async (id: string) => (await read<TaskDetail>(`/tasks/${id}`)).waitsOnPerson;

    await aRequest(task!.id);
    expect(await waits(task!.id)).toBe(false);
    await ctx.db.update(tasksTable).set({ status: "in_review" }).where(eq(tasksTable.id, task!.id));
    expect(await waits(task!.id)).toBe(true);
    expect((await read<TaskList>("/tasks")).items.find((item) => item.id === task!.id)?.waitsOnPerson).toBe(true);

    expect(await waits(personal.id)).toBe(false);
    await ctx.db.update(tasksTable).set({ status: "in_review" }).where(eq(tasksTable.id, personal.id));
    expect(await waits(personal.id)).toBe(true);
  });
});

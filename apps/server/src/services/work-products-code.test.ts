import { eq } from "drizzle-orm";
import { agentWakeupRequests, newId, pipelineStages, pullRequests, taskActivity, taskInteractions, tasks, workProductActivity, workProducts } from "@hindsight-os/db";
import { aCodeRepository, type CodeRepository } from "../test/code-repository";
import { asAgent, aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * A function with a repository has the stages Draft, Review, Preview, In pull request and Published.
 *
 * The person approves on Preview. Only a merge leaves In pull request. A function with neither stage keeps the old rules,
 * and the suites of the work products, the holds, the tasks and the requests prove that.
 */

const MERGE = "A merge moves this forward. Nothing else can.";
const PREVIEW_URL = "https://site-abc.example.test";

let ctx: TestContext;
let companyId: string;
let functionId: string;
let typeId: string;
let bankId: string;
let writer: { id: string; apiKey: { token: string } };
let reviewer: { id: string; apiKey: { token: string } };
let engineer: { id: string; apiKey: { token: string } };
let stages: Map<string, string>;
let repository: CodeRepository;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  const company = (await createCompany(ctx)) as { id: string; slug: string };
  companyId = company.id;
  bankId = `hos-${company.slug}`;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
  [writer, reviewer, engineer] = [await hire("Writer"), await hire("Reviewer"), await hire("Engineer")];
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [writer.id, reviewer.id, engineer.id] });
  const made = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Site", slug: "site", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] });
  functionId = made.id;
  typeId = made.deliverableTypes[0]!.id;
  stages = await stagesForType(ctx, companyId, typeId, [
    { key: "draft", name: "Draft", ownerAgentId: writer.id },
    { key: "review", name: "Review", ownerAgentId: reviewer.id },
    { key: "preview", name: "Preview", ownerAgentId: engineer.id },
    { key: "in-pull-request", name: "In pull request", ownerAgentId: engineer.id },
    { key: "published", name: "Published" },
  ]);
  await ctx.db.update(pipelineStages).set({ advancedByServer: true }).where(eq(pipelineStages.id, stages.get("in-pull-request")!));
  await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "A person approves each page.", act: "send_out_deliverable", setting: null }, { kind: "user", id: ctx.operator.id });
  repository = await aCodeRepository(ctx, companyId, engineer.id);
});
afterEach(() => repository.remove());
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const done = (taskId: string, headers?: Record<string, string>) => ctx.request("PATCH", `${base()}/tasks/${taskId}`, { status: "done" }, headers);
const asEngineer = () => asAgent(engineer.apiKey.token);
const taskRow = async (id: string) => (await ctx.db.select().from(tasks).where(eq(tasks.id, id)))[0]!;
const workProductRow = async (id: string) => (await ctx.db.select().from(workProducts).where(eq(workProducts.id, id)))[0]!;
const requests = () => ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId));
const openTaskOf = async (workProductId: string, stageKey: string) => {
  const rows = await ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProductId));
  return rows.find((row) => row.workProductStageId === stages.get(stageKey) && row.status !== "done" && row.status !== "cancelled")!;
};
const message = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;
const decide = (id: string, verb: "accept" | "request-change", body: Record<string, unknown> = {}) => ctx.request("POST", `${base()}/interactions/${id}/${verb}`, body);

/** A pull request as `open_pull_request` leaves it, in the preview state the test names. */
const aPullRequest = async (workProductId: string, previewState: "building" | "ready" | "none", over: Partial<typeof pullRequests.$inferInsert> = {}) => {
  await ctx.db.insert(pullRequests).values({ id: newId(), companyId, repositoryId: repository.id, workProductId, number: 7, url: "https://github.com/acme/site/pull/7", state: "draft", lastPushedSha: "abc", previewState, previewUrl: previewState === "ready" ? PREVIEW_URL : null, previewPath: previewState === "ready" ? "/pages/new" : null, ...over });
};

/** A work product in Preview: the writer and the reviewer each marked their task done, and the Review done held nothing. */
const inPreview = async () => {
  const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "A page" });
  expect((await done(task!.id, asAgent(writer.apiKey.token))).status).toBe(200);
  const review = await openTaskOf(workProduct.id, "review");
  expect((await done(review.id, asAgent(reviewer.apiKey.token))).status).toBe(200);
  return { workProductId: workProduct.id, previewTask: await openTaskOf(workProduct.id, "preview"), reviewTask: review };
};

/** A work product in In pull request: the person approved the page on its preview. */
const inPullRequest = async () => {
  const { workProductId, previewTask } = await inPreview();
  await aPullRequest(workProductId, "ready");
  expect((await done(previewTask.id, asEngineer())).status).toBe(409);
  const [request] = await requests();
  expect((await decide(request!.id, "accept")).status).toBe(200);
  return { workProductId, previewTask, serverTask: await openTaskOf(workProductId, "in-pull-request"), requestId: request!.id };
};

const move = async (workProductId: string, stageKey: string, by: "person" | { id: string; apiKey: { token: string } }, taskId: string) => {
  if (by === "person") return ctx.request("POST", `${base()}/work-products/${workProductId}/move`, { stageKey });
  const run = await startRun(ctx, companyId, by.id, taskId);
  return ctx.request("POST", `/api/v1/agents/me/work-products/${workProductId}/move`, { stageKey, note: "Change the words." }, boundAgent(by.apiKey.token, run.id));
};

describe("the Review done", () => {
  it("raises no approval, and the work product moves to Preview", async () => {
    const { workProductId, previewTask } = await inPreview();
    expect(await requests()).toHaveLength(0);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
    expect(previewTask).toMatchObject({ assigneeId: engineer.id, status: "todo" });
  });
});

describe("the Preview done", () => {
  it("by an agent while the preview builds is refused, and the sentence says so", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "building");
    const res = await done(previewTask.id, asEngineer());
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("The preview is still building");
    expect(await requests()).toHaveLength(0);
    expect((await taskRow(previewTask.id)).status).toBe("todo");
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
  });

  it.each(["agent", "person"] as const)("by a %s with no pull request is refused", async (who) => {
    const { workProductId, previewTask } = await inPreview();
    const res = await done(previewTask.id, who === "agent" ? asEngineer() : undefined);
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("no pull request");
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
    expect(await requests()).toHaveLength(0);
  });

  it("with a pull request a person closed is refused", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready", { state: "closed" });
    expect((await done(previewTask.id, asEngineer())).status).toBe(409);
    expect(await requests()).toHaveLength(0);
  });

  it("with a push that still runs is refused", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready", { state: "pushing" });
    expect((await done(previewTask.id, asEngineer())).status).toBe(409);
    expect(await requests()).toHaveLength(0);
  });

  it("with a push that failed says there is no pull request, and does not say a push runs", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "building", { state: "pushing", number: null, url: null, lastFailure: "The last push did not finish." });
    const res = await done(previewTask.id, asEngineer());
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("no pull request");
  });

  it("with no preview is accepted, and the request says the work has no preview and links to the pull request", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "none");
    const res = await done(previewTask.id, asEngineer());
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("held");
    const [request] = await requests();
    const payload = request!.payload as { detail?: string };
    expect(`${request!.title} ${payload.detail}`).toContain("has no preview");
    expect(`${payload.detail}`).toContain("https://github.com/acme/site/pull/7");
  });

  it("with a ready preview raises the approve request and holds the move, and links to the finished page", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    await ctx.db.update(tasks).set({ waitingOn: "The pull request on GitHub", waitingSince: new Date() }).where(eq(tasks.id, previewTask.id));
    const res = await done(previewTask.id, asEngineer());
    expect(res.status).toBe(409);
    const [request] = await requests();
    expect(request).toMatchObject({ kind: "approve", status: "pending", taskId: previewTask.id });
    expect((request!.payload as { effect: { kind: string }; detail?: string }).effect.kind).toBe("send_out");
    expect((request!.payload as { detail?: string }).detail).toContain(`${PREVIEW_URL}/pages/new`);
    // A person now owes the answer, so the task no longer waits on GitHub. The person's inbox shows it.
    expect(await taskRow(previewTask.id)).toMatchObject({ status: "in_review", waitingOn: null, waitingSince: null });
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
    const activity = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, previewTask.id));
    expect(activity.filter((row) => (row.data as { sentOut?: boolean }).sentOut === true)).toHaveLength(0);
  });

  it("by a person while the preview builds moves on, because the person is already here", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "building");
    expect((await done(previewTask.id)).status).toBe(200);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("in-pull-request"));
    expect(await requests()).toHaveLength(0);
  });
});

describe("the person's answer on Preview", () => {
  it("approve moves the work product to In pull request, and nothing went out", async () => {
    const { workProductId, previewTask, serverTask } = await inPullRequest();
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("in-pull-request"), sentOutAt: null });
    expect((await taskRow(previewTask.id)).status).toBe("done");
    expect(serverTask).toMatchObject({ assigneeId: engineer.id, status: "todo", waitingOn: "The pull request on GitHub" });
    const activity = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, previewTask.id));
    expect(activity.filter((row) => (row.data as { sentOut?: boolean }).sentOut === true)).toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ctx.hindsight.retained(bankId).filter((item) => item.documentId?.startsWith("deliverable:"))).toHaveLength(0);
  });

  it("asks for a change: the same task returns to todo and wakes the engineer, and the work product stays in Preview", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    await done(previewTask.id, asEngineer());
    const [request] = await requests();
    expect((await decide(request!.id, "request-change", { note: "Make the heading shorter." })).status).toBe(200);
    expect(await taskRow(previewTask.id)).toMatchObject({ status: "todo", assigneeId: engineer.id });
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, engineer.id));
    expect(wakes.filter((wake) => wake.taskId === previewTask.id && wake.reason === "commented")).toHaveLength(1);
    const later = await ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProductId));
    expect(later.filter((row) => row.status === "cancelled")).toHaveLength(0);
  });

  it("a second done after a change goes back to the same request", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    await done(previewTask.id, asEngineer());
    const [request] = await requests();
    await decide(request!.id, "request-change", { note: "Make the heading shorter." });
    expect((await done(previewTask.id, asEngineer())).status).toBe(409);
    const after = await requests();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: request!.id, status: "pending" });
  });

  it("sendOutOverdue moves the work product to In pull request and says so, and Published stays out of reach", async () => {
    const { workProductId, previewTask } = await inPreview();
    const rule = (await ctx.services.rules.list(companyId, functionId)).find((row) => row.act === "send_out_deliverable")!;
    await ctx.services.rules.change(companyId, rule.id, { setting: { publishAfterHours: 24 } }, person());
    await aPullRequest(workProductId, "ready");
    await done(previewTask.id, asEngineer());
    const [request] = await requests();
    await ctx.db.update(taskInteractions).set({ pendingSince: new Date(Date.now() - 25 * 60 * 60 * 1000) }).where(eq(taskInteractions.id, request!.id));
    expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(1);
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("in-pull-request"), sentOutAt: null });
    const [decided] = await requests();
    const note = (decided!.result as { note: string }).note;
    expect(note).toContain("A person must still merge");
    expect(note).not.toContain("went out");
  });
});

describe("the stage a merge leaves", () => {
  it("refuses an agent's done before any hold, and opens no second request", async () => {
    const { serverTask, workProductId } = await inPullRequest();
    const before = (await requests()).length;
    const res = await done(serverTask.id, asEngineer());
    expect(res.status).toBe(409);
    expect(await message(res)).toBe(MERGE);
    expect(await requests()).toHaveLength(before);
    expect((await taskRow(serverTask.id)).status).toBe("todo");
    expect((await workProductRow(workProductId)).sentOutAt).toBeNull();
  });

  it("refuses a person's done", async () => {
    const { serverTask } = await inPullRequest();
    const res = await done(serverTask.id);
    expect(res.status).toBe(409);
    expect(await message(res)).toBe(MERGE);
  });

  it("a close on another path does not move the work product", async () => {
    const { serverTask, workProductId } = await inPullRequest();
    await ctx.db.transaction((tx) => ctx.services.tasks.doneWithin(tx, companyId, serverTask.id, "Closed.", person()));
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("in-pull-request"), sentOutAt: null });
  });

  it.each(["person", "agent"] as const)("refuses a move to Published by a %s", async (who) => {
    const { serverTask, workProductId } = await inPullRequest();
    const res = await move(workProductId, "published", who === "person" ? "person" : engineer, serverTask.id);
    expect(res.status).toBe(409);
    expect(await message(res)).toBe(MERGE);
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("in-pull-request"), sentOutAt: null });
  });
});

describe("a move into the stage a merge leaves", () => {
  it("by an agent is refused, because that would skip the approval", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    const res = await move(workProductId, "in-pull-request", engineer, previewTask.id);
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("approves");
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
  });

  it("by a person is refused with no pull request, and it works with one", async () => {
    const { workProductId, previewTask } = await inPreview();
    expect((await move(workProductId, "in-pull-request", "person", previewTask.id)).status).toBe(409);
    await aPullRequest(workProductId, "ready");
    expect((await move(workProductId, "in-pull-request", "person", previewTask.id)).status).toBe(200);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("in-pull-request"));
  });
});

describe("a move back to Draft", () => {
  /** The tasks after the move run to Preview again, and find the same pull request. */
  const walkForward = async (workProductId: string) => {
    expect((await done((await openTaskOf(workProductId, "draft")).id, asAgent(writer.apiKey.token))).status).toBe(200);
    expect((await done((await openTaskOf(workProductId, "review")).id, asAgent(reviewer.apiKey.token))).status).toBe(200);
    return openTaskOf(workProductId, "preview");
  };

  it("from Preview cancels the stage's task, so the later tasks are not stopped, and the same pull request serves them", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    const row = (await ctx.db.select().from(pullRequests).where(eq(pullRequests.workProductId, workProductId)))[0]!;
    expect((await move(workProductId, "draft", engineer, previewTask.id)).status).toBe(200);
    expect((await taskRow(previewTask.id)).status).toBe("cancelled");
    const next = await walkForward(workProductId);
    expect(next.id).not.toBe(previewTask.id);
    expect((await done(next.id, asEngineer())).status).toBe(409);
    expect(await requests()).toHaveLength(1);
    expect((await ctx.db.select().from(pullRequests).where(eq(pullRequests.workProductId, workProductId))).map((pull) => pull.id)).toEqual([row.id]);
  });

  it("from In pull request cancels the waiting task, which nobody could close, and the flow runs again", async () => {
    const { workProductId, serverTask } = await inPullRequest();
    expect((await move(workProductId, "draft", engineer, serverTask.id)).status).toBe(200);
    expect((await taskRow(serverTask.id)).status).toBe("cancelled");
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("draft"));
    const next = await walkForward(workProductId);
    expect((await done(next.id, asEngineer())).status).toBe(409);
    const pending = (await requests()).filter((request) => request.status === "pending");
    expect(pending).toHaveLength(1);
    expect(pending[0]!.taskId).toBe(next.id);
  });

  it("from Preview withdraws a request that still waits on the person", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    await done(previewTask.id, asEngineer());
    expect((await move(workProductId, "draft", engineer, previewTask.id)).status).toBe(200);
    expect((await requests()).filter((request) => request.status === "pending")).toHaveLength(0);
  });
});

describe("moveByServer", () => {
  it("to Published sets sentOutAt, closes the waiting task and retains the result to memory", async () => {
    const { workProductId, serverTask } = await inPullRequest();
    const outcome = await ctx.services.workProducts.moveByServer(companyId, workProductId, { resolution: "The pull request merged." });
    expect(outcome.workProduct.sentOutAt).toBeInstanceOf(Date);
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("published") });
    expect(await taskRow(serverTask.id)).toMatchObject({ status: "done", resolution: "The pull request merged.", waitingOn: null });
    const activity = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, serverTask.id));
    expect(activity.filter((row) => (row.data as { sentOut?: boolean }).sentOut === true)).toHaveLength(1);
    const kinds = (await ctx.db.select().from(workProductActivity).where(eq(workProductActivity.workProductId, workProductId))).map((row) => row.kind);
    expect(kinds).toContain("sent_out");
    const deadline = Date.now() + 2000;
    const isRetained = () => ctx.hindsight.retained(bankId).some((item) => item.documentId === `deliverable:${workProductId}`);
    while (!isRetained() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(isRetained()).toBe(true);
  });

  it("starts the look-back after a send-back", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    await done(previewTask.id, asEngineer());
    const [request] = await requests();
    await decide(request!.id, "request-change", { note: "Make the heading shorter." });
    await done(previewTask.id, asEngineer());
    await decide(request!.id, "accept");
    await ctx.services.workProducts.moveByServer(companyId, workProductId, { resolution: "The pull request merged." });
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.reason, "look_back"));
    expect(wakes).toHaveLength(1);
  });

  it("refuses a stage that has no such flag", async () => {
    const { workProductId } = await inPreview();
    await expect(ctx.services.workProducts.moveByServer(companyId, workProductId, { resolution: "x" })).rejects.toThrow(/does not move/);
  });

  it("refuses a work product that is out", async () => {
    const { workProductId } = await inPullRequest();
    await ctx.services.workProducts.moveByServer(companyId, workProductId, { resolution: "The pull request merged." });
    await expect(ctx.services.workProducts.moveByServer(companyId, workProductId, { resolution: "x" })).rejects.toThrow(/finished/);
  });

  it("works when a person cancelled the waiting task", async () => {
    const { workProductId, serverTask } = await inPullRequest();
    expect((await ctx.request("PATCH", `${base()}/tasks/${serverTask.id}`, { status: "cancelled" })).status).toBe(200);
    const outcome = await ctx.services.workProducts.moveByServer(companyId, workProductId, { resolution: "The pull request merged." });
    expect(outcome.workProduct.sentOutAt).toBeInstanceOf(Date);
  });
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { agentWakeupRequests, deliverableTypes, newId, pipelineStages, pullRequests, rules, taskActivity, taskInteractions, tasks, workProductActivity, workProducts } from "@hindsight-os/db";
import { aClone, aCodeRepository, commitIn, type CodeRepository } from "../support/code-repository";
import { asAgent, aWorkProduct, boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import type { FakePull } from "../support/fake-github";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * A function with a repository has the stages Draft, Review, Preview, In pull request and Published.
 *
 * The person approves on Preview while a rule with the act `approve_preview` holds it. Only a merge leaves In pull request.
 * A function with neither stage keeps the old rules, and the suites of the work products, the holds, the tasks and the
 * requests prove that.
 */

const MERGE = "A merge moves this forward. The engineer merges with merge_pull_request. The rules decide whether a person approves the merge.";
const PREVIEW_RULE = "Ask me to approve the preview of a pull request before it can be merged.";
const PREVIEW_URL = "https://site-abc.example.test";

let ctx: TestContext;
let instanceDir: string;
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
  instanceDir = mkdtempSync(join(tmpdir(), "hos-wp-instance-"));
  ctx = await createTestContext({ instanceDir }, { runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  const company = (await createCompany(ctx)) as { id: string; slug: string };
  companyId = company.id;
  // Part A: the bank of the team "Site".
  bankId = `hos-${company.slug}-site-team`;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
  [writer, reviewer, engineer] = [await hire("Writer"), await hire("Reviewer"), await hire("Engineer")];
  const team = await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [writer.id, reviewer.id, engineer.id] });
  const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Site", slug: "site", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] });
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
  await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: PREVIEW_RULE, act: "approve_preview", setting: null }, { kind: "user", id: ctx.operator.id });
  repository = await aCodeRepository(ctx, companyId, engineer.id);
});
afterEach(() => repository.remove());
afterAll(async () => {
  await ctx.close();
  rmSync(instanceDir, { recursive: true, force: true });
});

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
/** An accept names the commit of the page the person saw, as the card does. */
const decide = async (id: string, verb: "accept" | "request-change", body: Record<string, unknown> = {}) => {
  if (verb !== "accept") return ctx.request("POST", `${base()}/interactions/${id}/${verb}`, body);
  const [request] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, id));
  return ctx.request("POST", `${base()}/interactions/${id}/${verb}`, { previewCommit: (request!.payload as { previewCommit?: string }).previewCommit, ...body });
};

/** A pull request as `open_pull_request` leaves it, in the preview state the test names. */
const aPullRequest = async (workProductId: string, previewState: "building" | "ready" | "none", over: Partial<typeof pullRequests.$inferInsert> = {}) => {
  const live = (await ctx.fakeGithub.client.createPullRequest({ app: { appId: "1", privateKey: "k" }, installationId: "99001", owner: repository.owner, repo: repository.name, head: `head-${workProductId}`, base: "main", title: "A page", body: "b" })) as FakePull;
  live.headSha = over.headSha ?? over.lastPushedSha ?? "abc";
  await ctx.db.insert(pullRequests).values({ id: newId(), companyId, repositoryId: repository.id, workProductId, number: live.number, url: "https://github.com/acme/site/pull/7", state: "draft", lastPushedSha: "abc", previewState, previewUrl: previewState === "ready" ? PREVIEW_URL : null, previewPath: previewState === "ready" ? "/pages/new" : null, ...over });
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
    // A host names the address, so it stays on the person's card and out of what an agent reads.
    expect(JSON.stringify(request!.payload)).not.toContain(PREVIEW_URL);
    expect(await message(res)).not.toContain(PREVIEW_URL);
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

  it("sendOutOverdue leaves the approval on Preview, because a person must approve the finished work", async () => {
    const { workProductId, previewTask } = await inPreview();
    const rule = (await ctx.services.rules.list(companyId, functionId)).find((row) => row.act === "send_out_deliverable")!;
    await ctx.services.rules.change(companyId, rule.id, { setting: { publishAfterHours: 24 } }, person());
    await aPullRequest(workProductId, "ready");
    await done(previewTask.id, asEngineer());
    const [request] = await requests();
    await ctx.db.update(taskInteractions).set({ pendingSince: new Date(Date.now() - 25 * 60 * 60 * 1000) }).where(eq(taskInteractions.id, request!.id));
    expect(await ctx.services.ruleHolds.sendOutOverdue(new Date())).toBe(0);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
    expect((await requests())[0]).toMatchObject({ status: "pending" });
  });
});

describe("the approval on Preview follows the approve_preview rule", () => {
  const previewRule = async () => (await ctx.services.rules.list(companyId, functionId)).find((row) => row.act === "approve_preview")!;
  const removePreviewRule = async () => ctx.services.rules.drop(companyId, (await previewRule()).id, person());
  const heldOnPreview = async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    const res = await done(previewTask.id, asEngineer());
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("held");
    const [request] = await requests();
    expect(request).toMatchObject({ kind: "approve", status: "pending", taskId: previewTask.id });
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
    return { request: request!, message: body.error.message };
  };
  /** The done of the Preview task passes at once, and the work moves as a person's accept moves it. */
  const passesOnPreview = async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    const res = await done(previewTask.id, asEngineer());
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await requests()).toHaveLength(0);
    expect((await taskRow(previewTask.id)).status).toBe("done");
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("in-pull-request"), sentOutAt: null });
    expect(await openTaskOf(workProductId, "in-pull-request")).toMatchObject({ assigneeId: engineer.id, status: "todo", waitingOn: "The pull request on GitHub" });
    const activity = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, previewTask.id));
    expect(activity.filter((row) => (row.data as { sentOut?: boolean }).sentOut === true)).toHaveLength(0);
    // No person approved a commit, so the pull request names none.
    expect((await ctx.db.select().from(pullRequests).where(eq(pullRequests.workProductId, workProductId)))[0]!.approvedSha).toBeNull();
    return { workProductId };
  };

  it("holds while the rule is active, and the request names the rule", async () => {
    const { request } = await heldOnPreview();
    expect((request.payload as { ruleId?: string }).ruleId).toBe((await previewRule()).id);
  });

  it("quotes the rule in the refusal and on the request, and says that the merge is still to come", async () => {
    const { request, message: refusal } = await heldOnPreview();
    expect(refusal).toContain(`The rule says: ${PREVIEW_RULE}`);
    const detail = (request.payload as { detail: string }).detail;
    expect(detail).toContain(`The rule says: ${PREVIEW_RULE}`);
    expect(detail).toContain("merge");
  });

  it("holds a type that does not go out, because the hold follows the stage", async () => {
    await ctx.db.update(deliverableTypes).set({ isDeliverable: false }).where(eq(deliverableTypes.id, typeId));
    await heldOnPreview();
  });

  it("holds when a rule for every team holds the preview", async () => {
    await removePreviewRule();
    await ctx.services.rules.create(companyId, { businessFunctionId: null, text: PREVIEW_RULE, act: "approve_preview", setting: null }, person());
    await heldOnPreview();
  });

  it("with no rule opens no request, and the done moves the work on at once", async () => {
    await removePreviewRule();
    await passesOnPreview();
  });

  it("does not hold on the deliverable rule alone", async () => {
    await removePreviewRule();
    const rule = (await ctx.services.rules.list(companyId, functionId)).find((row) => row.act === "send_out_deliverable")!;
    expect(rule.status).toBe("active");
    await passesOnPreview();
  });

  it("on a sample of one in 5 holds the fifth preview and lets four go", async () => {
    await ctx.services.rules.change(companyId, (await previewRule()).id, { setting: { sampleOneIn: 5 } }, person());
    for (let n = 1; n <= 4; n += 1) await passesOnPreview();
    await heldOnPreview();
    expect(await requests()).toHaveLength(1);
  });

  it("a decision on Preview does not count on the deliverable rule", async () => {
    const before = (await ctx.services.rules.list(companyId, functionId)).find((row) => row.act === "send_out_deliverable")!;
    const { request } = await heldOnPreview();
    expect((await decide(request.id, "accept")).status).toBe(200);
    const after = (await ctx.services.rules.list(companyId, functionId)).find((row) => row.act === "send_out_deliverable")!;
    expect(after.cleanInARow).toBe(before.cleanInARow);
  });
});

describe("the Preview done and the clone", () => {
  const aCloneOnThePullRequest = async (workProductId: string) => {
    const clone = (await aClone({ instanceDir }, companyId, workProductId, repository)).cwd;
    const pushed = commitIn(clone, "page.md");
    await aPullRequest(workProductId, "ready", { lastPushedSha: pushed, headSha: pushed });
    return clone;
  };

  it("by an agent with a commit it has not pushed is refused, and the sentence tells it to call open_pull_request", async () => {
    const { workProductId, previewTask } = await inPreview();
    const clone = await aCloneOnThePullRequest(workProductId);
    commitIn(clone, "later.md");
    const res = await done(previewTask.id, asEngineer());
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { message: string; code: string } };
    expect(body.error.code).toBe("preview_not_ready");
    expect(body.error.message).toContain("open_pull_request");
    expect(await requests()).toHaveLength(0);
  });

  it("by an agent whose clone holds the pushed commit raises the approval", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aCloneOnThePullRequest(workProductId);
    const res = await done(previewTask.id, asEngineer());
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("held");
    expect(await requests()).toHaveLength(1);
  });

  it("by an agent whose clone was removed raises the approval, because no commit can be missing", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    const res = await done(previewTask.id, asEngineer());
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("held");
  });
});

describe("an approval on a page that changed", () => {
  const held = async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready", { lastPushedSha: "first", headSha: "first" });
    await done(previewTask.id, asEngineer());
    const [request] = await requests();
    return { workProductId, previewTask, request: request! };
  };
  const pullSet = (workProductId: string, set: Partial<typeof pullRequests.$inferInsert>) => ctx.db.update(pullRequests).set(set).where(eq(pullRequests.workProductId, workProductId));

  it("is stored with the commit the request holds and its work product, and the waiting list says it opens a page", async () => {
    const { request, workProductId } = await held();
    expect(request.payload as object).toMatchObject({ previewCommit: "first", previewWorkProductId: workProductId });
    const queue = (await (await ctx.request("GET", `${base()}/waiting`)).json()) as { groups: { questions: { readFirst: boolean; reads: string | null }[] }[] };
    expect(queue.groups.flatMap((group) => group.questions).map((question) => [question.readFirst, question.reads])).toEqual([[true, "preview"]]);
  });

  it("is refused while the preview builds, and the sentence says why, and nothing moves", async () => {
    const { workProductId, previewTask, request } = await held();
    await pullSet(workProductId, { previewState: "building", previewUrl: null, lastPushedSha: "second", headSha: "second" });
    const res = await decide(request.id, "accept");
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { message: string; code: string } };
    expect(body.error.code).toBe("preview_changed");
    expect(body.error.message).toContain("still building");
    expect((await requests())[0]).toMatchObject({ status: "pending" });
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
    expect((await taskRow(previewTask.id)).status).toBe("in_review");
  });

  it("is refused when the commit changed after the hold, also with a ready preview", async () => {
    const { workProductId, request } = await held();
    await pullSet(workProductId, { lastPushedSha: "second", headSha: "second", previewUrl: `${PREVIEW_URL}-2` });
    const res = await decide(request.id, "accept");
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("changed");
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
  });

  it("is refused when a person's commit moved the branch and the agent's push did not", async () => {
    const { workProductId, request } = await held();
    await pullSet(workProductId, { headSha: "a-person" });
    expect((await decide(request.id, "accept")).status).toBe(409);
  });

  it("works after the agent asks again, and the request holds the new commit and the new link", async () => {
    const { workProductId, previewTask, request } = await held();
    await pullSet(workProductId, { lastPushedSha: "second", headSha: "second", previewUrl: `${PREVIEW_URL}-2` });
    expect((await done(previewTask.id, asEngineer())).status).toBe(409);
    const after = await requests();
    expect(after).toHaveLength(1);
    const payload = after[0]!.payload as { previewCommit: string };
    expect(payload.previewCommit).toBe("second");
    ctx.fakeGithub.pulls.at(-1)!.headSha = "second";
    expect((await decide(request.id, "accept")).status).toBe(200);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("in-pull-request"));
  });

  it("is refused when a push runs now", async () => {
    const { workProductId, request } = await held();
    await pullSet(workProductId, { state: "pushing" });
    expect((await decide(request.id, "accept")).status).toBe(409);
  });

  it("is refused when a person closed the pull request", async () => {
    const { workProductId, request } = await held();
    await pullSet(workProductId, { state: "closed" });
    expect((await decide(request.id, "accept")).status).toBe(409);
    expect((await requests())[0]).toMatchObject({ status: "pending" });
  });

  it("does not stop a change asked while the preview builds", async () => {
    const { workProductId, request } = await held();
    await pullSet(workProductId, { previewState: "building", previewUrl: null });
    expect((await decide(request.id, "request-change", { note: "Shorter." })).status).toBe(200);
  });
});

describe("the page a person approves", () => {
  const held = async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready", { lastPushedSha: "first", headSha: "first" });
    await done(previewTask.id, asEngineer());
    const [request] = await requests();
    return { workProductId, previewTask, request: request! };
  };
  const accept = (id: string, previewCommit?: string) => ctx.request("POST", `${base()}/interactions/${id}/accept`, previewCommit ? { previewCommit } : {});

  it("I1: an accept with no commit is refused, also when it names nothing at all", async () => {
    const { workProductId, request } = await held();
    const res = await accept(request.id);
    expect(res.status).toBe(409);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
  });

  it("I1: a later done swaps the page, and an accept of the page the person saw is refused", async () => {
    const { workProductId, previewTask, request } = await held();
    await ctx.db.update(pullRequests).set({ lastPushedSha: "second", headSha: "second" }).where(eq(pullRequests.workProductId, workProductId));
    ctx.fakeGithub.pulls.at(-1)!.headSha = "second";
    await done(previewTask.id, asEngineer());
    const res = await accept(request.id, "first");
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("page changed");
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
    expect((await accept(request.id, "second")).status).toBe(200);
    expect(await workProductRow(workProductId)).toMatchObject({ stageId: stages.get("in-pull-request") });
    expect((await ctx.db.select().from(pullRequests).where(eq(pullRequests.workProductId, workProductId)))[0]!.approvedSha).toBe("second");
  });

  it("I2: GitHub holds another head than the row, so the approval is refused", async () => {
    const { workProductId, request } = await held();
    ctx.fakeGithub.pulls.at(-1)!.headSha = "from-github";
    const res = await accept(request.id, "first");
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("another commit");
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
  });

  it("I2: a pull request closed on GitHub refuses the approval, before the poll reads it", async () => {
    const { request } = await held();
    ctx.fakeGithub.pulls.at(-1)!.state = "closed";
    expect((await accept(request.id, "first")).status).toBe(409);
  });

  it("I2: GitHub gives no answer, so the approval is refused with a sentence", async () => {
    const { workProductId, request } = await held();
    ctx.fakeGithub.failReads(502);
    const res = await accept(request.id, "first");
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("GitHub did not answer");
    expect((await requests())[0]).toMatchObject({ status: "pending" });
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
  });
});

describe("request_review on this work", () => {
  const review = (taskId: string, key: string, runId: string) => ctx.request("POST", `/api/v1/agents/me/tasks/${taskId}/request-review`, { summary: "Please look." }, boundAgent(key, runId));

  it("C1: on the Preview task is refused, and says to mark the task done", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "building");
    const run = await startRun(ctx, companyId, engineer.id, previewTask.id);
    const res = await review(previewTask.id, engineer.apiKey.token, run.id);
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("Mark your task done");
    expect(await requests()).toHaveLength(0);
    expect((await taskRow(previewTask.id)).status).not.toBe("in_review");
  });

  it("C1: on the task a merge closes is refused", async () => {
    const { serverTask } = await inPullRequest();
    const before = (await requests()).length;
    const run = await startRun(ctx, companyId, engineer.id, serverTask.id);
    const res = await review(serverTask.id, engineer.apiKey.token, run.id);
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("A merge closes this task");
    expect(await requests()).toHaveLength(before);
    expect((await taskRow(serverTask.id)).status).not.toBe("done");
  });

  it("C1: a review request that already exists cannot close the work", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "building");
    const requested = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, previewTask.id, { title: "Review", effect: { kind: "complete_task", taskId: previewTask.id } }, { kind: "agent", id: engineer.id }));
    const res = await ctx.request("POST", `${base()}/interactions/${requested.id}/accept`, {});
    expect(res.status).toBe(409);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
    expect((await taskRow(previewTask.id)).status).not.toBe("done");
  });

  it("is still open to a function with no repository", async () => {
    await ctx.db.update(pipelineStages).set({ advancedByServer: false }).where(eq(pipelineStages.id, stages.get("in-pull-request")!));
    const { previewTask } = await inPreview();
    const run = await startRun(ctx, companyId, engineer.id, previewTask.id);
    expect((await review(previewTask.id, engineer.apiKey.token, run.id)).status).toBe(200);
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
  const dropPreviewRule = async () => ctx.services.rules.drop(companyId, (await ctx.services.rules.list(companyId, functionId)).find((row) => row.act === "approve_preview")!.id, person());

  it("by an agent is refused while a rule holds the preview, and the sentence quotes the rule", async () => {
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    const res = await move(workProductId, "in-pull-request", engineer, previewTask.id);
    expect(res.status).toBe(409);
    expect(await message(res)).toContain(`The rule says: ${PREVIEW_RULE}`);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("preview"));
  });

  it("by an agent with no rule moves the work product", async () => {
    await dropPreviewRule();
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "ready");
    const res = await move(workProductId, "in-pull-request", engineer, previewTask.id);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await workProductRow(workProductId)).stageId).toBe(stages.get("in-pull-request"));
  });

  /** The Preview task sits under a parent task of the writer, so the test can read the parent's wake. */
  const underAParent = async (previewTaskId: string) => {
    const parent = (await createTask(ctx, companyId, { title: "Ship the page", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    await ctx.db.update(tasks).set({ parentTaskId: parent.id }).where(eq(tasks.id, previewTaskId));
    return parent.id;
  };
  const childrenDoneWakes = async (parentId: string) => (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, parentId))).filter((wake) => wake.reason === "children_completed");

  it.each(["agent", "person"] as const)("by a %s closes the Preview task as done, the parent hears it, and the task stays done after the merge", async (who) => {
    if (who === "agent") await dropPreviewRule();
    const { workProductId, previewTask } = await inPreview();
    const parentId = await underAParent(previewTask.id);
    await aPullRequest(workProductId, "ready");
    const res = await move(workProductId, "in-pull-request", who === "agent" ? engineer : "person", previewTask.id);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await taskRow(previewTask.id)).status).toBe("done");
    expect(await childrenDoneWakes(parentId)).toHaveLength(1);
    await ctx.services.workProducts.moveByServer(companyId, workProductId, { resolution: "The pull request merged." });
    expect((await taskRow(previewTask.id)).status).toBe("done");
    const open = (await ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProductId))).filter((row) => row.status !== "done" && row.status !== "cancelled");
    expect(open).toHaveLength(0);
  });

  it("by an agent with no rule is refused while the preview builds", async () => {
    await dropPreviewRule();
    const { workProductId, previewTask } = await inPreview();
    await aPullRequest(workProductId, "building");
    const res = await move(workProductId, "in-pull-request", engineer, previewTask.id);
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("The preview is still building");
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

/** Part E: an agent writes the task of the stage after the merge while the work product waits in the gate stage. */
describe("a merge and the task written for the stage after it", () => {
  it("a merge on GitHub while the work product is in the gate stage starts the task written for the stage after the gate", async () => {
    // Published gets an owner, so its task is work and the server accepts a written task for it.
    await ctx.db.update(pipelineStages).set({ ownerAgentId: writer.id }).where(eq(pipelineStages.id, stages.get("published")!));
    const { workProductId } = await inPullRequest();
    const written = await ctx.db.transaction(async (tx) => {
      const next = await ctx.services.workProducts.nextStageFor(tx, companyId, workProductId, "published");
      return ctx.services.tasks.createWithin(
        tx,
        companyId,
        { title: "Publish the page", description: "1. Check the live page.", status: "backlog", priority: 0, assignee: { kind: "agent", id: next.ownerAgentId }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId },
        { kind: "agent", id: engineer.id },
        { workProduct: { id: workProductId, stageId: next.stage.id }, silentAssign: true, waitsForStage: true },
      );
    });
    const moved = await ctx.services.workProducts.moveByServer(companyId, workProductId, { resolution: "The pull request merged." });
    expect(moved.workProduct.stageId).toBe(stages.get("published"));
    expect(moved.openedTask?.id).toBe(written.id);
    expect(await taskRow(written.id)).toMatchObject({ status: "todo", waitsForStage: false, assigneeId: writer.id });
    const published = (await ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProductId))).filter((row) => row.workProductStageId === stages.get("published"));
    expect(published.map((row) => row.id)).toEqual([written.id]);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, written.id));
    expect(wakes.map((wake) => [wake.agentId, wake.reason])).toEqual([[writer.id, "assigned"]]);
  });
});

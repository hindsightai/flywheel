import { requestedInteraction } from "../support/decisions";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { documentReviewSubmissions, documentRevisions, requestThreadAttempts, requestThreads, taskInteractions } from "@hindsightai/db";
import { boundAgent, startRun, finishRun, createCompany, createTask, hireAgent, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

async function requested() {
  const company = await createCompany(ctx);
  const agent = await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" });
  const task = await createTask(ctx, company.id, { title: "Review draft", requireAcceptance: true, assignee: { kind: "agent", id: agent.id } });
  const writing = await startRun(ctx, company.id, agent.id, task.id);
  const doc = await ctx.services.documents.create(company.id, { ownerKind: "task", ownerId: task.id, key: "draft", title: "Draft", body: "A claim." }, { kind: "agent", id: agent.id, runId: writing.id });
  await finishRun(ctx, writing.id);
  const [revision] = await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, doc.id));
  const id = randomUUID();
  const revisionId = revision!.id;
  await ctx.db.insert(taskInteractions).values({ id, companyId: company.id, taskId: task.id, requestedByAgentId: agent.id, kind: "approve", title: "Review draft",
    payload: { title: "Review draft", effect: { kind: "complete_task", taskId: task.id }, reviewedDocument: { documentId: doc.id, revisionId, revisionNumber: 1, title: "Draft" } } });
  const path = `/api/v1/companies/${company.id}/interactions/${id}/document-review`;
  const input = { submissionId: randomUUID(), revisionId, attemptId: null, outcome: "request_revision", body: "A cautious claim.", comments: [{ quote: "cautious", body: "Keep this qualifier.", start: 2, end: 10, prefix: "A ", suffix: " claim.", source: "draft" }] };
  return { company, agent, task, doc, input, path };
}

it("atomically submits the reviewer revision and its passage once across concurrent retries", async () => {
  const { company, agent, doc, input, path } = await requested();
  const target = await ctx.request("GET", path);
  expect(target.status).toBe(200);
  expect(await target.json()).toMatchObject({ target: { documentId: doc.id, body: "A claim.", revisionId: input.revisionId } });
  const submitted = await Promise.all([ctx.request("POST", path, input), ctx.request("POST", path, input)]);
  for (const res of submitted) expect(res.status, await res.clone().text()).toBe(200);
  expect(await submitted[0]!.json()).toEqual(await submitted[1]!.json());
  const versions = await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, doc.id)).orderBy(documentRevisions.revisionNumber);
  expect(versions.map(v => [v.body, v.authorKind])).toEqual([["A claim.", "agent"], [input.body, "user"]]);
  const comments = await ctx.services.annotations.list(company.id, doc.id);
  expect(comments).toMatchObject([{ revisionNumber: 2, quote: "cautious", comments: [{ body: "Keep this qualifier." }] }]);
  expect((await wakesFor(ctx, company.id, agent.id)).filter(w => w.payload.sentBack && w.status !== "coalesced")).toMatchObject([{ payload: { sentBack: { documentReview: { reviewerRevisionId: versions[1]!.id, annotationIds: [comments[0]!.id] } } } }]);
  expect((await ctx.request("POST", path, { ...input, submissionId: randomUUID() })).status).toBe(409);
});

it.each([false, true])("delivers only the outstanding inline review after a dependency clears (withdrawn=%s)", async withdrawn => {
  const { company, agent, task, doc, input, path } = await requested();
  const blocker = await createTask(ctx, company.id, { title: "Collect figures" });
  const by = { kind: "user" as const, id: ctx.operator.id };
  await ctx.services.tasks.changeDependencies(company.id, task.id, [blocker.id], by, "add");
  const submitted = await ctx.request("POST", path, input);
  expect(submitted.status, await submitted.clone().text()).toBe(200);
  const interaction = await submitted.json();
  const revision = interaction.result.documentReview.reviewerRevisionId;
  const annotation = (await ctx.services.annotations.list(company.id, doc.id))[0]!;
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  expect(await wakesFor(ctx, company.id, agent.id)).toContainEqual(expect.objectContaining({
    status: "refused", refusedCode: "dependency", payload: expect.objectContaining({ sentBack: expect.objectContaining({ interactionId: interaction.id }) }),
  }));
  // An intervening run did not receive the refused wake. Its timestamp cannot acknowledge the review.
  await finishRun(ctx, (await startRun(ctx, company.id, agent.id, task.id)).id, { outcome: "blocked" });
  if (withdrawn) await ctx.db.update(taskInteractions).set({ status: "withdrawn" }).where(eq(taskInteractions.id, interaction.id));
  const closed = await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${blocker.id}`, { status: "done", resolution: "Figures collected." });
  expect(closed.status, await closed.clone().text()).toBe(200);
  ctx.fakeAdapter.behave({ sleepMs: 60_000 });
  try {
    expect((await ctx.runtime.tick()).admitted).toBe(1);
    const admitted = (await wakesFor(ctx, company.id, agent.id)).find(wake =>
      wake.taskId === task.id && wake.reason === "dependency_cleared" && wake.status === "claimed");
    expect(admitted?.runId).toBeTruthy();
    if (!withdrawn) {
      const key = boundAgent(agent.apiKey.token, admitted!.runId!);
      const review = await ctx.request("GET", `/api/v1/agents/me/document-reviews/${interaction.id}`, undefined, key);
      expect(await review.json()).toMatchObject({ body: input.body, reviewerRevisionId: revision, annotations: [{ id: annotation.id }] });
    }
  } finally {
    await ctx.fakeAdapter.releaseAll();
    await ctx.runtime.drain();
  }
  const call = ctx.fakeAdapter.calls.find(call => call.env.FLYWHEEL_TASK_ID === task.id);
  expect(call).toBeDefined();
  if (withdrawn) {
    expect(call!.prompt).not.toContain(`read_document_review with interactionId ${interaction.id}`);
  } else {
    expect(call!.prompt).toContain(`read_document_review with interactionId ${interaction.id}`);
    expect(call!.prompt).toContain(revision);
  }
});

it("rejects stale submissions without creating a reviewer revision or feedback", async () => {
  const { company, doc, input, path } = await requested();
  await ctx.services.documents.revise(company.id, doc.id, { body: "Concurrent correction." }, { kind: "user", id: ctx.operator.id });
  expect((await ctx.request("POST", path, input)).status).toBe(409);
  expect(await ctx.services.annotations.list(company.id, doc.id)).toEqual([]);
  expect(await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, doc.id))).toHaveLength(2);
});

it("hands the assigned agent the reviewer's text and keeps the response open for acceptance", async () => {
  const { company, agent, task, doc, input, path } = await requested();
  const submit = await ctx.request("POST", path, input);
  expect(submit.status, await submit.clone().text()).toBe(200);
  const interactionId = (await submit.json()).id;
  const api = "/api/v1/agents/me/document-reviews/" + interactionId;
  const reviewing = await startRun(ctx, company.id, agent.id, task.id);
  const key = boundAgent(agent.apiKey.token, reviewing.id);
  const review = await ctx.request("GET", api, undefined, key);
  expect(review.status, await review.clone().text()).toBe(200);
  const { reviewerRevisionId, annotations, body } = await review.json();
  expect(body).toBe(input.body);
  const annotationId = annotations[0].id;
  const reply = (revision: string) => ctx.request("POST", api + "/responses", {
    annotationId, body: "Added a source and kept the qualifier.", responseKind: "addressed", responseRevisionId: revision,
  }, key);
  expect((await reply(reviewerRevisionId)).status).toBe(400);
  await ctx.services.documents.revise(company.id, doc.id, { body: input.body + " Source supplied.", baseRevisionId: reviewerRevisionId }, { kind: "agent", id: agent.id, runId: reviewing.id });
  const revision = (await ctx.services.documents.get(company.id, doc.id)).currentRevisionId!;
  expect((await reply(revision)).status).toBe(201);
  expect(await ctx.services.annotations.list(company.id, doc.id)).toMatchObject([{ resolvedAt: null,
    comments: [ { body: "Keep this qualifier." }, { responseKind: "addressed", responseRevisionId: revision, author: { kind: "agent", id: agent.id } } ] }]);
  const returned = await ctx.services.interactions.requestFromAgent(company.id, agent.id, task.id, null, {
    title: "Review draft",
  }, { command: { kind: "review", summary: "Source supplied." } }).then(requestedInteraction);
  const nextPath = `/api/v1/companies/${company.id}/interactions/${returned.id}/document-review`;
  const { target } = await (await ctx.request("GET", nextPath)).json();
  expect(target).toMatchObject({ previousBody: input.body, previousReviewerRevisionId: reviewerRevisionId, priorAnnotationIds: [annotationId] });
  const accepted = await ctx.request("POST", nextPath, { submissionId: randomUUID(), outcome: "approve", revisionId: target.revisionId,
    attemptId: target.attemptId, body: target.body, comments: [], acceptedAnnotationIds: [annotationId] });
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  expect((await ctx.services.annotations.list(company.id, doc.id))[0]?.resolvedAt).toBeTruthy();
  const other = await createTask(ctx, company.id, { title: "Other assignment", assignee: { kind: "agent", id: agent.id } });
  const unrelated = boundAgent(agent.apiKey.token, (await startRun(ctx, company.id, agent.id, other.id)).id);
  expect((await ctx.request("GET", api, undefined, unrelated)).status).toBe(404);
});

it("records a text-only change request as a document review and replays it once", async () => {
  const { company, agent, doc, task } = await requested();
  const review = await ctx.services.interactions.requestFromAgent(company.id, agent.id, task.id, null, {
    title: "Check the claim", decisionScope: "direction", subject: { kind: "document", documentId: doc.id, title: doc.title, body: "A claim.", previousBody: null },
  }, { draft: { deliveryKey: randomUUID(), subject: "Claim", body: "Check the source." } }).then(requestedInteraction);
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${review.requestThreadId}`;
  const { currentAttemptId } = await (await ctx.request("GET", path)).json();
  const input = { expectedAttemptId: currentAttemptId, intent: "request_changes", deliveryKey: randomUUID(), body: "Add the research citation." };
  const [first, retry] = await Promise.all([ctx.request("POST", path + "/reply", input), ctx.request("POST", path + "/reply", input)]);
  expect(first.status, await first.clone().text()).toBe(200);
  expect(await retry.json()).toEqual(await first.json());
  expect(await ctx.db.select().from(documentReviewSubmissions).where(eq(documentReviewSubmissions.interactionId, review.id))).toMatchObject([
    { outcome: "request_revision", note: input.body, originalRevisionId: doc.currentRevisionId, reviewerRevisionId: doc.currentRevisionId },
  ]);
  expect(await ctx.services.annotations.list(company.id, doc.id)).toEqual([]);
});

it.each([
  ["publish-long-form-content", "Content team", "Article proposal"],
  ["start-from-nothing", "Procurement team", "Vendor assessment"],
])("submits passage-only feedback on a document requested by %s", async (key, name, title) => {
  const { id: companyId } = await createCompany(ctx);
  const install = await ctx.request("POST", `/api/v1/companies/${companyId}/solutions/${key}/instantiate`, { name, want: "Review proposals." });
  expect(install.status, await install.clone().text()).toBe(201);
  const { businessFunctionId, agentIds } = await install.json() as { businessFunctionId: string; agentIds: string[] };
  const agent = { kind: "agent" as const, id: agentIds[0]! };
  const doc = await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "proposal", title, body: "Confirm. Confirm." }, { ...agent, runId: (await startRun(ctx, companyId, agent.id, null)).id });
  const task = await createTask(ctx, companyId, { businessFunctionId, title, requireAcceptance: true, assignee: agent, documentIds: [doc.id] });
  const request = await ctx.services.interactions.requestFromAgent(companyId, agent.id, task.id, null, {
    title,
  }, { command: { kind: "review", summary: title } }).then(requestedInteraction);
  const path = `/api/v1/companies/${companyId}/interactions/${request.id}/document-review`;
  const { target } = await (await ctx.request("GET", path)).json() as { target: { attemptId: string; revisionId: string; body: string } };
  expect(target.attemptId).toBeTruthy();
  const base = { submissionId: randomUUID(), revisionId: target.revisionId, attemptId: target.attemptId, outcome: "request_revision", body: target.body,
    comments: [{ quote: "Confirm.", start: 9, end: 17, prefix: "Confirm. ", suffix: "", source: "original", body: "Give a source for this second statement." }] };
  expect((await ctx.request("POST", path, { ...base, attemptId: randomUUID() })).status).toBe(409);
  const res = await ctx.request("POST", path, base);
  expect(res.status, await res.clone().text()).toBe(200);
  expect(await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.documentId, doc.id))).toHaveLength(1);
  expect(await ctx.services.annotations.list(companyId, doc.id)).toMatchObject([{ revisionNumber: 1, anchor: { start: 9 }, resolvedAt: null }]);
  const [thread] = await ctx.services.annotations.list(companyId, doc.id);
  await ctx.services.documents.revise(companyId, doc.id, { body: "Confirm. Confirm the source.", baseRevisionId: doc.currentRevision.id }, { ...agent, runId: (await startRun(ctx, companyId, agent.id, task.id)).id });
  const [turn] = await ctx.db.select({ threadId: requestThreads.id, handoff: requestThreads.handoff }).from(requestThreads)
    .innerJoin(requestThreadAttempts, eq(requestThreadAttempts.threadId, requestThreads.id)).where(eq(requestThreadAttempts.id, target.attemptId));
  expect(turn?.handoff).toMatchObject({ intent: "request_changes", attemptId: target.attemptId });
  const returned = await ctx.services.interactions.requestFromAgent(companyId, agent.id, task.id, null, {
    title,
  }, { command: { kind: "review", summary: "Added source." }, draft: { threadId: turn!.threadId, deliveryKey: randomUUID(),
    expectedAttemptId: target.attemptId, expectedOwnerMessageId: turn!.handoff!.ownerMessageId, subject: title, body: "Added source.",
    revisionId: (await ctx.services.documents.get(companyId, doc.id)).currentRevisionId! } }).then(requestedInteraction);
  const nextPath = `/api/v1/companies/${companyId}/interactions/${returned.id}/document-review`;
  const { target: next } = await (await ctx.request("GET", nextPath)).json();
  expect(next).toMatchObject({ previousBody: target.body, previousReviewerRevisionId: target.revisionId, priorAnnotationIds: [thread!.id] });
  expect((await ctx.request("POST", nextPath, { ...base, comments: [], submissionId: randomUUID(), outcome: "approve", revisionId: next.revisionId,
    attemptId: next.attemptId, body: next.body, acceptedAnnotationIds: [thread!.id] })).status).toBe(409);
  expect(await (await ctx.request("POST", path, base)).json()).toMatchObject({ status: "change_requested", changesRequested: 1 });
});

it("requires review permission to open or submit an editable target", async () => {
  const { input, path } = await requested();
  const role = vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("viewer");
  try {
    expect((await ctx.request("GET", path)).status).toBe(403);
    expect((await ctx.request("POST", path, input)).status).toBe(403);
  } finally {
    role.mockRestore();
  }
});

it("pins a script approval separately from completion or approval of the rendered work", async () => {
  const { company, task, doc, agent } = await requested();
  const script = await ctx.services.documents.create(company.id, { ownerKind: "task", ownerId: task.id, key: "script", title: "Script", body: "Opening." }, { kind: "agent", id: agent.id, runId: (await startRun(ctx, company.id, agent.id, task.id)).id });
  const approval = await ctx.services.interactions.requestFromAgent(company.id, agent.id, task.id, null, {
    title: "Review the script", decisionScope: "direction", subject: { kind: "document", documentId: script.id, title: script.title, body: "Opening.", previousBody: null },
  }, { draft: { deliveryKey: randomUUID(), subject: "Script approval", body: "Please review the script." } }).then(requestedInteraction);
  const path = `/api/v1/companies/${company.id}/interactions/${approval.id}/document-review`;
  const { target } = await (await ctx.request("GET", path)).json();
  expect(target).toMatchObject({ documentId: script.id, body: "Opening." });
  const result = await ctx.request("POST", path, { submissionId: randomUUID(), outcome: "approve", body: "Opening line.", revisionId: target.revisionId, attemptId: target.attemptId, comments: [] });
  expect(result.status, await result.clone().text()).toBe(200);
  expect((await ctx.services.documents.get(company.id, script.id)).currentRevision.body).toBe("Opening line.");
  expect((await ctx.services.documents.get(company.id, doc.id)).currentRevision.body).toBe("A claim.");
  expect((await ctx.services.tasks.getPlain(company.id, task.id)).status).not.toBe("done");
});

it("opens an older explicit document snapshot only while its original revision is current", async () => {
  const { company, doc, path, input } = await requested();
  const id = path.split("/").at(-2)!;
  await ctx.db.update(taskInteractions).set({ payload: { title: "Read the draft", subject: {
    kind: "document", documentId: doc.id, title: doc.title, body: "A claim.", previousBody: null,
  } } }).where(eq(taskInteractions.id, id));
  expect(await (await ctx.request("GET", path)).json()).toMatchObject({ target: { documentId: doc.id, revisionId: input.revisionId } });
  await ctx.services.documents.revise(company.id, doc.id, { body: "A different claim." }, { kind: "user", id: ctx.operator.id });
  await ctx.services.documents.revise(company.id, doc.id, { body: "A claim." }, { kind: "user", id: ctx.operator.id });
  expect(await (await ctx.request("GET", path)).json()).toEqual({ target: null });
  expect((await ctx.request("POST", path, input)).status).toBe(409);
});

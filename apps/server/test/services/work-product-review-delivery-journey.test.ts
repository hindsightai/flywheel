import { createHash } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { agentWakeupRequests, businessFunctions, deliverableTypes, documentAnnotations, newId, pipelineStages, requestReviewObligations, taskInteractions,
  toolCatalogEntries, workProductEvidence } from "@hindsightai/db";
import { RUN_ID_HEADER } from "../../src/auth/current-actor";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { aCatalog, aProfile, aWorkProduct, aWrittenTask, createCompany, finishRun, stagesForType, startRun } from "../support/fixtures";
import { leadOfInstall } from "../support/open-the-plan";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { runtime: "manual" }); });
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

async function ok(response: Promise<Response> | Response, status = 200) {
  const res = await response;
  expect(res.status, await res.clone().text()).toBe(status);
  return res.json();
}

it.each([
  { entry: "publish-long-form-content", title: "Quarterly article", destination: "Company site", account: "editorial" },
  { entry: "start-from-nothing", title: "Client report", destination: "Client portal", account: "client-74" },
])("edits, reviews and uploads one private draft for $title", async ({ entry, title, destination, account }) => {
  const { id: companyId } = await createCompany(ctx);
  const by = { kind: "user" as const, id: ctx.operator.id };
  const made = await ctx.services.solutions.instantiate(companyId, entry, {
    name: title, variables: {}, want: "Prepare a private draft and send the owner its verified link.", harness: { kind: "fake", model: null },
  }, by);
  const lead = await leadOfInstall(ctx, companyId, made);
  const fn = made.businessFunctionId;
  const catalog = entry === "publish-long-form-content";
  const [type] = catalog
    ? await ctx.db.select().from(deliverableTypes).where(and(eq(deliverableTypes.businessFunctionId, fn), eq(deliverableTypes.key, "long-form-piece")))
    : await ctx.db.insert(deliverableTypes).values({ id: newId(), companyId, businessFunctionId: fn, key: "report", label: title }).returning();
  if (!type) throw new Error("Missing declared deliverable type");
  if (!type.pipelineId) await stagesForType(ctx, companyId, type.id, [
    { key: "prepare", ownerAgentId: lead.lead }, { key: "deliver", ownerAgentId: lead.lead },
  ]);
  const [configured] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.id, type.id));
  const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, configured!.pipelineId!)).orderBy(asc(pipelineStages.position));
  const initial = stages[0]!, delivery = stages.at(-1)!;
  // The accepted workflow sends this commission directly from preparation to its draft destination.
  await ctx.services.pipelines.putTransitions(companyId, configured!.pipelineId!, [{ fromStageId: initial.id, toStageId: delivery.id }]);
  await ctx.db.update(pipelineStages).set({ ownerAgentId: lead.lead }).where(eq(pipelineStages.id, delivery.id));
  const tools = await aCatalog(ctx, ["save_draft", "publish"], { companyId, grantTo: "organization", applicationKey: "destination" });
  const save = tools.entries.save_draft!, publish = tools.entries.publish!;
  await ctx.db.update(toolCatalogEntries).set({ riskLevel: "write" }).where(eq(toolCatalogEntries.connectionId, tools.connection.id));
  await aProfile(ctx, companyId, { key: "destination-access", name: "Destination access", defaultAction: "allow" }, { bindTo: lead.lead });
  await ctx.services.trust.patch(companyId, lead.lead, { extraClaims: ["tools:read", "tools:use"] });
  const key = catalog ? "publication-confirmation" : "draft-receipt";
  await ctx.db.transaction(tx => installEvidencePolicy(tx, { companyId, businessFunctionId: fn, typeId: type.id, stageId: delivery.id,
    key, expectedVersion: catalog ? 1 : 0, reason: "The owner asked for a private draft.",
    definition: { delivery: { operation: "upload_draft", destination, account }, reporter: "connector", requireApproval: true,
      fields: [{ name: "object", kind: "text" }, { name: "state", kind: "text" }], identityFields: ["object"], acceptedValues: { state: "draft" },
      deliveryTool: { connectionId: tools.connection.id, name: save.name, bodyArgument: "body", accountArgument: "account", destinationArgument: "site" } } }));
  await ok(lead.writePlan(await lead.fitted()));
  const plan = await ok(lead.requestApproval(), 201);
  await ctx.services.interactions.accept(companyId, plan.id, {}, by);
  const [accepted] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, fn));
  expect(accepted!.planDeliveryScopes).toContainEqual(expect.objectContaining({ operation: "upload_draft", destination, account, method: "connector" }));
  await finishRun(ctx, lead.runId);

  const work = await aWorkProduct(ctx, companyId, { functionId: fn, typeId: type.id, title, fields: catalog ? { title, topic: "Delivery dates", format: "Article" } : {} });
  const workProductId = work.workProduct.id, taskId = work.task!.id;
  const detail = () => ctx.services.workProducts.get(companyId, workProductId);
  const run = () => startRun(ctx, companyId, lead.lead, taskId);
  let active = await run();
  const auth = () => ({ ...lead.auth, [RUN_ID_HEADER]: active.id });
  const write = (body: string, baseRevisionId: string | null) => ctx.request("PUT", "/api/v1/agents/me/deliverable",
    { body, baseRevisionId, operationId: newId(), note: "Updated delivery date." }, auth());
  const monday = "Delivery is Monday.", friday = "Delivery is Friday.";
  const original = await ok(write(monday, null));
  const nextTask = await aWrittenTask(ctx, companyId, workProductId, delivery.key);
  const gates = () => ctx.db.select().from(requestReviewObligations).where(eq(requestReviewObligations.workProductId, workProductId));
  const ask = async (revisionId: string, turn?: { threadId: string; expectedAttemptId: string; expectedOwnerMessageId: string }) => {
    const response = await ok(ctx.request("POST", `/api/v1/agents/me/tasks/${taskId}/request-review`, {
      scope: { kind: "product_checkpoint", workProductId, stageId: initial.id }, summary: "Verify the delivery date.",
      draft: { ...turn, subject: "Approve the private draft", body: "Check the date before uploading.", revisionId, deliveryKey: newId() },
    }, auth()));
    const [gate] = await gates();
    expect(gate?.threadId).toBe(response.requestThreadId);
    const path = `/api/v1/companies/${companyId}/interactions/${gate!.interactionId}/document-review`;
    const { target } = await ok(ctx.request("GET", path));
    expect(target.revisionId).toBe(revisionId);
    const [interaction] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, gate!.interactionId));
    expect(interaction!.payload.effect).toMatchObject({ kind: "send_out", scope: { operation: "upload_draft", destination, account } });
    return { path, target, thread: gate!.threadId };
  };

  const inbox = (threadId: string) => ok(ctx.request("GET", `/api/v1/companies/${companyId}/mailbox/conversations/${threadId}`));
  const first = await ask(original.currentRevisionId);
  expect(await inbox(first.thread)).toMatchObject({ hasOpenAttempt: true });
  const submission = await ok(ctx.request("POST", first.path, { submissionId: newId(), attemptId: first.target.attemptId,
    revisionId: first.target.revisionId, outcome: "request_revision", body: friday, comments: [
      { source: "draft", quote: "Friday", start: 12, end: 18, prefix: "Delivery is ", suffix: ".", body: "Use the agreed date." },
    ] }));
  const annotationId = submission.result.documentReview.annotationIds[0];
  expect(await ctx.db.select().from(documentAnnotations).where(eq(documentAnnotations.id, annotationId))).toHaveLength(1);
  expect((await write(monday + " Chart attached.", original.currentRevisionId)).status).toBe(409);
  expect((await detail()).deliverable).toMatchObject({ body: friday, revisions: [expect.objectContaining({ number: 2 }), expect.objectContaining({ number: 1 })] });
  expect((await gates()).map(g => g.status)).toEqual(["revising"]);
  expect((await detail()).flags.revising).toBe(true);
  const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId));
  expect(wakes).toContainEqual(expect.objectContaining({ agentId: lead.lead, payload: expect.objectContaining({ sentBack: expect.objectContaining({
    documentReview: expect.objectContaining({ reviewerRevisionId: submission.result.documentReview.reviewerRevisionId }),
  }) }) }));

  await finishRun(ctx, active.id);
  active = await run();
  const correctedBody = friday + " Chart attached.";
  const corrected = await ok(write(correctedBody, submission.result.documentReview.reviewerRevisionId));
  const [receipt] = (await inbox(first.thread)).messages.filter((message: { receipt?: { reviewSubmissionId?: string } }) =>
    message.receipt?.reviewSubmissionId === submission.result.documentReview.submissionId);
  const second = await ask(corrected.currentRevisionId, { threadId: first.thread, expectedAttemptId: first.target.attemptId, expectedOwnerMessageId: receipt.id });
  expect(second.thread).toBe(first.thread);
  expect(second.target.priorAnnotationIds).toContain(annotationId);
  expect(second.target.attemptId).not.toBe(first.target.attemptId);
  expect(ctx.fakeMcp.calls).toHaveLength(0);
  await ok(ctx.request("POST", second.path, { submissionId: newId(), revisionId: corrected.currentRevisionId,
    attemptId: second.target.attemptId, outcome: "approve", body: correctedBody, comments: [] }));
  expect((await gates()).map(g => g.status)).toEqual(["approved"]);
  expect((await detail()).flags.revising).toBeFalsy();
  expect(await inbox(second.thread)).toMatchObject({ hasOpenAttempt: false });
  expect(await detail()).toMatchObject({ stage: { id: delivery.id }, deliverable: { body: correctedBody },
    outcome: { status: "authorized", delivery: { actor: "stage_owner", operation: "upload_draft" } } });
  await finishRun(ctx, active.id);

  // The invocation originates in a conversation and resolves to the stage assignment.
  const chat = await ok(ctx.request("POST", `/api/v1/companies/${companyId}/mailbox/threads`, {
    agentId: lead.lead, subject: "Where is the private draft?", body: "Upload the revision I approved.", deliveryKey: newId(),
  }));
  active = await startRun(ctx, companyId, lead.lead, chat.id);
  const remote = "https://destination.example/drafts/21";
  ctx.fakeMcp.answer("save_draft", { structuredContent: { remoteReference: remote, account, destination,
    operation: "upload_draft", contentSha256: createHash("sha256").update(correctedBody).digest("hex"), values: { object: "21", state: "draft" } } });
  const call = (name: string) => ctx.request("POST", `/api/v1/agents/me/tools/${name}/call`, { arguments: {}, deliveryWorkProductId: workProductId }, auth());
  const attempt = await ok(call(save.name));
  expect(attempt, JSON.stringify(attempt)).toMatchObject({ status: "ok" });
  await ok(call(save.name));
  expect(ctx.fakeMcp.calls.map(c => [c.name, c.args])).toEqual([["save_draft", { body: correctedBody, account, site: destination }]]);
  expect((await detail()).outcome).toMatchObject({ status: "draft_uploaded", externalReference: remote });
  expect(await ctx.db.select().from(workProductEvidence).where(eq(workProductEvidence.workProductId, workProductId)))
    .toMatchObject([{ revisionId: corrected.currentRevisionId, taskId: nextTask.id, actorId: lead.lead, observedUrl: remote }]);
  expect((await ctx.services.workProducts.list(companyId, { published: true, limit: 10 })).items).toHaveLength(0);
  const release = await call(publish.name);
  expect(await release.json()).toMatchObject({ status: "denied" });
  expect(ctx.fakeMcp.calls).toHaveLength(1);
}, 60_000);

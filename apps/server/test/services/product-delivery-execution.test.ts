import { newId, tasks, deliverableTypes } from "@hindsightai/db";
import { deliveryAuthorization } from "../../src/services/rule-holds";
import { claimDeliveryCall } from "../../src/services/delivery-calls";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();

it("rejects an unbound conversation delivery before dispatch", async () => {
  await expect(t.ctx.db.transaction(tx => claimDeliveryCall(tx, {
    companyId: t.companyId, taskId: null, connectionId: newId(), invocationId: newId(), name: "provider__publish",
  }, {}, undefined, true))).rejects.toThrow(/product/i);
});

import { createHash } from "node:crypto";
import { and, eq, isNotNull } from "drizzle-orm";
import { artifacts, assets, connectionGrants, browserSessions, browserIdentities, browserSettings, businessFunctions, documentRevisions, documents, pipelineStages,
  toolCatalogEntries, toolConnections, toolInvocations, workProducts } from "@hindsightai/db";
import { aConnection, aProfile, startRun, createTask } from "../support/fixtures";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { requiresScopedDeliveryReceipt, deliveryScopeForProduct, resolvePlanDelivery, assertDeliveryMaterial } from "../../src/services/delivery-scope";
import { resolveDeliveryExecutionTask, verifyDeliveryResult } from "../../src/services/delivery-calls";
import { browserDelivery } from "../../src/services/browser-delivery";

async function setup(minimumEmbeddedAssets?: number, browserOnly = false) {
  const { db } = t.ctx;
  const { companyId } = t;
  const [fn] = await db.select().from(businessFunctions).where(eq(businessFunctions.id, t.functionId));
  const { connection } = await aConnection(t.ctx, { companyId });
  const name = "portal__save_draft";
  await db.insert(toolCatalogEntries).values({ id: newId(), companyId, connectionId: connection.id, name, toolName: "save_draft", riskLevel: "write", versionHash: "v1" });
  await t.stagesFor(t.articleTypeId, "client-report", [{ key: "deliver", ownerAgentId: t.writer.id }], []);
  const { workProduct: work, openedTask } = await t.anArticle("Quarterly report");
  const taskId = openedTask!.id;
  await db.update(pipelineStages).set({ isTerminal: true }).where(eq(pipelineStages.id, work.stageId!));
  const identityId = newId();
  const origin = "https://reports.example.com";
  await db.insert(browserIdentities).values({ id: identityId, companyId, teamId: fn!.teamId, connectionId: connection.id,
    origins: [origin], name: "Portal account", checkUrl: origin, status: "signed_in", hasState: true,
    device: { userAgent: "browser", width: 1280, height: 720, timezone: "UTC", locale: "en" } });
  await db.insert(browserSettings).values({ companyId, connectionId: connection.id, allowedProfileIds: [identityId] });
  if (browserOnly) {
    await db.update(toolCatalogEntries).set({ status: "disabled" }).where(eq(toolCatalogEntries.name, name));
    await db.update(toolConnections).set({ config: { url: "flywheel://browser" } }).where(eq(toolConnections.id, connection.id));
  }
  const form = { identityId, formUrl: origin + "/new", lookupUrl: origin + "/find", bodyField: "Report body", ...(browserOnly ? { recordIdField: "term" } : { operationKeyField: "Reference" }),
    evidenceFields: { state: "statusMarker" as const, object: "remoteId" as const },
    submitButton: "Save draft", accountSelector: "#account", statusSelector: "#status", savedBodySelector: "#report", savedKeySelector: "#reference", receiptPathPrefix: "/drafts/", accountMarker: "Client account 74", statusMarker: "Saved draft" };
  const definition = {
    delivery: { operation: "upload_draft" as const, ...(minimumEmbeddedAssets ? { minimumEmbeddedAssets } : {}), destination: origin, account: "account-74", browser: form },
    deliveryTool: { connectionId: connection.id, name, bodyArgument: "body", operationKeyArgument: "requestKey", accountArgument: "account",
      destinationArgument: "site", lookupTool: "portal__find_draft" },
    reporter: "connector" as const, requireApproval: false, fields: [{ name: "state", kind: "text" as const }, { name: "object", kind: "text" as const }],
    acceptedValues: { state: browserOnly ? "Saved draft" : "draft" }, identityFields: ["object"],
  };
  const { policyId } = await installEvidencePolicy(db, { companyId, businessFunctionId: t.functionId, typeId: t.articleTypeId, stageId: work.stageId!,
    expectedVersion: 0, reason: "Upload assigned client reports as drafts.", key: "portal-receipt", definition });
  const planRevisionId = newId();
  const scopes = await resolvePlanDelivery(db, fn!, planRevisionId);
  await db.update(businessFunctions).set({ planDeliveryScopes: scopes, planAcceptedRevisionId: planRevisionId }).where(eq(businessFunctions.id, t.functionId));
  const revisionId = newId();
  const documentId = newId();
  const body = "Delivery is Friday.";
  await db.insert(documents).values({ id: documentId, companyId, ownerKind: "work_product", ownerId: work.id, key: "deliverable", title: "Client report" });
  await db.insert(documentRevisions).values({ id: revisionId, companyId, documentId, revisionNumber: 1, body });
  await db.update(documents).set({ currentRevisionId: revisionId }).where(eq(documents.id, documentId));
  const [product] = await db.update(workProducts).set({ finalPolicyId: policyId, ...(browserOnly ? { fields: { term: "client-report-17" } } : {}) }).where(eq(workProducts.id, work.id)).returning();
  async function target() {
    const invocationId = newId();
    await db.insert(toolInvocations).values({ id: invocationId, companyId, agentId: t.writer.id, taskId, connectionId: connection.id, toolName: name, argumentsHash: "same" });
    return { companyId, taskId, agentId: t.writer.id, connectionId: connection.id, invocationId, name };
  }
  return { db, fn: fn!, work: product!, body, taskId, name, revisionId, scopes, target, identityId, connection, form, definition, policyId };
}

it("resolves a planless destination but requires independent authorization", async () => {
  const f = await setup();
  await f.db.update(businessFunctions).set({
    optionalPlanning: true, planAcceptedAt: null, planAcceptedRevisionId: null, planDeliveryScopes: [],
  }).where(eq(businessFunctions.id, f.fn.id));
  const scope = await deliveryScopeForProduct(f.db, f.work);
  expect(scope).toMatchObject({ planRevisionId: null, policyId: f.policyId });
  expect(await requiresScopedDeliveryReceipt(f.db, f.work, scope!)).toBe(true);
  await expect(f.db.transaction(tx => deliveryAuthorization(tx, f.work)))
    .rejects.toThrow("Approve this revision, operation and destination before delivery.");
});

it("claims one remote write across concurrent starts and two recoveries after a lost acknowledgement", async () => {
  const f = await setup();
  expect(await resolveDeliveryExecutionTask(f.db, t.companyId, t.writer.id, f.work.id)).toBe(f.taskId);
  await expect(resolveDeliveryExecutionTask(f.db, t.companyId, t.editor.id, f.work.id)).rejects.toThrow(/assigned/);
  const call = async () => {
    const target = await f.target();
    return f.db.transaction(tx => claimDeliveryCall(tx, target, {}));
  };
  let writes = 0;
  const claims = await Promise.all([call(), call()]);
  await f.db.update(deliverableTypes).set({ resultAfterHours: 24 }).where(eq(deliverableTypes.id, t.articleTypeId));
  await f.db.update(businessFunctions).set({ leadAgentId: t.editor.id }).where(eq(businessFunctions.id, t.functionId));
  const first = claims.find(c => c?.dispatch);
  expect(claims.filter(c => c?.dispatch)).toHaveLength(1);
  if (!first?.dispatch || !first.proof) throw new Error("No scoped claim");
  const sent = first.outgoing;
  expect(sent).toEqual({ body: f.body, site: f.definition.delivery.destination, account: "account-74", requestKey: first.proof.key });
  const remote = { remoteReference: "draft/" + ++writes, account: sent.account, destination: sent.site, operationKey: sent.requestKey,
    operation: "upload_draft", contentSha256: createHash("sha256").update(f.body).digest("hex"), values: { object: "draft/1", state: "draft" } };
  // The first worker died here. Only the destination has this response.
  for (const n of [0, 1]) {
    const retry = await call();
    if (!retry || retry.dispatch || !retry.proof) throw new Error("A second dispatch escaped");
    expect(retry.reconciled).toBe(n === 1);
    const proof = retry.proof;
    expect(await f.db.transaction(tx => verifyDeliveryResult(tx, t.ctx.services.stageMoves.applyOutcomeWithin, proof, { ...remote, account: "another" }, true))).toBe(false);
    expect(await f.db.transaction(tx => verifyDeliveryResult(tx, t.ctx.services.stageMoves.applyOutcomeWithin, proof, { ...remote, operationKey: undefined }, true))).toBe(false);
    expect(await f.db.transaction(tx => verifyDeliveryResult(tx, t.ctx.services.stageMoves.applyOutcomeWithin, proof, remote, true))).toBe(true);
  }
  expect(writes).toBe(1);
  const records = await f.db.select().from(toolInvocations).where(and(eq(toolInvocations.deliveryWorkProductId, f.work.id), isNotNull(toolInvocations.deliveryVerification)));
  expect(records).toHaveLength(1);
  expect((await t.ctx.services.workProducts.get(t.companyId, f.work.id)).outcome?.status).toBe("draft_uploaded");
  const outcome = (await t.ctx.services.workProducts.get(t.companyId, f.work.id)).outcome!;
  expect(outcome.completedAt).toBeTruthy();
  expect(await f.db.select().from(tasks).where(eq(tasks.resultOfWorkProductId, f.work.id))).toHaveLength(1);
  const outside = await f.target();
  await expect(f.db.transaction(tx => claimDeliveryCall(tx, { ...outside, name: "portal__publish" }, {}, undefined, true))).rejects.toThrow(/outside/);
});

it("discovers connector, browser, expired login and missing access without an external write", async () => {
  const f = await setup();
  const scope = () => deliveryScopeForProduct(f.db, f.work);
  expect(f.scopes).toEqual([expect.objectContaining({ method: "connector", actor: "stage_owner", operation: "upload_draft" })]);
  await f.db.update(toolConnections).set({ config: { url: "flywheel://browser" } }).where(eq(toolConnections.id, f.connection.id));
  await f.db.update(toolCatalogEntries).set({ status: "disabled" }).where(eq(toolCatalogEntries.name, f.name));
  expect(await scope()).toMatchObject({ method: "browser", identityId: f.identityId });
  await f.db.update(browserIdentities).set({ status: "needs_sign_in" }).where(eq(browserIdentities.id, f.identityId));
  expect(await scope()).toMatchObject({ method: "blocked", blocker: expect.stringMatching(/sign in/i), actor: "stage_owner" });
  await f.db.update(toolConnections).set({ enabled: false }).where(eq(toolConnections.id, f.connection.id));
  expect(await scope()).toMatchObject({ method: "blocked", blocker: expect.stringMatching(/No enabled/) });
  expect(await f.db.select().from(toolInvocations).where(eq(toolInvocations.companyId, t.companyId))).toHaveLength(0);
});

it("reconciles a browser draft by account, stable identity and saved content without submitting twice", async () => {
  const f = await setup();
  const scope = f.scopes[0]!;
  const input = { form: f.form, scope, sessionId: newId(), identityId: f.identityId, body: f.body, operationKey: "stable-key" };
  let writes = 0, account = f.form.accountMarker, content = "", key = "";
  const snapshot = (url: string) => ({ url, title: "Same title", tree: '- textbox "Report body" [ref=e1]\n- textbox "Reference" [ref=e2]\n- button "Save draft" [ref=e3]' });
  const remoteUrl = scope.destination + "/drafts/report-17";
  const fake = {
    navigate: async (url: string) => snapshot(url.startsWith(f.form.lookupUrl) ? remoteUrl : url),
    type: async (value: string, options?: { ref?: string | undefined }) => { if (options?.ref === "e1") content = value; else key = value; return snapshot(f.form.formUrl); },
    click: async () => { writes++; return snapshot(remoteUrl); },
    readField: async (selector: string) => ({ "#account": account, "#status": f.form.statusMarker, "#reference": key, "#report": content })[selector] ?? null,
  };
  await browserDelivery(fake, input, false);
  account = "Another account";
  expect(await browserDelivery(fake, input, true)).toBeNull();
  account = f.form.accountMarker;
  for (let n = 0; n < 2; n++) expect(await browserDelivery(fake, input, true)).toMatchObject({ remoteReference: remoteUrl, operationKey: key });
  const noKey = { ...f.form, operationKeyField: undefined };
  expect(await browserDelivery(fake, { ...input, form: noKey }, true)).toBeNull();
  expect(await browserDelivery(fake, { ...input, form: noKey, knownRemoteUrl: remoteUrl }, true)).toMatchObject({ remoteReference: remoteUrl });
  expect(writes).toBe(1);
});

it("counts distinct product assets actually embedded in the selected revision", async () => {
  const f = await setup(4);
  const ids: string[] = [];
  for (let n = 0; n < 4; n++) {
    const id = newId();
    ids.push(id);
    await f.db.insert(assets).values({ id, companyId: t.companyId, objectKey: id, contentType: "image/png", byteSize: 10, sha256: id });
    await f.db.insert(artifacts).values({ id: newId(), companyId: t.companyId, kind: "image", title: "Chart", assetId: id, workProductId: f.work.id });
  }
  const assert = () => assertDeliveryMaterial(f.db, f.work, f.revisionId, f.scopes[0]!);
  await expect(assert()).rejects.toThrow(/Found 0/);
  const embedded = ids.map(id => `![diagram](/api/v1/assets/${id}/content)`).join("\n");
  const body = async (text: string) => f.db.update(documentRevisions).set({ body: text }).where(eq(documentRevisions.id, f.revisionId));
  await body("~~~markdown\n" + embedded + "\n~~~\n![placeholder](chart.png)");
  await expect(assert()).rejects.toThrow(/Found 0/);
  await body(embedded);
  await expect(assert()).resolves.toBeUndefined();
});

it("reconciles a conversation call through the configured read-only tool without reissuing the write", async () => {
  const f = await setup();
  const companyId = t.companyId;
  await f.db.insert(toolCatalogEntries).values({ id: newId(), companyId, connectionId: f.connection.id,
    name: "portal__find_draft", toolName: "find_draft", riskLevel: "read", versionHash: "v1" });
  await f.db.insert(connectionGrants).values({ id: newId(), companyId, connectionId: f.connection.id, kind: "agent", agentId: t.writer.id, status: "active" });
  await aProfile(t.ctx, companyId, { key: "delivery", name: "Delivery", defaultAction: "allow" }, { bindTo: t.writer.id });
  for (const toolName of ["find_draft", "save_draft"]) await t.ctx.services.toolPermissions.setPermission(f.db, {
    companyId, businessFunctionId: t.functionId, connectionId: f.connection.id, toolName, permission: "allow",
    setBy: { kind: "person", id: t.ctx.operator.id } });
  const conversation = await createTask(t.ctx, companyId, { title: "Upload the agreed report", assignee: { kind: "agent", id: t.writer.id } });
  const run = await startRun(t.ctx, companyId, t.writer.id, conversation.id);
  const call = () => t.ctx.services.toolInvocations.invoke({ companyId, runId: run.id, taskId: conversation.id, agentId: t.writer.id,
    deliveryWorkProductId: f.work.id, name: f.name, arguments: {} });
  t.ctx.fakeMcp.fail("save_draft", new Error("Response lost after saving"));
  const first = await call();
  expect(first.status, first.message).toBe("failed");
  const writes = () => t.ctx.fakeMcp.calls.filter(c => c.name === "save_draft");
  expect(writes()).toHaveLength(1);
  const operationKey = writes()[0]!.args.requestKey;
  t.ctx.fakeMcp.answer("find_draft", { structuredContent: {
    operationKey, remoteReference: "report-1", contentSha256: createHash("sha256").update(f.body).digest("hex"),
    operation: "upload_draft", account: f.definition.delivery.account, destination: f.definition.delivery.destination,
    values: { state: "draft", object: "report-1" },
  } });
  for (let n = 0; n < 2; n++) {
    const retry = await call();
    expect(retry.status, retry.message).toBe("ok");
  }
  expect(writes()).toHaveLength(1);
  expect(t.ctx.fakeMcp.calls.filter(c => c.name === "find_draft")).toHaveLength(1);
});

it("requires fresh authority when a configured policy replaces the accepted account or destination", async () => {
  const f = await setup();
  const { policyId } = await installEvidencePolicy(f.db, { companyId: t.companyId, businessFunctionId: t.functionId,
    typeId: t.articleTypeId, stageId: f.work.stageId!, expectedVersion: 1, key: "portal-receipt",
    reason: "Move this report to a different client account.", migrateWorkProductIds: [f.work.id],
    definition: { ...f.definition, delivery: { ...f.definition.delivery, account: "account-98", destination: "https://other.example.com" } } });
  const target = await f.target();
  await expect(f.db.transaction(tx => claimDeliveryCall(tx, target, {}))).rejects.toThrow(/Approve this revision, operation and destination/);
  const rows = await f.db.select().from(toolInvocations).where(eq(toolInvocations.deliveryWorkProductId, f.work.id));
  expect(rows).toHaveLength(0);
  expect(policyId).not.toBe(f.policyId);
});

it("restores a missing execution task only for the authorized stage owner", async () => {
  const f = await setup();
  const { tasks } = await import("@hindsightai/db");
  await f.db.update(workProducts).set({ approvedRevisionId: f.revisionId, deliveryAuthorization: {
    scope: f.scopes[0]!, kind: "policy", revisionId: f.revisionId, ruleId: null, interactionId: null,
  } }).where(eq(workProducts.id, f.work.id));
  await f.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, f.taskId));
  const resolve = (agentId: string) => f.db.transaction(tx => resolveDeliveryExecutionTask(tx, t.companyId, agentId, f.work.id, { tasks: t.ctx.services.tasks, name: f.name }));
  await expect(resolve(t.editor.id)).rejects.toThrow(/assigned/);
  const [a,b] = await Promise.all([resolve(t.writer.id), resolve(t.writer.id)]);
  expect(a).toBe(b);
  expect(a).not.toBe(f.taskId);
});

it("reopens the original browser record after a lost reply without a provider key", async () => {
  const f = await setup(undefined, true);
  expect(f.scopes[0]).toMatchObject({ method: "browser", identityId: f.identityId });
  const sessionId = newId();
  await f.db.insert(browserSessions).values({ id: sessionId, companyId: t.companyId, taskId: f.taskId, agentId: t.writer.id,
    connectionId: f.connection.id, identityId: f.identityId, teamId: f.fn.teamId, provider: "self_hosted", status: "running" });
  const call = async () => {
    const target = await f.target();
    return f.db.transaction(tx => claimDeliveryCall(tx, { ...target, name: "browser__browser_deliver_revision", upstreamToolName: "browser_deliver_revision" }, { sessionId }));
  };
  const first = await call();
  if (!first?.dispatch || !first.browserDelivery) throw new Error("The browser did not claim this delivery.");
  const remoteUrl = first.browserDelivery.knownRemoteUrl!;
  let writes = 0, body = "";
  const page = (url: string) => ({ url, title: "Client report", tree: '- textbox "Report body" [ref=e1]\n- button "Save draft" [ref=e2]' });
  const browser = {
    navigate: async (url: string) => page(url),
    type: async (value: string) => { body = value; return page(f.form.formUrl); },
    click: async () => { writes++; return page(remoteUrl); },
    readField: async (selector: string) => ({ "#account": f.form.accountMarker, "#status": f.form.statusMarker, "#report": body })[selector] ?? null,
  };
  await browserDelivery(browser, first.browserDelivery, false); // worker stops before writing the receipt
  for (const alreadyVerified of [false, true]) {
    const retry = await call();
    if (!retry || retry.dispatch || !retry.browserDelivery || !retry.proof) throw new Error("A retry attempted to send again");
    expect(retry.reconciled).toBe(alreadyVerified);
    const result = await browserDelivery(browser, retry.browserDelivery, true);
    const proof = retry.proof;
    expect(await f.db.transaction(tx => verifyDeliveryResult(tx, t.ctx.services.stageMoves.applyOutcomeWithin, proof, result, true))).toBe(true);
  }
  expect(writes).toBe(1);
  expect((await t.ctx.services.workProducts.get(t.companyId, f.work.id)).outcome).toMatchObject({ status: "draft_uploaded", externalReference: remoteUrl });
});

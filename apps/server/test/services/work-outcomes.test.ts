import { boundAgent, startRun } from "../support/fixtures";
import { counterFor, publicationDates } from "../../src/repos/facts";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { manualPublicationEvidence } from "@hindsightai/shared";
import { eq } from "drizzle-orm";
import { deliverableTypes, newId, toolInvocations, workProducts } from "@hindsightai/db";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();

it("keeps an article's reported handoff out of verified publication results", async () => {
  await t.articleStages();
  await t.ctx.db.update(deliverableTypes).set({ completedBy: "publish" }).where(eq(deliverableTypes.id, t.articleTypeId));
  const { workProduct } = await t.anArticle();
  const at = new Date();
  await t.ctx.db.update(workProducts).set({ sentOutAt: at }).where(eq(workProducts.id, workProduct.id));
  const detail = await t.ctx.services.workProducts.get(t.companyId, workProduct.id);
  expect(detail.outcome).toMatchObject({ status: "unverified", handedOverAt: null, completedAt: null, canConfirmPublication: false });
  const feed = await t.ctx.services.workProducts.list(t.companyId, { published: true, limit: 20 });
  expect(feed.items).toEqual([]);
});

it.each(["completed transfer task", "sealed copy"])("confirms a custom team's handed-over revision once after a %s", async handoff => {
  const stages = await t.stagesFor(t.articleTypeId, "release", [{ key: "prepare" }, { key: "transfer", isTerminal: true, ownerAgentId: handoff === "sealed copy" ? t.editor.id : null }], [["prepare", "transfer"]]);
  await t.ctx.db.transaction(tx => installEvidencePolicy(tx, {
    companyId: t.companyId, businessFunctionId: t.functionId,
    typeId: t.articleTypeId, stageId: stages.get("transfer")!, expectedVersion: 0, key: "owner-report",
    definition: manualPublicationEvidence, reason: "The owner posts each release."
  }));
  const { workProduct } = await t.anArticle("Technical update", null);
  const copy = await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
    ownerKind: "work_product", ownerId: workProduct.id, key: "deliverable", title: "Update", body: "Release copy",
  }, t.by(), { baseRevisionId: null }));
  const path = `/api/v1/companies/${t.companyId}/work-products/${workProduct.id}/confirm-publication`;
  const input = { revisionId: copy.row.currentRevisionId!, publishedAt: new Date().toISOString(), externalReference: "https://example.org/updates/12" };
  expect((await t.ctx.request("POST", path, input)).status).toBe(409);
  if (handoff === "sealed copy") await t.aWrittenTask(workProduct.id, stages.get("transfer")!, t.editor.id);
  await t.moveTo(workProduct.id, "transfer");
  if (handoff === "sealed copy") {
    expect((await t.ctx.request("POST", path, input)).status).toBe(409);
    const [task] = await t.tasksOf(workProduct.id);
    const run = await startRun(t.ctx, t.companyId, t.editor.id, task!.id);
    const editor = t.editor as { id: string; apiKey: { token: string } };
    const sent = await t.ctx.request("POST", "/api/v1/agents/me/artifacts",
      { title: "Update", body: "Release copy", workProductId: workProduct.id }, boundAgent(editor.apiKey.token, run.id));
    expect(sent.status, await sent.clone().text()).toBe(201);
  }
  const handed = await t.ctx.services.workProducts.get(t.companyId, workProduct.id);
  expect(handed.outcome).toMatchObject({ status: "handed_over", completedAt: null, canConfirmPublication: true });
  expect((await t.ctx.services.workProducts.list(t.companyId, { library: true, limit: 500 })).items.map(row => row.id)).not.toContain(workProduct.id);
  const publicationRows = async () => {
    const mailbox = await (await t.ctx.request("GET", `/api/v1/companies/${t.companyId}/mailbox`)).json();
    return mailbox.rows.filter((row: { key: string }) => row.key === `publication:${workProduct.id}`);
  };
  expect(await publicationRows()).toMatchObject([{ view: "required", source: { kind: "publication", workProductId: workProduct.id, revisionId: input.revisionId, title: "Update" } }]);
  const role = vi.spyOn(t.ctx.slots.TENANCY, "role").mockResolvedValue("operator");
  try {
    expect(await publicationRows()).toEqual([]);
  } finally {
    role.mockRestore();
  }
  const count = counterFor({ capability: "publications_confirmed" })!;
  expect(await count(t.ctx.db, t.companyId, t.functionId)).toBe(0);
  expect((await t.ctx.services.workProducts.list(t.companyId, { open: true, limit: 1 })).items.map(item => item.id)).toEqual([workProduct.id]);
  expect((await t.ctx.services.workProducts.list(t.companyId, { open: false, limit: 1 })).items).toEqual([]);
  const counts = () => t.ctx.services.teams.workCounts(t.companyId);
  expect(await counts()).toMatchObject({ items: [{ workCount: 1, publishedCount: 0 }] });
  input.publishedAt = new Date().toISOString();
  expect((await t.ctx.request("POST", path, { ...input, revisionId: newId() })).status).toBe(409);
  const first = await t.ctx.request("POST", path, input);
  expect(first.status, await first.clone().text()).toBe(200);
  expect(await publicationRows()).toEqual([]);
  const repeated = await t.ctx.request("POST", path, input);
  expect(repeated.status).toBe(200);
  const result = await repeated.json();
  expect(result.outcome).toMatchObject({
    status: "published", completedAt: input.publishedAt, handedOverAt: handed.outcome!.handedOverAt,
    confirmedBy: t.ctx.operator.id, revisionId: input.revisionId, externalReference: input.externalReference
  });
  expect(result.evidenceHistory).toHaveLength(1);
  expect(await count(t.ctx.db, t.companyId, t.functionId)).toBe(1);
  expect(await counts()).toMatchObject({ items: [{ workCount: 0, publishedCount: 1 }] });
  expect(await publicationDates(t.ctx.db, t.companyId, t.functionId)).toEqual([new Date(input.publishedAt)]);
  expect((await t.ctx.services.workProducts.list(t.companyId, { open: true, limit: 1 })).items).toEqual([]);
  expect((await t.ctx.services.workProducts.list(t.companyId, { open: false, limit: 1 })).items.map(item => item.id)).toEqual([workProduct.id]);
  expect((await t.ctx.services.workProducts.list(t.companyId, { published: true, limit: 1 })).items.map(item => item.id)).toEqual([workProduct.id]);
  expect((await t.ctx.request("POST", path, { ...input, externalReference: "another-target" })).status).toBe(409);
});

it("preserves a signed historical receipt under a custom publication declaration", async () => {
  const stages = await t.stagesFor(t.articleTypeId, "papers", [{ key: "prepare" }, { key: "accepted", isTerminal: true }], [["prepare", "accepted"]]);
  await t.ctx.db.update(deliverableTypes).set({
    workMemoryPolicy: {
      mode: "all", terminals: [
        { stageId: stages.get("accepted")!, outcome: "published", evidence: "approved_summary" },
      ]
    }
  }).where(eq(deliverableTypes.id, t.articleTypeId));
  const { workProduct } = await t.anArticle("Proceedings", null);
  const doc = await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
    ownerKind: "work_product", ownerId: workProduct.id, key: "deliverable", title: "Proceedings", body: "Final paper",
  }, t.by(), { baseRevisionId: null }));
  await t.moveTo(workProduct.id, "accepted");
  const publishedAt = new Date().toISOString();
  await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
    ownerKind: "work_product", ownerId: workProduct.id, key: "publication-receipt", title: "Release receipt",
    body: JSON.stringify({ kind: "publication", workProductId: workProduct.id, revisionId: doc.row.currentRevisionId, publishedAt }),
  }, t.by()));
  const detail = await t.ctx.services.workProducts.get(t.companyId, workProduct.id);
  expect(detail.outcome).toMatchObject({ status: "published", confirmedBy: t.ctx.operator.id, completedAt: publishedAt });
});

it("keeps a completed handoff and a resolved custom case under their own outcomes", async () => {
  await t.stagesFor(t.articleTypeId, "deliver", [{ key: "prepare" }, { key: "transfer", isTerminal: true }], [["prepare", "transfer"]]);
  const { workProduct } = await t.anArticle("Position paper", null);
  await t.moveTo(workProduct.id, "transfer");
  const sent = await t.ctx.services.workProducts.get(t.companyId, workProduct.id);
  expect(sent.outcome).toMatchObject({ status: "handed_over", publicationExpected: false, completedAt: sent.sentOutAt });
  await t.stagesFor(t.ticketTypeId, "case", [{ key: "opened" }, { key: "resolved", isTerminal: true }], [["opened", "resolved"]]);
  const ticket = await t.ctx.services.workProducts.create(t.companyId, { typeId: t.ticketTypeId, functionId: t.functionId, title: "Service restored", fields: {} }, t.by());
  await t.moveTo(ticket.id, "resolved");
  const resolved = await t.ctx.services.workProducts.get(t.companyId, ticket.id);
  expect(resolved.outcome).toMatchObject({ status: "completed", publicationExpected: false, completedAt: resolved.closedAt });
  expect((await t.ctx.services.workProducts.list(t.companyId, { published: true, limit: 10 })).items).toEqual([]);
});

it("projects the scoped draft attempt without counting a public release", async () => {
  await t.articleStages();
  const { workProduct } = await t.anArticle("Client report");
  const doc = await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
    ownerKind: "work_product", ownerId: workProduct.id, key: "deliverable", title: "Report", body: "Ready",
  }, t.by(), { baseRevisionId: null }));
  const revisionId = doc.row.currentRevisionId!;
  const scope = {
    operation: "upload_draft" as const, actor: "stage_owner" as const, method: "browser" as const,
    account: "reports", destination: "Client portal", identityId: newId(), planRevisionId: newId(),
    connectionId: null, policyId: newId(), blocker: null, evidenceType: "remote-draft",
  };
  const grant = { kind: "policy" as const, ruleId: null, interactionId: null, revisionId, scope };
  const read = async () => (await t.ctx.services.workProducts.get(t.companyId, workProduct.id)).outcome;
  await t.ctx.db.update(workProducts).set({ approvedRevisionId: revisionId, deliveryAuthorization: grant }).where(eq(workProducts.id, workProduct.id));
  expect(await read()).toMatchObject({ status: "authorized", externalReference: null, open: true });
  const id = newId();
  await t.ctx.db.insert(toolInvocations).values({ id, companyId: t.companyId, deliveryRevisionId: revisionId,
    agentId: t.editor.id, deliveryScope: scope, deliveryKey: newId(), toolName: "upload", argumentsHash: "test", deliveryWorkProductId: workProduct.id });
  expect(await read()).toMatchObject({ status: "uncertain", completedAt: null, open: true });
  await t.ctx.db.update(workProducts).set({ deliveryAuthorization: { ...grant, blocker: "Sign in again" } }).where(eq(workProducts.id, workProduct.id));
  expect(await read()).toMatchObject({ status: "uncertain", delivery: { blocker: "Sign in again" } });
  const draft = { remoteReference: "https://portal.example/drafts/12", verifiedAt: new Date().toISOString() };
  await t.ctx.db.update(toolInvocations).set({ deliveryVerification: draft, status: "succeeded" }).where(eq(toolInvocations.id, id));
  expect(await read()).toMatchObject({ status: "draft_uploaded", externalReference: draft.remoteReference, completedAt: draft.verifiedAt, open: false });
  expect((await t.ctx.services.workProducts.list(t.companyId, { published: true, limit: 10 })).items).toHaveLength(0);
  await t.ctx.db.update(workProducts).set({ deliveryAuthorization: { ...grant, scope: {
    ...scope, account: "second account", method: "blocked", blocker: "Connect the second account",
  } } }).where(eq(workProducts.id, workProduct.id));
  expect(await read()).toMatchObject({ status: "blocked", delivery: { blocker: "Connect the second account" }, externalReference: null });
});

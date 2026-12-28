import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAgentMcpServer } from "@hindsightai/agent-mcp";
import { eq } from "drizzle-orm";
import { businessFunctions, deliverableTypes, tasks, workProducts, documentRevisions, newId, workProductEvidence } from "@hindsightai/db";
import { manualPublicationEvidence } from "@hindsightai/shared";
import { setUpArticleStages } from "../support/article-stages";
import { boundAgent, createBusinessFunction, createTeam, hireAgent, startRun } from "../support/fixtures";
import { leadMayRecordPublication } from "../../src/services/owner-publication-report";
import { installEvidencePolicy } from "../../src/services/work-evidence";

import * as releases from "../../src/services/github-production-release";

const t = setUpArticleStages();

it.each(["article", "release bulletin", "undated release", "release note", "production", "legacy"])("the lead reconciles the approved %s from the signed inbox turn", async label => {
  let functionId = t.functionId;
  let typeId = t.articleTypeId;
  let editor = t.editor as { id: string; apiKey: { token: string } };
  if (label !== "article") {
    editor = await hireAgent(t.ctx, t.companyId, { name: "Notice lead", title: "Release manager", harness: { kind: "fake", config: {} } });
    const team = await createTeam(t.ctx, t.companyId, { name: "Notices", slug: "notices", agentIds: [editor.id] });
    const custom = await createBusinessFunction(t.ctx, t.companyId, { teamId: team.id, name: "Release notices",
      slug: "release-notices", deliverableTypes: [{ key: "release-bulletin", label, isDeliverable: true, fields: [] }] });
    functionId = custom.id;
    typeId = custom.deliverableTypes[0]!.id;
  }
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
  const stages = await t.stagesFor(typeId, "release", [{ key: "prepare" }, { key: "handoff", isTerminal: true }], [["prepare", "handoff"]]);
  await t.ctx.db.transaction(tx => installEvidencePolicy(tx, { companyId: t.companyId, businessFunctionId: functionId,
    typeId, stageId: stages.get("handoff")!, expectedVersion: 0, key: "owner-report", definition: label === "article" ? { ...manualPublicationEvidence, receipt: { kind: "publication", afterHandoff: true } } : manualPublicationEvidence,
    reason: "Owner publishes after handoff." }));
  const { workProduct: work } = await t.ctx.db.transaction(tx => t.ctx.services.workProducts.createWithin(tx, {
    companyId: t.companyId, functionId, typeId, title: "This week's summary", fields: label === "article" ? { term: "summary" } : {},
    source: "person", by: t.by(), task: null, scheduled: null,
  }));
  const doc = await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
    ownerKind: "work_product", ownerId: work.id, key: "deliverable", title: "Summary", body: "Release copy",
  }, t.by(), { baseRevisionId: null }));
  await t.moveTo(work.id, "handoff");
  const url = `http://web.flywheel.test/c/acme/work/${work.id}`;
  const firstTurnId = newId();
  const ownerReport = label === "article" ? "It says waiting for me but I published it a few days ago." : "We released the release bulletin yesterday.";
  const conversation = await t.ctx.request("POST", `/api/v1/companies/${t.companyId}/mailbox/threads`, {
    deliveryKey: firstTurnId, subject: label === "release note" ? `Published ${url}` : `I published this ${label} please move it to done`,
    body: label === "article" ? `${url}\n\n${ownerReport}` : label === "release note" ? ownerReport : `[The bulletin](${url}) also appears at https://example.org/release/12.`, agentId: editor.id,
  });
  expect(conversation.status, await conversation.clone().text()).toBe(200);
  const { id: taskId } = await conversation.json();
  const ownerTurnId = label === "article" ? firstTurnId : newId();
  if (label !== "article") {
    const reply = await t.ctx.request("POST", `/api/v1/companies/${t.companyId}/mailbox/threads/${taskId}`, {
      deliveryKey: ownerTurnId, body: ownerReport,
    });
    expect(reply.status).toBe(200);
  }
  const run = await startRun(t.ctx, t.companyId, editor.id, taskId);
  const auth = boundAgent(editor.apiKey.token, run.id);
  const path = `/api/v1/agents/me/work-products/${work.id}/reconcile-publication`;
  if (label === "production" || label === "legacy") {
    const [original] = await t.ctx.db.select().from(workProducts).where(eq(workProducts.id, work.id));
    const stageId = stages.get("handoff")!;
    const revisionId = doc.row.currentRevisionId!;
    const reference = "https://example.org/releases/v1";
    await t.ctx.db
      .update(deliverableTypes)
      .set({ completedBy: "publish", resultAfterHours: 168, resultReadsAtHours: [24, 168] })
      .where(eq(deliverableTypes.id, typeId));
    await t.ctx.db
      .update(workProducts)
      .set({ fields: { url: reference }, ...(label === "legacy" && { finalPolicyId: null, deliveryAuthorization: null }) })
      .where(eq(workProducts.id, work.id));
    const { receipt: _receipt, ...base } = manualPublicationEvidence;
    const target = await t.ctx.db.transaction((tx) =>
      installEvidencePolicy(tx, {
        companyId: t.companyId,
        businessFunctionId: functionId,
        typeId,
        stageId,
        expectedVersion: 0,
        key: "verified-release",
        definition: { ...base, reporter: "stage_owner", requireApproval: true },
        reason: "Team publishes.",
      }),
    );
    const request = { source: "production", revisionId };
    const call = () => t.ctx.request("POST", path, request, auth);
    expect((await call()).status).toBe(409);
    const binding = vi.spyOn(releases, "productionBinding").mockResolvedValue({
      companyId: t.companyId,
      functionId,
      typeId,
      stageId,
      allowedPolicyIds: [label === "legacy" ? null : original!.finalPolicyId],
      repository: "example/site",
      environment: "Production",
      issuer: "deploy[bot]",
      branch: "main",
      baseUrl: "https://example.org/releases/",
      root: "pages",
      suffix: ".md",
      urlField: "url",
    });
    const publishedAt = new Date(Date.now() - 48 * 3600000).toISOString();
    const facts = {
      sha: "a".repeat(40),
      path: "pages/v1.md",
      publishedAt,
      reference,
      repository: "example/site",
      deploymentId: "42",
      statusId: "43",
      digest: "abc",
    };
    const check = vi.spyOn(releases, "verifyGithubRelease").mockResolvedValue(facts);
    try {
      expect((await t.ctx.request("POST", path, { ...request, revisionId: newId() }, auth)).status).toBe(409);
      await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id }).where(eq(businessFunctions.id, functionId));
      expect((await call()).status).toBe(403);
      expect(check).not.toHaveBeenCalled();
      await t.ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
      const mailbox = async () =>
        (await (await t.ctx.request("GET", `/api/v1/companies/${t.companyId}/mailbox`)).json()).rows.filter(
          (r: { key: string }) => r.key === "publication:" + work.id,
        );
      expect(await mailbox()).toHaveLength(label === "legacy" ? 0 : 1);
      check.mockImplementationOnce(async () => {
        await t.ctx.db
          .update(workProducts)
          .set({ fields: { url: reference + "/changed" } })
          .where(eq(workProducts.id, work.id));
        return facts;
      });
      expect((await call()).status).toBe(409);
      await t.ctx.db
        .update(workProducts)
        .set({ fields: { url: reference } })
        .where(eq(workProducts.id, work.id));
      check.mockResolvedValueOnce({ ...facts, publishedAt: "2026-01-01T00:00:00Z" });
      // Reject an observation whose timestamp would be normalized differently by the outcome projection.
      expect((await call()).status).toBe(409);
      expect(await t.ctx.db.select().from(workProductEvidence).where(eq(workProductEvidence.workProductId, work.id))).toHaveLength(0);
      check.mockClear();
      const [response, concurrent] = await Promise.all([call(), call()]);
      expect(concurrent.status, await concurrent.clone().text()).toBe(200);
      expect(response.status, await response.clone().text()).toBe(200);
      expect((await response.json()).outcome).toMatchObject({
        status: "published",
        completedAt: publishedAt,
        canConfirmPublication: false,
      });
      const callsBeforeReplay = check.mock.calls.length;
      expect((await call()).status).toBe(200);
      expect(check).toHaveBeenCalledTimes(callsBeforeReplay);
      expect(await mailbox()).toHaveLength(0);
      expect(check.mock.calls.length).toBeLessThanOrEqual(2);
      const checks = await t.ctx.db.select().from(tasks).where(eq(tasks.resultOfWorkProductId, work.id));
      expect(checks.map((row) => row.resultOffsetHours)).toEqual([168]);
      expect((await t.ctx.services.workProducts.list(t.companyId, { library: true, limit: 500 })).items.map((i) => i.id)).toContain(
        work.id,
      );
      const rows = await t.ctx.db.select().from(workProductEvidence).where(eq(workProductEvidence.workProductId, work.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        policyId: target.policyId,
        reporter: "provider_verification",
        revisionId,
        sourceRecord: { deploymentId: "42" },
      });
      const [after] = await t.ctx.db.select().from(workProducts).where(eq(workProducts.id, work.id));
      expect(after!.sentOutAt).toEqual(original!.sentOutAt);
    } finally {
      binding.mockRestore();
      check.mockRestore();
    }
    return;
  }
  const timestamp = new Date(Date.now() - 86_400_000).toISOString();
  const publishedAt = label === "article" ? timestamp : label === "release bulletin" ? timestamp.slice(0, 10) : undefined;
  const input = { ownerTurnId, workLinkTurnId: firstTurnId, revisionId: doc.row.currentRevisionId!, publishedAt,
    externalReference: "https://example.org/release/12", dateSource: "The dated public feed entry for this release." };
  expect((await t.ctx.request("POST", path, { ...input, ownerTurnId: newId() }, auth)).status).toBe(403);
  if (label !== "article") {
    expect((await t.ctx.request("POST", path, { ...input, ownerTurnId: firstTurnId }, auth)).status).toBe(403);
    if (label !== "release note") expect((await t.ctx.request("POST", path, { ...input, workLinkTurnId: ownerTurnId }, auth)).status).toBe(403);
  }
  expect((await t.ctx.request("POST", path, { ...input, revisionId: newId() }, auth)).status).toBe(409);
  expect((await t.ctx.request("POST", path, { ...input, externalReference: url }, auth)).status).toBe(400);
  const role = vi.spyOn(t.ctx.slots.TENANCY, "role").mockResolvedValue("viewer");
  try {
    expect((await t.ctx.request("POST", path, input, auth)).status).toBe(403);
  } finally {
    role.mockRestore();
  }
  const forged = await t.ctx.services.tasks.addComment(t.companyId, taskId, { body: `I published it. ${url}` }, { kind: "agent", id: editor.id, runId: run.id });
  expect((await t.ctx.request("POST", path, { ...input, ownerTurnId: forged.id }, auth)).status).toBe(403);
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id }).where(eq(businessFunctions.id, functionId));
  expect((await t.ctx.request("POST", path, input, auth)).status).toBe(403);
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: editor.id }).where(eq(businessFunctions.id, functionId));
  const server = createAgentMcpServer({ apiUrl: "http://flywheel.test", apiKey: editor.apiKey.token, companyId: t.companyId,
    agentId: editor.id, runId: run.id, taskId }, async (address, init) => t.ctx.app.request(String(address), init));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "publication-test", version: "1" });
  await client.connect(clientSide);
  try {
    const result = await client.callTool({ name: "flywheel_reconcile_publication", arguments: { ...input, workProductId: work.id } });
    const payload = JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
    expect(result.isError, JSON.stringify(payload)).toBeFalsy();
    expect(payload.outcome).toMatchObject({ open: false, status: "published", confirmedBy: editor.id,
      completedAt: publishedAt ? new Date(publishedAt).toISOString() : expect.any(String),
      publicationTimePrecision: label === "article" ? "instant" : label === "release bulletin" ? "day" : "observed_by",
      externalReference: input.externalReference });
  } finally {
    await client.close();
  }
  expect((await t.ctx.request("POST", path, input, auth)).status).toBe(200);
  const evidence = await t.ctx.db.select().from(workProductEvidence).where(eq(workProductEvidence.workProductId, work.id));
  expect(evidence).toMatchObject([{ reporter: "team_lead", actorId: editor.id, revisionId: input.revisionId, runId: run.id,
    sourceRecord: { ownerTurnId, ownerId: t.ctx.operator.id, recordedBy: editor.id, taskId, dateSource: input.dateSource } }]);
  const [receipt] = await t.ctx.db.select().from(documentRevisions).where(eq(documentRevisions.id, evidence[0]!.sourceDocumentRevisionId!));
  expect(receipt).toMatchObject({ authorKind: "agent", authorId: editor.id });
});

it("preserves person-only, custom constrained and automated delivery policies", () => {
  const legacy = { ...manualPublicationEvidence, receipt: { kind: "publication" as const, afterHandoff: true as const } };
  expect(leadMayRecordPublication(legacy)).toBe(true);
  expect(leadMayRecordPublication({ ...legacy, receipt: { ...legacy.receipt, recordedBy: "owner" } })).toBe(false);
  expect(leadMayRecordPublication({ ...legacy, boundValues: { account: "primary" } })).toBe(false);
  expect(leadMayRecordPublication({ ...manualPublicationEvidence, delivery: { operation: "upload_draft", destination: "Drafts", account: "Site" } })).toBe(false);
});

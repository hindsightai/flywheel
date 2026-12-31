import { reconcileLegacyVerification } from "../../src/services/legacy-verification-migration";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { finalStageWaits } from "../../src/repos/final-stage-waits";
import {
  workEvidenceTargets,
  workProductEvidence,
  agentWakeupRequests,
  businessFunctions,
  deliverableTypes,
  documentRevisions,
  documents,
  newId,
  pipelineStages,
  pipelineTransitions,
  taskInteractions,
  tasks,
  workProducts,
} from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { finishRun, startRun } from "../support/fixtures";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();

async function stageWork() {
  await t.ctx.db.update(businessFunctions).set({ status: "running" }).where(eq(businessFunctions.id, t.functionId));
  await t.stagesFor(t.articleTypeId, "delivery", [{ key: "dispatch", ownerAgentId: t.writer.id }], []);
  const { workProduct, openedTask } = await t.anArticle("The assigned delivery");
  const taskId = openedTask!.id;
  const documentId = newId();
  const revisionId = newId();
  await t.ctx.db
    .insert(documents)
    .values({
      id: documentId,
      companyId: t.companyId,
      ownerKind: "work_product",
      ownerId: workProduct.id,
      key: "deliverable",
      title: "Approved delivery",
    });
  await t.ctx.db
    .insert(documentRevisions)
    .values({ id: revisionId, documentId, companyId: t.companyId, revisionNumber: 1, body: "Approved" });
  await t.ctx.db.update(documents).set({ currentRevisionId: revisionId }).where(eq(documents.id, documentId));
  await t.ctx.db.update(workProducts).set({ approvedRevisionId: revisionId }).where(eq(workProducts.id, workProduct.id));
  await t.ctx.db.update(tasks).set({ status: "in_progress" }).where(eq(tasks.id, taskId));
  await t.ctx.db.update(agentWakeupRequests).set({ status: "done" }).where(eq(agentWakeupRequests.taskId, taskId));
  const run = await startRun(t.ctx, t.companyId, t.writer.id, taskId);
  await finishRun(t.ctx, run.id);
  return { workProduct, taskId, revisionId };
}

async function delivery(connectionId?: string) {
  const context = await stageWork();
  const { workProduct, taskId, revisionId } = context;
  const stageId = workProduct.stageId!;
  await t.ctx.db.update(pipelineStages).set({ isTerminal: true }).where(eq(pipelineStages.id, stageId));
  const { policyId } = await installEvidencePolicy(t.ctx.db, {
    companyId: t.companyId,
    businessFunctionId: t.functionId,
    typeId: t.articleTypeId,
    stageId,
    key: "tracking",
    expectedVersion: 0,
    reason: "Verify shipment delivery",
    definition: {
      ...(connectionId ? { deliveryTool: { connectionId, name: "destination__publish", bodyArgument: "body", operationKeyArgument: "operationKey" } } : {}),
      fields: [
        { name: "tracking", kind: "text" },
        { name: "state", kind: "text" },
        { name: "checkAt", kind: "datetime" },
      ],
      identityFields: ["tracking"],
      acceptedValues: { state: "delivered" },
      reporter: "stage_owner",
      requireApproval: true,
      nextCheckField: "checkAt",
    },
  });
  await t.ctx.db.update(workProducts).set({ finalPolicyId: policyId }).where(eq(workProducts.id, workProduct.id));
  const observed = async (checkAt: Date | null, state = "in transit") => {
    const id = newId();
    await t.ctx.db
      .insert(workProductEvidence)
      .values({
        id,
        companyId: t.companyId,
        businessFunctionId: t.functionId,
        workProductId: workProduct.id,
        policyId,
        revisionId,
        actorId: t.writer.id,
        reporter: "stage_owner",
        observedAt: new Date(),
        values: { tracking: "parcel-a", state, ...(checkAt && { checkAt: checkAt.toISOString() }) },
        target: { tracking: "parcel-a" },
        idempotencyKey: id,
      });
    await t.ctx.db
      .insert(workEvidenceTargets)
      .values({ companyId: t.companyId, workProductId: workProduct.id, policyId, observationId: id })
      .onConflictDoUpdate({ target: [workEvidenceTargets.workProductId, workEvidenceTargets.policyId], set: { observationId: id } });
    return id;
  };
  return {
    ...context,
    observed,
    wait: async () => (await finalStageWaits(t.ctx.db, { companyId: t.companyId, ids: [taskId] }))[0],
    pending: async () => (await t.wakesOf(taskId)).filter((wake) => wake.status === "pending"),
  };
}

it("binds one outgoing call to its revision and reconciles a lost reply from evidence", async () => {
  const { claimDeliveryCall } = await import("../../src/services/delivery-calls");
  const { aConnection } = await import("../support/fixtures");
  const { toolInvocations } = await import("@hindsightai/db");
  const { connection: { id: connectionId } } = await aConnection(t.ctx, { companyId: t.companyId });
  const item = await delivery(connectionId);
  const create = async () => {
    const id = newId();
    await t.ctx.db.insert(toolInvocations).values({ id, companyId: t.companyId, connectionId, taskId: item.taskId,
      toolName: "destination__publish", argumentsHash: "same" });
    return { invocationId: id, companyId: t.companyId, connectionId, taskId: item.taskId, name: "destination__publish" };
  };
  const first = await create();
  const retry = await create();
  await expect(t.ctx.db.transaction(tx => claimDeliveryCall(tx, first, { body: "wrong" }))).rejects.toThrow(/revision/);
  expect(await t.ctx.db.transaction(tx => claimDeliveryCall(tx, first, { body: "Approved" }))).toMatchObject({ dispatch: true, revisionId: item.revisionId, outgoing: { body: "Approved", operationKey: expect.stringMatching(/^[a-f0-9]{64}$/) } });
  const next = () => t.ctx.db.transaction(tx => claimDeliveryCall(tx, retry, { body: "Approved" }));
  expect(await next()).toMatchObject({ dispatch: false, invocationId: first.invocationId, reconciled: false });
  await expect(t.ctx.db.transaction(tx => claimDeliveryCall(tx, retry, { body: "Different text" }))).rejects.toThrow(/exact material/);
  await item.observed(null, "delivered");
  expect(await next()).toMatchObject({ dispatch: false, invocationId: first.invocationId, reconciled: true });
  const work = await t.ctx.services.workProducts.get(t.companyId, item.workProduct.id);
  await t.ctx.services.documents.revise(t.companyId, work.deliverable!.documentId, { baseRevisionId: work.deliverable!.revisions[0]!.id, body: "Updated" }, { kind: "user", id: t.ctx.operator.id });
  await expect(t.ctx.db.transaction(tx => claimDeliveryCall(tx, retry, { body: "Updated" }))).rejects.toThrow(/different revision/);
});

it("shows a check only when booked for this revision, and retires it when approval changes", async () => {
  const item = await delivery();
  const at = new Date(Date.now() + 86_400_000);
  await item.observed(at);
  expect((await item.wait())?.bookedAt).toBeNull();
  const counts = () => t.ctx.services.teams.workCounts(t.companyId);
  const before = await counts();
  await t.ctx.runtime.supervisor.sweep();
  expect(new Date((await item.wait())!.bookedAt!)).toEqual(at);
  expect(await counts()).toMatchObject({ items: [{ boardCount: before.items[0]!.boardCount - 1 }], nextCheckAt: at.toISOString() });
  await t.ctx.db.update(workProducts).set({ approvedRevisionId: null }).where(eq(workProducts.id, item.workProduct.id));
  await t.ctx.runtime.supervisor.sweep();
  expect((await item.wait())?.bookedAt).toBeNull();
  expect(await item.pending()).toHaveLength(0);
});

it("keeps business reminders independent of verification, including after a restart or simultaneous sweeps", async () => {
  const item = await delivery();
  const at = new Date(Date.now() + 86_400_000);
  await item.observed(at);
  for (const note of ["Check the backup report", "Publish the release"]) {
    await t.ctx.runtime.wakes.enqueue(null, {
      companyId: t.companyId,
      agentId: t.writer.id,
      taskId: item.taskId,
      reason: "scheduled",
      detail: note,
      requestedBy: t.by(),
      notBefore: at,
      payload: { note },
    });
  }
  await Promise.all([t.ctx.runtime.supervisor.sweep(), t.ctx.runtime.supervisor.sweep()]);
  const pending = await item.pending();
  expect(pending).toHaveLength(3);
  expect(pending.filter((w) => w.payload.evidenceVerification)).toHaveLength(1);
  expect(pending.map((w) => w.payload.note)).toEqual(expect.arrayContaining(["Check the backup report", "Publish the release"]));
  expect((await t.tasksOf(item.workProduct.id))[0]?.status).toBe("in_progress");
});

it("replaces a changed check time and restores an interrupted verification without changing delivery state", async () => {
  const item = await delivery();
  const now = new Date();
  const first = new Date(+now + 86_400_000),
    later = new Date(+first + 86_400_000);
  await item.observed(first);
  await t.ctx.runtime.supervisor.sweep(now);
  await item.observed(later);
  await t.ctx.runtime.supervisor.sweep(now);
  expect(await item.pending()).toMatchObject([{ notBefore: later }]);
  await t.ctx.db
    .update(agentWakeupRequests)
    .set({ status: "coalesced" })
    .where(eq(agentWakeupRequests.id, (await item.pending())[0]!.id));
  await t.ctx.runtime.supervisor.sweep(later);
  expect(await item.pending()).toMatchObject([{ notBefore: later }]);
  expect((await item.wait())?.accepted).toBe(false);
});

it("holds checks during approval, and requires an observation before inferring a delivery time", async () => {
  const item = await delivery();
  const [hold] = await t.ctx.db
    .insert(taskInteractions)
    .values({ id: newId(), companyId: t.companyId, taskId: item.taskId, kind: "approve", title: "Approve", payload: {} })
    .returning();
  await item.observed(new Date(Date.now() + 86_400_000));
  await t.ctx.runtime.supervisor.sweep();
  expect(await item.pending()).toHaveLength(0);
  await t.ctx.db.delete(taskInteractions).where(eq(taskInteractions.id, hold!.id));
  await item.observed(null);
  await t.ctx.runtime.supervisor.sweep();
  expect(await item.pending()).toHaveLength(0);
});

it("preserves the reported zoned check and ignores times and platform limit claims in notes", async () => {
  const item = await delivery();
  const at = new Date("2099-12-04T10:00:00-07:00");
  const retry = new Date(+at + 3600000);
  await item.observed(at);
  await t.ctx.runtime.wakes.enqueue(null, {
    companyId: t.companyId,
    agentId: t.writer.id,
    taskId: item.taskId,
    reason: "scheduled",
    detail: "retry",
    requestedBy: null,
    notBefore: retry,
    payload: { note: "Confirm publication once the platform quota resets" },
  });
  await t.ctx.runtime.supervisor.sweep();
  expect(new Date((await item.wait())!.bookedAt!)).toEqual(at);
  expect(await item.pending()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ notBefore: retry, payload: { note: "Confirm publication once the platform quota resets" } }),
    ]),
  );
});

it("reports a stalled delivery after two consumed checks, without submitting an observation", async () => {
  const item = await delivery();
  const now = new Date();
  await item.observed(now);
  await t.ctx.runtime.supervisor.sweep(now);
  const consume = async (at: Date) =>
    t.ctx.db
      .update(agentWakeupRequests)
      .set({ status: "done", resolvedAt: at })
      .where(eq(agentWakeupRequests.id, (await item.pending())[0]!.id));
  await consume(now);
  await t.ctx.runtime.supervisor.sweep(new Date(+now + 60000));
  expect(await item.pending()).toHaveLength(0);
  const later = new Date(+now + 3601000);
  await t.ctx.runtime.supervisor.sweep(later);
  await consume(later);
  await t.ctx.runtime.supervisor.sweep(new Date(+later + 3601000));
  expect(await item.pending()).toHaveLength(0);
  expect((await t.tasksOf(item.workProduct.id))[0]?.blockedReasonCode).toBe("supervisor_retried_failed");
  expect(
    await t.ctx.db.select().from(workProductEvidence).where(eq(workProductEvidence.workProductId, item.workProduct.id)),
  ).toHaveLength(1);
});

it("checks only the active target of a custom final stage and never infers delivery from its reminder", async () => {
  const { taskId, workProduct, revisionId } = await stageWork();
  const stageId = workProduct.stageId!;
  await t.ctx.db.update(pipelineStages).set({ isTerminal: true }).where(eq(pipelineStages.id, stageId));
  const { policyId } = await installEvidencePolicy(t.ctx.db, {
    companyId: t.companyId,
    businessFunctionId: t.functionId,
    typeId: t.articleTypeId,
    stageId,
    key: "dispatch",
    expectedVersion: 0,
    reason: "Track delivery",
    definition: {
      fields: [
        { name: "tracking", kind: "text" },
        { name: "state", kind: "text" },
        { name: "checkOn", kind: "datetime" },
      ],
      identityFields: ["tracking"],
      acceptedValues: { state: "delivered" },
      reporter: "stage_owner",
      requireApproval: true,
      nextCheckField: "checkOn",
    },
  });
  await t.ctx.db.update(workProducts).set({ finalPolicyId: policyId }).where(eq(workProducts.id, workProduct.id));
  const at = new Date(Date.now() + 86_400_000);
  async function observed(tracking: string) {
    const id = newId();
    await t.ctx.db
      .insert(workProductEvidence)
      .values({
        id,
        companyId: t.companyId,
        businessFunctionId: t.functionId,
        workProductId: workProduct.id,
        policyId,
        revisionId,
        actorId: t.writer.id,
        reporter: "stage_owner",
        observedAt: new Date(),
        values: { tracking, state: "in transit", checkOn: at.toISOString() },
        target: { tracking },
        idempotencyKey: id,
      });
    await t.ctx.db
      .insert(workEvidenceTargets)
      .values({ companyId: t.companyId, workProductId: workProduct.id, policyId, observationId: id })
      .onConflictDoUpdate({ target: [workEvidenceTargets.workProductId, workEvidenceTargets.policyId], set: { observationId: id } });
    return id;
  }
  const a = await observed("parcel-a");
  await t.ctx.runtime.supervisor.sweep();
  const b = await observed("parcel-b");
  await t.ctx.runtime.wakes.enqueue(null, {
    companyId: t.companyId,
    taskId,
    agentId: t.writer.id,
    reason: "scheduled",
    requestedBy: null,
    detail: "unrelated",
    notBefore: at,
    payload: { note: "Review the separate shipping contract" },
  });
  await t.ctx.runtime.supervisor.sweep();
  const pending = (await t.wakesOf(taskId)).filter((w) => w.status === "pending");
  expect(pending).toHaveLength(2);
  expect(pending.some((w) => w.payload.note === "Review the separate shipping contract")).toBe(true);
  expect(pending.some((w) => (w.payload.evidenceVerification as { observationId?: string })?.observationId === b)).toBe(true);
  const [wait] = await finalStageWaits(t.ctx.db, { companyId: t.companyId, ids: [taskId] });
  expect(wait?.subject.observationId).not.toBe(a);
  expect(wait?.accepted).toBe(false);
  expect(await t.ctx.db.select().from(workProductEvidence).where(eq(workProductEvidence.workProductId, workProduct.id))).toHaveLength(
    2,
  );
  const [prior] = await t.ctx.db.select().from(pipelineStages).where(eq(pipelineStages.id, stageId));
  await t.ctx.db.update(deliverableTypes).set({ pipelineId: null }).where(eq(deliverableTypes.id, t.articleTypeId));
  expect(await finalStageWaits(t.ctx.db, { companyId: t.companyId, ids: [taskId] })).toEqual([]);
  await t.ctx.db.update(deliverableTypes).set({ pipelineId: prior!.pipelineId }).where(eq(deliverableTypes.id, t.articleTypeId));
  const successor = newId();
  await t.ctx.db
    .insert(pipelineStages)
    .values({
      id: successor,
      companyId: t.companyId,
      pipelineId: prior!.pipelineId,
      key: "confirmed",
      name: "Confirm receipt",
      position: prior!.position + 1,
    });
  await t.ctx.db
    .insert(pipelineTransitions)
    .values({ companyId: t.companyId, pipelineId: prior!.pipelineId, fromStageId: stageId, toStageId: successor });
  expect(await finalStageWaits(t.ctx.db, { companyId: t.companyId, ids: [taskId] })).toEqual([]);
});

it.each([true, false])(
  "rehearses and replays a legacy check (stale revision %s) while preserving business reminders",
  async (stale) => {
    const { taskId, workProduct, revisionId: current } = await stageWork();
    const stageId = workProduct.stageId!;
    await t.ctx.db.update(pipelineStages).set({ isTerminal: true }).where(eq(pipelineStages.id, stageId));
    const { policyId } = await installEvidencePolicy(t.ctx.db, {
      companyId: t.companyId,
      businessFunctionId: t.functionId,
      typeId: t.articleTypeId,
      stageId,
      key: "upload-check",
      expectedVersion: 0,
      reason: "Migrate",
      definition: {
        fields: [
          { name: "videoId", kind: "text" },
          { name: "visibility", kind: "text" },
        ],
        identityFields: ["videoId"],
        acceptedValues: { visibility: "public" },
        reporter: "stage_owner",
        requireApproval: true,
      },
    });
    const [doc] = await t.ctx.db.select().from(documents).where(eq(documents.currentRevisionId, current));
    const old = stale ? newId() : current;
    if (stale)
      await t.ctx.db
        .insert(documentRevisions)
        .values({ id: old, documentId: doc!.id, companyId: t.companyId, revisionNumber: 6, body: "Earlier upload" });
    const obs = newId();
    await t.ctx.db
      .insert(workProductEvidence)
      .values({
        id: obs,
        companyId: t.companyId,
        businessFunctionId: t.functionId,
        workProductId: workProduct.id,
        policyId,
        revisionId: old,
        actorId: t.writer.id,
        reporter: "legacy_agent_observation",
        observedAt: new Date(),
        target: { videoId: "first" },
        values: { videoId: "first", visibility: "scheduled" },
        idempotencyKey: "legacy:youtube_publications:" + workProduct.id,
      });
    await t.ctx.db
      .insert(workEvidenceTargets)
      .values({ companyId: t.companyId, workProductId: workProduct.id, policyId, observationId: obs });
    await t.ctx.db.update(workProducts).set({ finalPolicyId: policyId }).where(eq(workProducts.id, workProduct.id));
    const at = new Date(Date.now() + 7200000);
    await t.ctx.runtime.wakes.enqueue(null, {
      companyId: t.companyId,
      agentId: t.writer.id,
      taskId,
      reason: "scheduled",
      detail: "verify",
      requestedBy: null,
      notBefore: at,
      payload: { publicationVerification: { workProductId: workProduct.id, revisionId: old, videoId: "first", channelId: "studio" } },
    });
    await t.ctx.runtime.wakes.enqueue(null, {
      companyId: t.companyId,
      agentId: t.writer.id,
      taskId,
      reason: "scheduled",
      detail: "publish",
      requestedBy: t.by(),
      notBefore: at,
      payload: { note: "Publish at the authorized slot" },
    });
    if (stale)
      await t.ctx.services.blockers.block(null, {
        companyId: t.companyId,
        taskId,
        cause: "supervisor_retried_failed",
        params: {
          agent: "Publisher",
          detail:
            "Two publication checks ended without confirming the video or a new release slot. The Producer needs to review the Upload task.",
        },
      });
    const run = (apply: boolean) =>
      t.ctx.db.transaction((tx) =>
        reconcileLegacyVerification(tx, {
          companyId: t.companyId,
          workProductId: workProduct.id,
          stageId,
          policyId,
          observationId: obs,
          observedRevisionId: old,
          approvedRevisionId: current,
          releaseAt: at,
          visibility: "scheduled",
          channelId: "studio",
          videoId: "first",
          apply,
        }),
      );
    expect((await run(false)).map((x) => x.action)).toContain("schedule read-only verification");
    await run(true);
    expect(await run(true)).toEqual([]);
    const remaining = (await t.wakesOf(taskId)).filter((w) => w.status === "pending");
    expect(remaining).toHaveLength(2);
    const check = remaining.find((w) => w.payload.evidenceVerification)!;
    expect(check.payload).toEqual({
      evidenceVerification: { workProductId: workProduct.id, revisionId: current, policyId, observationId: stale ? null : obs },
    });
    if (!stale) expect(check.notBefore).toEqual(at);
    const [wait] = await finalStageWaits(t.ctx.db, { companyId: t.companyId, ids: [taskId] });
    expect(new Date(wait!.bookedAt!).getTime()).toBe(check.notBefore!.getTime());
    expect(remaining.some((w) => w.payload.note === "Publish at the authorized slot")).toBe(true);
    expect((await t.tasksOf(workProduct.id))[0]).toMatchObject({ status: "in_progress", blockedReasonCode: null });
    expect(
      await t.ctx.db.select().from(workProductEvidence).where(eq(workProductEvidence.workProductId, workProduct.id)),
    ).toHaveLength(1);
  },
);

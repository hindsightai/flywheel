import { reconcileLegacyVerification } from "../../src/services/legacy-verification-migration";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { finalStageWaits } from "../../src/repos/final-stage-waits";
import { workEvidenceTargets, workProductEvidence, agentWakeupRequests, businessFunctions, deliverableTypes, documentRevisions, documents, newId, pipelineStages, pipelineTransitions, taskInteractions, tasks, workProducts, youtubePublications } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { publicationWaitsOf } from "../../src/repos/publication-waits";
import { finishRun, startRun } from "../support/fixtures";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();

async function upload() {
  await t.ctx.db.update(businessFunctions).set({ solutionKey: "run-a-youtube-channel", status: "running" }).where(eq(businessFunctions.id, t.functionId));
  await t.ctx.db.update(deliverableTypes).set({ key: "short-video" }).where(eq(deliverableTypes.id, t.articleTypeId));
  await t.stagesFor(t.articleTypeId, "video", [{ key: "upload", ownerAgentId: t.writer.id }], []);
  const { workProduct, openedTask } = await t.anArticle("Toll booths");
  const taskId = openedTask!.id;
  const documentId = newId();
  const revisionId = newId();
  await t.ctx.db.insert(documents).values({ id: documentId, companyId: t.companyId, ownerKind: "work_product", ownerId: workProduct.id, key: "deliverable", title: "Approved video" });
  await t.ctx.db.insert(documentRevisions).values({ id: revisionId, documentId, companyId: t.companyId, revisionNumber: 1, body: "Approved" });
  await t.ctx.db.update(documents).set({ currentRevisionId: revisionId }).where(eq(documents.id, documentId));
  await t.ctx.db.update(workProducts).set({ approvedRevisionId: revisionId, fields: { slot: "Tuesday afternoon" } }).where(eq(workProducts.id, workProduct.id));
  await t.ctx.db.update(tasks).set({ status: "in_progress" }).where(eq(tasks.id, taskId));
  await t.ctx.db.update(agentWakeupRequests).set({ status: "done" }).where(eq(agentWakeupRequests.taskId, taskId));
  const run = await startRun(t.ctx, t.companyId, t.writer.id, taskId);
  await finishRun(t.ctx, run.id);
  return { workProduct, taskId, revisionId };
}

it("distinguishes a booked private release from a check blocked by a superseded video", async () => {
  const { taskId, workProduct, revisionId } = await upload();
  const releaseAt = new Date(Date.now() + 86_400_000);
  const read = async () => (await publicationWaitsOf(t.ctx.db, t.companyId, [taskId])).get(taskId);
  await t.ctx.db.insert(youtubePublications).values({ workProductId: workProduct.id, companyId: t.companyId, revisionId,
    channelId: "UC123", videoId: "video123", visibility: "private", releaseAt, observedAt: new Date(),
    sourceTaskId: taskId, sourceRunId: newId(), evidence: "Studio shows Private." });
  expect(await read()).toEqual({ releaseAt: null });
  await t.ctx.runtime.supervisor.sweep();
  expect(await read()).toEqual({ releaseAt: releaseAt.toISOString(), detail: "private_release" });
  const [doc] = await t.ctx.db.select().from(documents).where(eq(documents.currentRevisionId, revisionId));
  const newer = newId();
  await t.ctx.db.insert(documentRevisions).values({ id: newer, documentId: doc!.id, companyId: t.companyId, revisionNumber: 2, body: "Revised" });
  await t.ctx.db.update(documents).set({ currentRevisionId: newer }).where(eq(documents.id, doc!.id));
  await t.ctx.db.update(workProducts).set({ approvedRevisionId: newer }).where(eq(workProducts.id, workProduct.id));
  await t.ctx.db.update(tasks).set({ blockedReasonCode: "supervisor_retried_failed" }).where(eq(tasks.id, taskId));
  expect(await read()).toEqual({ releaseAt: null, detail: "older_revision" });
});

it("reports the upload retry and attributes a YouTube limit only with supporting evidence", async () => {
  const { taskId } = await upload();
  await t.ctx.db.update(tasks).set({ blockedReasonCode: "supervisor_retried_failed" }).where(eq(tasks.id, taskId));
  const at = new Date(Date.now() + 86_400_000);
  const read = async () => (await publicationWaitsOf(t.ctx.db, t.companyId, [taskId])).get(taskId);
  await t.ctx.runtime.wakes.enqueue(null, { companyId: t.companyId, agentId: t.writer.id, taskId, reason: "scheduled",
    detail: "retry", requestedBy: null, notBefore: at, payload: { note: "Retry the upload in Studio." } });
  expect(await read()).toEqual({ releaseAt: null, nextCheckAt: at.toISOString(), detail: "upload_retry" });
  await t.ctx.db.update(agentWakeupRequests).set({ payload: { note: "Retry the upload after YouTube's upload limit resets." } })
    .where(eq(agentWakeupRequests.taskId, taskId));
  expect(await read()).toEqual({ releaseAt: null, nextCheckAt: at.toISOString(), detail: "upload_limit" });
});

it("recovers a legacy upload immediately despite conflicting future reminders and concurrent sweeps", async () => {
  const { taskId, workProduct } = await upload();
  const now = new Date();
  for (const days of [2, 3]) {
    await t.ctx.runtime.wakes.enqueue(null, { companyId: t.companyId, agentId: t.writer.id, taskId, reason: "scheduled", detail: String(days), requestedBy: null, payload: { note: "Verify public visibility on the channel" }, notBefore: new Date(+now + days * 86_400_000) });
  }
  await t.ctx.runtime.wakes.enqueue(null, { companyId: t.companyId, agentId: t.writer.id, taskId, reason: "scheduled", detail: "backup",
    requestedBy: null, payload: { note: "Review the backup report" }, notBefore: new Date(+now + 86_400_000) });
  await Promise.all([t.ctx.runtime.supervisor.sweep(now), t.ctx.runtime.supervisor.sweep(now)]);
  const pending = (await t.wakesOf(taskId)).filter(wake => wake.status === "pending");
  expect(pending).toHaveLength(2);
  expect(pending.some(w => w.payload.note === "Review the backup report")).toBe(true);
  expect(pending.find(w => w.payload.publicationVerification)).toMatchObject({ notBefore: null, payload: { publicationVerification: { releaseAt: null } } });
  expect((await t.tasksOf(workProduct.id))[0]?.status).toBe("in_progress");
});

it("honors an observed Studio slot, restores a consumed wake, and replaces a superseded verification", async () => {
  const { taskId, workProduct, revisionId } = await upload();
  const now = new Date();
  const releaseAt = new Date(+now + 86_400_000);
  await t.ctx.db.insert(youtubePublications).values({ workProductId: workProduct.id, companyId: t.companyId, revisionId,
    channelId: "UC123", videoId: "video123", visibility: "scheduled", releaseAt, observedAt: now,
    sourceTaskId: taskId, sourceRunId: newId(), evidence: "Studio shows Scheduled." });
  const pending = async () => (await t.wakesOf(taskId)).filter(wake => wake.status === "pending");
  await t.ctx.runtime.supervisor.sweep(now);
  expect(await pending()).toMatchObject([{ notBefore: releaseAt, payload: { publicationVerification: { videoId: "video123" } } }]);
  const changed = new Date(+releaseAt + 86_400_000);
  await t.ctx.db.update(youtubePublications).set({ releaseAt: changed }).where(eq(youtubePublications.workProductId, workProduct.id));
  await t.ctx.runtime.supervisor.sweep(now);
  expect(await pending()).toMatchObject([{ notBefore: changed }]);
  const [wake] = await pending();
  await t.ctx.db.update(agentWakeupRequests).set({ status: "coalesced" }).where(eq(agentWakeupRequests.id, wake!.id));
  await t.ctx.runtime.supervisor.sweep(now);
  await t.ctx.runtime.supervisor.sweep(changed);
  expect(await pending()).toMatchObject([{ notBefore: changed }]);
  expect((await publicationWaitsOf(t.ctx.db, t.companyId, [taskId])).get(taskId)).toEqual({ releaseAt: changed.toISOString() });
});

it("exposes the booked follow-up after release only while a publication check is pending", async () => {
  const { taskId, workProduct, revisionId } = await upload();
  const releaseAt = new Date(Date.now() - 60_000);
  const nextCheckAt = new Date(Date.now() + 12 * 3_600_000);
  await t.ctx.db.insert(youtubePublications).values({ workProductId: workProduct.id, companyId: t.companyId, revisionId,
    channelId: "UC123", videoId: "video123", visibility: "scheduled", releaseAt, observedAt: releaseAt,
    sourceTaskId: taskId, sourceRunId: newId(), evidence: "Studio still shows Scheduled." });
  const read = async () => (await publicationWaitsOf(t.ctx.db, t.companyId, [taskId])).get(taskId);
  await t.ctx.runtime.wakes.enqueue(null, { companyId: t.companyId, agentId: t.writer.id, taskId, reason: "scheduled",
    detail: "unrelated", requestedBy: null, notBefore: new Date(+nextCheckAt - 60_000), payload: { note: "Review the backup report" } });
  expect(await read()).toEqual({ releaseAt: releaseAt.toISOString() });
  await t.ctx.runtime.wakes.enqueue(null, { companyId: t.companyId, agentId: t.writer.id, taskId, reason: "scheduled",
    detail: "follow-up", requestedBy: null, notBefore: nextCheckAt, payload: { note: "Confirm video123 Public in Studio" } });
  expect(await read()).toEqual({ releaseAt: releaseAt.toISOString(), nextCheckAt: nextCheckAt.toISOString() });
});

it("preserves pending approval, ignores new unstaged uploads and refuses a superseded approved revision", async () => {
  const { taskId, workProduct } = await upload();
  const [request] = await t.ctx.db.insert(taskInteractions).values({ id: newId(), companyId: t.companyId, taskId, kind: "approve", title: "Approve", payload: {} }).returning();
  await t.ctx.runtime.supervisor.sweep();
  expect((await t.wakesOf(taskId)).filter(w => w.status === "pending")).toHaveLength(0);
  await t.ctx.db.delete(taskInteractions).where(eq(taskInteractions.id, request!.id));
  await t.ctx.db.update(workProducts).set({ fields: {} }).where(eq(workProducts.id, workProduct.id));
  expect((await publicationWaitsOf(t.ctx.db, t.companyId, [taskId])).size).toBe(0);
  await t.ctx.db.update(workProducts).set({ fields: { slot: "Thursday" }, approvedRevisionId: null }).where(eq(workProducts.id, workProduct.id));
  await t.ctx.runtime.supervisor.sweep();
  expect((await t.wakesOf(taskId)).filter(w => w.status === "pending")).toHaveLength(0);
});

it("keeps a legacy check one hour after an unambiguous zoned future release", async () => {
  const { taskId, workProduct } = await upload();
  const now = new Date("2026-12-03T17:01:00Z");
  const bookedFor = new Date("2026-12-04T18:01:00Z");
  await t.ctx.db.update(workProducts).set({ fields: { slot: "2026-12-04 10:00 America/Denver" } }).where(eq(workProducts.id, workProduct.id));
  await t.ctx.runtime.wakes.enqueue(null, { companyId: t.companyId, agentId: t.writer.id, taskId, reason: "scheduled", detail: "old",
    requestedBy: null, notBefore: bookedFor, payload: { note: "Check it went Public and plays, then complete the task" } });
  await t.ctx.runtime.supervisor.sweep(now);
  const pending = (await t.wakesOf(taskId)).filter(w => w.status === "pending");
  expect(pending).toMatchObject([{ notBefore: bookedFor, payload: { publicationVerification: { releaseAt: "2026-12-04T17:00:00.000Z" } } }]);
  expect((await publicationWaitsOf(t.ctx.db, t.companyId, [taskId])).get(taskId)).toEqual({ releaseAt: "2026-12-04T17:00:00.000Z" });
});

it("asks the Producer to review two unsuccessful attempts instead of checking the same missing evidence forever", async () => {
  const { taskId } = await upload();
  const now = new Date();
  await t.ctx.runtime.supervisor.sweep(now);
  const pending = async () => (await t.wakesOf(taskId)).filter(w => w.status === "pending");
  const finish = async (at: Date) => t.ctx.db.update(agentWakeupRequests).set({ status: "done", resolvedAt: at }).where(eq(agentWakeupRequests.id, (await pending())[0]!.id));
  await finish(now);
  await t.ctx.runtime.supervisor.sweep(new Date(+now + 60_000));
  expect(await pending()).toHaveLength(0);
  const later = new Date(+now + 3_601_000);
  await t.ctx.runtime.supervisor.sweep(later);
  await finish(later);
  await t.ctx.runtime.supervisor.sweep(new Date(+later + 3_601_000));
  expect(await pending()).toHaveLength(0);
  expect((await t.ctx.db.select().from(tasks).where(eq(tasks.id, taskId)))[0]).toMatchObject({ blockedReasonCode: "supervisor_retried_failed" });
});

it("checks only the active target of a custom final stage and never infers delivery from its reminder", async () => {
  const { taskId, workProduct, revisionId } = await upload();
  await t.ctx.db.update(businessFunctions).set({ solutionKey: "build-your-own" }).where(eq(businessFunctions.id, t.functionId));
  const stageId = workProduct.stageId!;
  await t.ctx.db.update(pipelineStages).set({ isTerminal: true }).where(eq(pipelineStages.id, stageId));
  const { policyId } = await installEvidencePolicy(t.ctx.db, { companyId: t.companyId, businessFunctionId: t.functionId,
    typeId: t.articleTypeId, stageId, key: "dispatch", expectedVersion: 0, reason: "Track delivery",
    definition: { fields: [{name:"tracking",kind:"text"}, {name:"state",kind:"text"}, {name:"checkOn",kind:"datetime"}],
      identityFields:["tracking"], acceptedValues:{state:"delivered"}, reporter:"stage_owner", requireApproval:true, nextCheckField:"checkOn" } });
  await t.ctx.db.update(workProducts).set({ finalPolicyId: policyId }).where(eq(workProducts.id, workProduct.id));
  const at = new Date(Date.now()+86_400_000);
  async function observed(tracking: string) {
    const id = newId();
    await t.ctx.db.insert(workProductEvidence).values({ id, companyId:t.companyId,businessFunctionId:t.functionId,
      workProductId:workProduct.id,policyId,revisionId,actorId:t.writer.id,reporter:"stage_owner", observedAt:new Date(),
      values:{tracking,state:"in transit",checkOn:at.toISOString()},target:{tracking},idempotencyKey:id });
    await t.ctx.db.insert(workEvidenceTargets).values({companyId:t.companyId,workProductId:workProduct.id,policyId,observationId:id})
      .onConflictDoUpdate({target:[workEvidenceTargets.workProductId,workEvidenceTargets.policyId],set:{observationId:id}});
    return id;
  }
  const a = await observed("parcel-a");
  await t.ctx.runtime.supervisor.sweep();
  const b = await observed("parcel-b");
  await t.ctx.runtime.wakes.enqueue(null, {companyId:t.companyId,taskId,agentId:t.writer.id,reason:"scheduled",requestedBy:null,
    detail:"unrelated",notBefore:at,payload:{note:"Review the separate shipping contract"}});
  await t.ctx.runtime.supervisor.sweep();
  const pending = (await t.wakesOf(taskId)).filter(w => w.status === "pending");
  expect(pending).toHaveLength(2);
  expect(pending.some(w => w.payload.note === "Review the separate shipping contract")).toBe(true);
  expect(pending.some(w => (w.payload.evidenceVerification as {observationId?:string})?.observationId === b)).toBe(true);
  const [wait] = await finalStageWaits(t.ctx.db,{companyId:t.companyId,ids:[taskId]});
  expect(wait?.subject.observationId).not.toBe(a);
  expect(wait?.accepted).toBe(false);
  expect(await t.ctx.db.select().from(workProductEvidence).where(eq(workProductEvidence.workProductId,workProduct.id))).toHaveLength(2);
  const [prior] = await t.ctx.db.select().from(pipelineStages).where(eq(pipelineStages.id, stageId));
  await t.ctx.db.update(deliverableTypes).set({ pipelineId: null }).where(eq(deliverableTypes.id, t.articleTypeId));
  expect(await finalStageWaits(t.ctx.db, { companyId: t.companyId, ids: [taskId] })).toEqual([]);
  await t.ctx.db.update(deliverableTypes).set({ pipelineId: prior!.pipelineId }).where(eq(deliverableTypes.id, t.articleTypeId));
  const successor = newId();
  await t.ctx.db.insert(pipelineStages).values({ id: successor, companyId: t.companyId, pipelineId: prior!.pipelineId,
    key: "confirmed", name: "Confirm receipt", position: prior!.position + 1 });
  await t.ctx.db.insert(pipelineTransitions).values({ companyId: t.companyId, pipelineId: prior!.pipelineId, fromStageId: stageId, toStageId: successor });
  expect(await finalStageWaits(t.ctx.db, { companyId: t.companyId, ids: [taskId] })).toEqual([]);
});

it.each([true, false])("rehearses and replays a legacy check (stale revision %s) while preserving business reminders", async stale => {
  const {taskId,workProduct,revisionId:current} = await upload();
  const stageId = workProduct.stageId!;
  await t.ctx.db.update(pipelineStages).set({isTerminal:true}).where(eq(pipelineStages.id,stageId));
  const {policyId} = await installEvidencePolicy(t.ctx.db,{companyId:t.companyId,businessFunctionId:t.functionId,typeId:t.articleTypeId,
    stageId,key:"upload-check",expectedVersion:0,reason:"Migrate",definition:{
      fields:[{name:"videoId",kind:"text"},{name:"visibility",kind:"text"}],identityFields:["videoId"],
      acceptedValues:{visibility:"public"},reporter:"stage_owner",requireApproval:true}});
  const [doc] = await t.ctx.db.select().from(documents).where(eq(documents.currentRevisionId,current));
  const old = stale ? newId() : current;
  if (stale) await t.ctx.db.insert(documentRevisions).values({id:old,documentId:doc!.id,companyId:t.companyId,revisionNumber:6,body:"Earlier upload"});
  const obs = newId();
  await t.ctx.db.insert(workProductEvidence).values({id:obs,companyId:t.companyId,businessFunctionId:t.functionId,
    workProductId:workProduct.id,policyId,revisionId:old,actorId:t.writer.id,reporter:"legacy_agent_observation",observedAt:new Date(),
    target:{videoId:"first"},values:{videoId:"first",visibility:"scheduled"},idempotencyKey:"legacy:youtube_publications:"+workProduct.id});
  await t.ctx.db.insert(workEvidenceTargets).values({companyId:t.companyId,workProductId:workProduct.id,policyId,observationId:obs});
  await t.ctx.db.update(workProducts).set({finalPolicyId:policyId}).where(eq(workProducts.id,workProduct.id));
  const at = new Date(Date.now()+7200000);
  await t.ctx.runtime.wakes.enqueue(null,{companyId:t.companyId,agentId:t.writer.id,taskId,reason:"scheduled",detail:"verify",
    requestedBy:null,notBefore:at,payload:{publicationVerification:{workProductId:workProduct.id,revisionId:old,videoId:"first",channelId:"studio"}}});
  await t.ctx.runtime.wakes.enqueue(null,{companyId:t.companyId,agentId:t.writer.id,taskId,reason:"scheduled",detail:"publish",
    requestedBy:t.by(),notBefore:at,payload:{note:"Publish at the authorized slot"}});
  if (stale) await t.ctx.services.blockers.block(null,{companyId:t.companyId,taskId,cause:"supervisor_retried_failed",params:{
    agent:"Publisher",detail:"Two publication checks ended without confirming the video or a new release slot. The Producer needs to review the Upload task.",
  }});
  const run = (apply:boolean) => t.ctx.db.transaction(tx => reconcileLegacyVerification(tx,{companyId:t.companyId,workProductId:workProduct.id,
    stageId,policyId,observationId:obs,observedRevisionId:old,approvedRevisionId:current,releaseAt:at,visibility:"scheduled",channelId:"studio",videoId:"first",apply}));
  expect((await run(false)).map(x=>x.action)).toContain("schedule read-only verification");
  await run(true);
  expect(await run(true)).toEqual([]);
  const remaining = (await t.wakesOf(taskId)).filter(w=>w.status==="pending");
  expect(remaining).toHaveLength(2);
  const check = remaining.find(w=>w.payload.evidenceVerification)!;
  expect(check.payload).toEqual({evidenceVerification:{workProductId:workProduct.id,revisionId:current,policyId,observationId:stale ? null : obs}});
  if (!stale) expect(check.notBefore).toEqual(at);
  const [wait] = await finalStageWaits(t.ctx.db,{companyId:t.companyId,ids:[taskId]});
  expect(new Date(wait!.bookedAt!).getTime()).toBe(check.notBefore!.getTime());
  expect(remaining.some(w=>w.payload.note === "Publish at the authorized slot")).toBe(true);
  expect((await t.tasksOf(workProduct.id))[0]).toMatchObject({status:"in_progress",blockedReasonCode:null});
  expect(await t.ctx.db.select().from(workProductEvidence).where(eq(workProductEvidence.workProductId,workProduct.id))).toHaveLength(1);
});

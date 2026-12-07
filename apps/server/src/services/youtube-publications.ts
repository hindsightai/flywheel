import { createHash } from "node:crypto";
import { currentCompletionEvidence, recordWorkProductEvidence } from "./work-evidence";
import { agentWakeupRequests as wakes, agents, businessFunctions, taskComments, tasks, youtubePublications, type Database, type Tx } from "@hindsight-os/db";
import type { YoutubePublicationObservation } from "@hindsight-os/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { AgentPrincipal } from "../auth/current-actor";
import { retryOnLockConflict } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { functionIdOfTask } from "../repos/function-of-task";
import { refuseWake } from "../repos/wakes";
import { lockTask } from "../repos/tasks";
import { approvedVersionOf, currentDeliverableRevisionId } from "../repos/work-product-reads";
import { findWorkProduct, isTerminal, openTasksOf } from "../repos/work-products";
import { graphOf, typeOf } from "./stage-graph";
import type { TaskService } from "./tasks";
import type { TrustService } from "./trust";

type Deps = { db: Database; tasks: Pick<TaskService, "patch">; trust: Pick<TrustService, "assertInsideBoundary"> };
type Caller = AgentPrincipal & { runId: string };

async function documentBody(tx: Tx, companyId: string, pipelineId: string, key: string) {
  const doc = await findDocumentByOwnerKey(tx, companyId, "pipeline", pipelineId, key);
  return doc?.currentRevisionId ? (await findRevisionById(tx, companyId, doc.currentRevisionId))?.body ?? "" : "";
}

function namesId(line: string, id: string): boolean {
  return line.split(/[^A-Za-z0-9_-]+/u).includes(id);
}

/** Rows that mention other channels, products or video links need a Publisher to check the upload itself. */
function videoLinksIn(text: string) {
  const links = /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|video\/))([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/g;
  return Array.from(text.matchAll(links), (match) => match[1]);
}

function channelsIn(text: string) {
  return text.match(/(?<![A-Za-z0-9_-])UC[A-Za-z0-9_-]{22}(?![A-Za-z0-9_-])/g) ?? [];
}

async function legacyMatch(tx: Tx, companyId: string, pipelineId: string, workProductId: string, uploadId: string, ownerId: string, videoId: string, channelId: string) {
  const releaseRecord = await documentBody(tx, companyId, pipelineId, "release-record");
  const lines = releaseRecord.split(/\r?\n/).filter((line) => namesId(line, videoId) || namesId(line, workProductId));
  const records = lines.join("\n");
  const productIds = records.match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/gi) ?? [];
  if (productIds.some((id) => id !== workProductId) || channelsIn(records).some((id) => id !== channelId) || videoLinksIn(records).some((id) => id !== videoId)) return false;
  if (lines.some((line) => namesId(line, videoId) && namesId(line, workProductId) && namesId(line, channelId))) return true;

  const comments = await tx.select({ body: taskComments.body }).from(taskComments).where(and(
    eq(taskComments.companyId, companyId), eq(taskComments.taskId, uploadId),
    eq(taskComments.authorKind, "agent"), eq(taskComments.authorId, ownerId),
  ));
  const history = comments.map(({ body }) => body).join("\n");
  if (videoLinksIn(history).some((id) => id !== videoId) || channelsIn(history).some((id) => id !== channelId)) return false;
  return comments.some(({ body }) => namesId(body, videoId) && namesId(body, channelId));
}

export async function recordYoutubePublication(deps: Deps, p: Caller, workProductId: string, input: YoutubePublicationObservation) {
  const existingWork = await findWorkProduct(deps.db, p.companyId, workProductId);
  if (!existingWork) throw new NotFoundError("Work product not found");
  if (await currentCompletionEvidence(deps.db, p.companyId, existingWork)) {
    return recordWorkProductEvidence(deps, p, workProductId, {
      evidenceType: "upload-check", revisionId: input.revisionId, observedAt: input.observedAt,
      // The retired tool accepted only YouTube Studio observations; its channel/video are typed source identifiers.
      observedUrl: `https://studio.youtube.com/video/${input.videoId}/edit`, note: input.evidence,
      values: { channelId: input.channelId, videoId: input.videoId, visibility: input.visibility,
        ...(input.visibility === "scheduled" && input.releaseAt ? { scheduledFor: input.releaseAt } : {}) },
      idempotencyKey: "legacy-publication:" + createHash("sha256").update(JSON.stringify([input.revisionId, input.channelId, input.videoId, input.observedAt])).digest("hex"),
    });
  }
  const sourceTaskId = p.taskId;
  if (!sourceTaskId) throw new ForbiddenError("Verify the video from a task of its team.");
  await deps.trust.assertInsideBoundary(p, { taskId: sourceTaskId });
  const result = await retryOnLockConflict(() => deps.db.transaction(async (tx) => {
    const wp = await findWorkProduct(tx, p.companyId, workProductId, { lock: true });
    if (!wp) throw new NotFoundError("Work product not found");
    const [fn] = await tx.select({ teamId: businessFunctions.teamId, pipelineId: businessFunctions.pipelineId, solution: businessFunctions.solutionKey }).from(businessFunctions)
      .innerJoin(agents, and(eq(agents.teamId, businessFunctions.teamId), eq(agents.companyId, p.companyId), eq(agents.id, p.agentId)))
      .where(and(eq(businessFunctions.id, wp.businessFunctionId), eq(businessFunctions.companyId, p.companyId)));
    if (!fn) throw new ForbiddenError("This video belongs to another team.");
    const sourceFunction = await functionIdOfTask(tx, p.companyId, sourceTaskId);
    if (!sourceFunction) {
      // A task of a team with several functions may have no single function. Its assignee still identifies the team.
      const [own] = await tx.select({ id: tasks.id }).from(tasks)
        .innerJoin(agents, and(eq(agents.id, tasks.assigneeId), eq(agents.companyId, p.companyId), eq(agents.teamId, fn.teamId)))
        .where(and(eq(tasks.id, sourceTaskId), eq(tasks.companyId, p.companyId), eq(tasks.assigneeKind, "agent")));
      if (!own) throw new ForbiddenError("Verify the video from a task of its team.");
    } else if (sourceFunction !== wp.businessFunctionId) {
      const [sameTeam] = await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.id, sourceFunction), eq(businessFunctions.teamId, fn.teamId), eq(businessFunctions.companyId, p.companyId)));
      if (!sameTeam) throw new ForbiddenError("Verify the video from a task of its team.");
    }
    const type = await typeOf(tx, p.companyId, wp.typeId);
    const graph = await graphOf(tx, type);
    const stage = graph?.stages.find(({ id }) => id === wp.stageId);
    if (fn.solution !== "run-a-youtube-channel" || !fn.pipelineId || !type.isDeliverable || type.key !== "short-video" || !graph || !stage?.ownerAgentId || !isTerminal(graph, stage) || wp.closedAt) throw new ConflictError("This work product must be in its final YouTube Upload stage.");
    const approved = await approvedVersionOf(tx, p.companyId, wp.id);
    if (!approved?.assetId || approved.revisionId !== input.revisionId || (await currentDeliverableRevisionId(tx, p.companyId, wp.id)) !== input.revisionId) throw new ConflictError("Read the approved file and revision with get_work_product before recording its upload.");

    const [existing] = await tx.select().from(youtubePublications).where(eq(youtubePublications.workProductId, wp.id));
    if (existing && (existing.channelId !== input.channelId || existing.videoId !== input.videoId || existing.revisionId !== input.revisionId)) throw new ConflictError("The recorded channel, video and approved version must match.");
    const observedAt = new Date(input.observedAt);
    if (input.visibility === "scheduled" && !input.releaseAt) throw new ValidationError("Give the scheduled release time shown in Studio.");
    const releaseAt = input.releaseAt ? new Date(input.releaseAt) : null;
    if (observedAt.getTime() > Date.now() + 60_000) throw new ValidationError("Give the time you observed the video in Studio.");
    if (existing) {
      const changed = existing.visibility !== input.visibility || releaseAt?.getTime() !== existing.releaseAt?.getTime();
      const sameTime = observedAt.getTime() === existing.observedAt.getTime();
      const reversesPublication = existing.visibility === "public" && input.visibility !== "public";
      if (observedAt < existing.observedAt || (sameTime && changed) || reversesPublication) throw new ConflictError("A newer or conflicting observation is already recorded.");
    }
    if (wp.sentOutAt) {
      if (existing?.visibility === "public" && input.visibility === "public") return { completed: true, taskId: null };
      throw new ConflictError("The work product has already gone out.");
    }
    const open = (await openTasksOf(tx, p.companyId, wp.id)).filter((task) => task.workProductStageId === stage.id && !task.waitsForStage);
    const upload = open[0];
    if (!upload || open.length !== 1) throw new ConflictError("The final Upload stage needs one identifiable open upload task.");
    const locked = await lockTask(tx, p.companyId, upload.id);
    if (!locked || locked.status === "done" || locked.status === "cancelled" || locked.assigneeKind !== "agent" || locked.assigneeId !== stage.ownerAgentId) throw new ConflictError("The open task must belong to the owner of the Upload stage.");
    await deps.trust.assertInsideBoundary(p, { taskId: upload.id });
    const fromPublisher = sourceTaskId === upload.id && p.agentId === stage.ownerAgentId;
    if (!existing && !fromPublisher) {
      const matched = await legacyMatch(tx, p.companyId, fn.pipelineId, wp.id, upload.id, stage.ownerAgentId, input.videoId, input.channelId);
      if (!matched) throw new ConflictError("Confirm this video from its Upload task, or match its video ID in the team's release record or the Publisher's channel-specific Upload comment.");
    }

    const observation = { ...input, observedAt, releaseAt, sourceTaskId, sourceRunId: p.runId };
    if (!existing) {
      const inserted = await tx.insert(youtubePublications).values({ ...observation, companyId: p.companyId, workProductId }).onConflictDoNothing().returning({ id: youtubePublications.workProductId });
      if (!inserted.length) throw new ConflictError("This video is already bound to another work product.");
    } else if (observedAt > existing.observedAt) {
      await tx.update(youtubePublications).set(observation).where(eq(youtubePublications.workProductId, wp.id));
    }
    if (input.visibility !== "public") return { completed: false, taskId: upload.id };
    try {
      await deps.tasks.patch(p.companyId, upload.id, { status: "done", resolution: `Verified Public at ${input.observedAt} on https://www.youtube.com/channel/${input.channelId}: https://www.youtube.com/watch?v=${input.videoId}. ${input.evidence}` }, { kind: "agent", id: p.agentId, runId: p.runId }, { transaction: tx });
    } catch (error) {
      // A rule hold creates the approval on this transaction. Commit it before returning its refusal.
      if (error instanceof ConflictError && error.code === "held") return { held: error };
      throw error;
    }
    // Retire the Upload task's booked reminders, including those booked before Studio observations existed.
    // A wake the scheduler already claimed follows its own task-closed admission check.
    const reminders = await tx.select({ id: wakes.id }).from(wakes).where(and(
      eq(wakes.companyId, p.companyId), eq(wakes.taskId, upload.id), eq(wakes.reason, "scheduled"),
      inArray(wakes.status, ["pending", "deferred"]),
    )).for("update", { skipLocked: true });
    for (const wake of reminders) await refuseWake(tx, wake.id, "task_closed", new Date());
    return { completed: true, taskId: upload.id };
  }));
  if (result.held) throw result.held;
  return { workProductId, completed: result.completed, taskId: result.taskId };
}

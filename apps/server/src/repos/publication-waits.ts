import { agents, agentWakeupRequests as wakes, businessFunctions, deliverableTypes, documents, pipelineStages, runs, tasks, workProducts, youtubePublications as publications, type Executor } from "@hindsight-os/db";
import { type TaskListItem, WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { isPublicationCheck } from "./wakes";
import { instantOf, localParts } from "../services/routine-schedule";
import { and, asc, eq, exists, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";

/** Older Publishers saved a zoned slot and booked a check either at release or one hour afterward. A date or prose alone is ambiguous. */
function corroboratedSlot(slot: string | null, booked: string[]) {
  const m = slot?.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}) (UTC|[A-Za-z_]+(?:\/[A-Za-z_+-]+)+)$/u);
  if (!m || !booked.length) return null;
  const local = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]), hour: Number(m[4]), minute: Number(m[5]) };
  try {
    const at = instantOf(local, m[6]!);
    const zone = m[6]!;
    const readsSlot = (when: Date) => {
      const parts = localParts(when, zone);
      return (Object.keys(local) as (keyof typeof local)[]).every(k => parts[k] === local[k]);
    };
    if (!readsSlot(at)) return null; // The spring clock skipped this minute or the date is invalid.
    const midnight = instantOf({ ...local, hour: 0, minute: 0 }, zone);
    const end = instantOf({ ...local, hour: 23, minute: 59 }, zone);
    const repeated = +end - +midnight - 1439 * 60_000;
    if (repeated > 0 && (readsSlot(new Date(+at + repeated)) || readsSlot(new Date(+at - repeated)))) return null;
    const compatible = booked.map(value => new Date(value)).find(wake => {
      const delta = +wake - +at;
      return delta >= 0 && (delta < 120_000 || (delta >= 3_600_000 && delta < 3_720_000));
    });
    return compatible ? { releaseAt: at, checkAt: compatible } : null;
  } catch { return null; }
}

/** Only the current approved Upload stage with an observation or signs of a prior upload needs a publication check. */
export async function publicationWaits(db: Executor, filter: { companyId?: string; ids?: readonly string[]; after?: string; limit?: number }) {
  const reminder = db.select({ id: wakes.id }).from(wakes).where(and(eq(wakes.taskId, tasks.id),
    eq(wakes.agentId, tasks.assigneeId), eq(wakes.reason, "scheduled"), isNotNull(wakes.notBefore)));
  const previousRun = db.select({ id: runs.id }).from(runs).where(and(eq(runs.taskId, tasks.id),
    eq(runs.agentId, tasks.assigneeId), eq(runs.status, "completed")));
  const rows = await db.select({ companyId: tasks.companyId, taskId: tasks.id, agentId: agents.id, workProductId: workProducts.id,
    revisionId: documents.currentRevisionId, visibility: publications.visibility, releaseAt: publications.releaseAt, observedAt: publications.observedAt, channelId: publications.channelId, videoId: publications.videoId,
    agentName: agents.name, slot: sql<string | null>`${workProducts.fields}->>'slot'`,
    booked: sql<{ at: string; payload: Record<string, unknown> }[]>`(select coalesce(jsonb_agg(jsonb_build_object('at', w.not_before, 'payload', w.payload) order by w.not_before), '[]'::jsonb) from ${wakes} w
      where w.task_id = ${tasks.id} and w.agent_id = ${tasks.assigneeId} and w.status = 'pending'
        and w.reason = 'scheduled' and w.not_before is not null and w.refused_code is null)`,
    blockedReason: tasks.blockedReasonCode, functionStatus: businessFunctions.status, agentStatus: agents.status,
  }).from(tasks)
    .innerJoin(workProducts, and(eq(workProducts.id, tasks.workProductId), eq(workProducts.companyId, tasks.companyId), eq(workProducts.stageId, tasks.workProductStageId)))
    .innerJoin(deliverableTypes, and(eq(deliverableTypes.id, workProducts.typeId), eq(deliverableTypes.key, "short-video"), eq(deliverableTypes.isDeliverable, true)))
    .innerJoin(businessFunctions, and(eq(businessFunctions.id, workProducts.businessFunctionId), eq(businessFunctions.companyId, tasks.companyId), eq(businessFunctions.solutionKey, "run-a-youtube-channel")))
    .innerJoin(pipelineStages, and(eq(pipelineStages.id, tasks.workProductStageId), eq(pipelineStages.companyId, tasks.companyId), eq(pipelineStages.key, "upload")))
    .innerJoin(agents, and(eq(agents.id, tasks.assigneeId), eq(agents.companyId, tasks.companyId), eq(agents.id, pipelineStages.ownerAgentId)))
    .innerJoin(documents, and(eq(documents.companyId, tasks.companyId), eq(documents.ownerKind, "work_product"), eq(documents.ownerId, workProducts.id),
      eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY), eq(documents.currentRevisionId, workProducts.approvedRevisionId)))
    .leftJoin(publications, and(eq(publications.companyId, tasks.companyId), eq(publications.workProductId, workProducts.id), eq(publications.revisionId, workProducts.approvedRevisionId)))
    .where(and(isNull(workProducts.finalPolicyId), eq(tasks.assigneeKind, "agent"), inArray(tasks.status, ["todo", "in_progress"]), eq(tasks.waitsForStage, false),
      isNull(workProducts.sentOutAt), isNull(workProducts.closedAt),
      or(isNotNull(publications.workProductId), and(eq(tasks.status, "in_progress"), exists(previousRun), sql`nullif(trim(${workProducts.fields}->>'slot'), '') is not null`), exists(reminder)),
      filter.companyId ? eq(tasks.companyId, filter.companyId) : undefined, filter.ids ? inArray(tasks.id, [...filter.ids]) : undefined,
      filter.after ? gt(tasks.id, filter.after) : undefined))
    .orderBy(asc(tasks.id)).limit(filter.limit ?? filter.ids?.length ?? 100);
  return rows.map(row => {
    const legacy = row.visibility ? null : corroboratedSlot(row.slot, row.booked.map(w => w.at));
    return { ...row, plannedRelease: row.releaseAt ?? legacy?.releaseAt ?? null,
      legacyCheckAt: legacy ? legacy.checkAt : null };
  });
}

export async function publicationWaitsOf(db: Executor, companyId: string, ids: readonly string[]): Promise<Map<string, NonNullable<TaskListItem["publicationWait"]>>> {
  if (!ids.length) return new Map();
  const rows = await publicationWaits(db, { companyId, ids });
  const now = Date.now();
  // These explanations are for the dashboard only. Recovery still uses current-revision observations.
  const blocked = rows.filter(row => row.blockedReason === "supervisor_retried_failed" && !row.visibility);
  const previous = blocked.length ? await db.select({ id: publications.workProductId, revision: publications.revisionId })
    .from(publications).where(and(eq(publications.companyId, companyId), inArray(publications.workProductId, blocked.map(row => row.workProductId)))) : [];
  const oldRevision = new Map(previous.map(row => [row.id, row.revision]));
  const limitNotes = blocked.length ? await db.selectDistinct({ task: wakes.taskId }).from(wakes).where(and(
    eq(wakes.companyId, companyId), inArray(wakes.taskId, blocked.map(row => row.taskId)), eq(wakes.status, "pending"),
    eq(wakes.reason, "scheduled"), isNull(wakes.refusedCode), gt(wakes.notBefore, new Date(now)),
    sql`lower(${wakes.payload}->>'note') like '%youtube%upload limit%'`,
  )) : [];
  const uploadLimit = new Set(limitNotes.map(row => row.task));
  return new Map(rows.map((row): [string, NonNullable<TaskListItem["publicationWait"]>] => {
    const old = oldRevision.get(row.workProductId);
    if (old && old !== row.revisionId) return [row.taskId, { releaseAt: null, detail: "older_revision" }];
    if (row.agentStatus === "active") {
      const future = row.booked.filter(w => Date.parse(w.at) > now);
      if (!row.blockedReason && row.visibility === "private" && row.releaseAt && +row.releaseAt > now &&
          future.some(w => {
            const check = w.payload.publicationVerification;
            return check && typeof check === "object" && "revisionId" in check && check.revisionId === row.revisionId
              && "videoId" in check && check.videoId === row.videoId && Date.parse(w.at) === row.releaseAt?.getTime();
          })) {
        return [row.taskId, { releaseAt: row.releaseAt.toISOString(), detail: "private_release" }];
      }
      const retry = row.blockedReason === "supervisor_retried_failed" && !row.visibility && future.find(w =>
        typeof w.payload.note === "string" && /\bretry\b/i.test(w.payload.note) && /\bupload\b/i.test(w.payload.note));
      if (retry) return [row.taskId, { releaseAt: null, nextCheckAt: new Date(retry.at).toISOString(),
        detail: uploadLimit.has(row.taskId) ? "upload_limit" : "upload_retry" }];
    }
    const releaseAt = row.visibility === "scheduled" || !row.visibility ? row.plannedRelease : null;
    const check = releaseAt && +releaseAt <= now && !row.blockedReason && row.agentStatus === "active" && row.booked.find(w =>
      Date.parse(w.at) > now && Date.parse(w.at) >= +releaseAt && isPublicationCheck(w));
    return [row.taskId, { releaseAt: releaseAt?.toISOString() ?? null, ...(check && { nextCheckAt: new Date(check.at).toISOString() }) }];
  }));
}

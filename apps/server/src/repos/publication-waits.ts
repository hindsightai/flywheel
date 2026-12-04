import { agents, agentWakeupRequests as wakes, businessFunctions, deliverableTypes, documents, pipelineStages, runs, tasks, workProducts, youtubePublications as publications, type Executor } from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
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
    booked: sql<string[]>`(select coalesce(jsonb_agg(w.not_before order by w.not_before), '[]'::jsonb) from ${wakes} w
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
    .where(and(eq(tasks.assigneeKind, "agent"), inArray(tasks.status, ["todo", "in_progress"]), eq(tasks.waitsForStage, false),
      isNull(workProducts.sentOutAt), isNull(workProducts.closedAt),
      or(isNotNull(publications.workProductId), and(eq(tasks.status, "in_progress"), exists(previousRun), sql`nullif(trim(${workProducts.fields}->>'slot'), '') is not null`), exists(reminder)),
      filter.companyId ? eq(tasks.companyId, filter.companyId) : undefined, filter.ids ? inArray(tasks.id, [...filter.ids]) : undefined,
      filter.after ? gt(tasks.id, filter.after) : undefined))
    .orderBy(asc(tasks.id)).limit(filter.limit ?? filter.ids?.length ?? 100);
  return rows.map(row => {
    const legacy = row.visibility ? null : corroboratedSlot(row.slot, row.booked);
    return { ...row, plannedRelease: row.releaseAt ?? legacy?.releaseAt ?? null,
      legacyCheckAt: legacy ? legacy.checkAt : null };
  });
}

export async function publicationWaitsOf(db: Executor, companyId: string, ids: readonly string[]): Promise<Map<string, { releaseAt: string | null }>> {
  if (!ids.length) return new Map();
  const rows = await publicationWaits(db, { companyId, ids });
  return new Map(rows.map(row => [row.taskId, { releaseAt: row.visibility === "scheduled" || !row.visibility ? row.plannedRelease?.toISOString() ?? null : null }]));
}

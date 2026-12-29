import { assignmentResult } from "../repos/task-results";
import { mailRecipient } from "./mail-recipient";
import { openWorkSql, workOutcomeSql } from "./work-outcomes";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { finalStageWaits } from "./final-stage-waits";
import { holdsTaskSql } from "./interactions";
import { graphOfPipeline, isTerminal, type StageGraph } from "./work-products";
import { agents, artifacts, assets, businessFunctions, deliverableTypes, documentRevisions, documents, facts, goals, measures, pipelineStages, requestReviewObligations, runs, skills, taskInteractions, tasks, users, workProductActivity, workProducts, type Executor } from "@hindsightai/db";
import { type WorkProductListQuery, type WorkProductHistoryQuery, type WorkProductHistoryItem, type RequestReviewEvidence, type DeliverableMedia, WORK_PRODUCT_DELIVERABLE_KEY, type ActorKind, type BlockedReasonParams, type TaskListItem, type TaskGoal, type TaskStatus, type TaskWorkProduct } from "@hindsightai/shared";

// Assignment review pins the product title. Other workflows can start with a research task's name.
function assignmentTitle(completedBy: SQL) {
  return sql<string | null>`case when ${completedBy} = 'internal_assignment' then ${workProducts.title} end`;
}

export function deliverableTitleSql() {
  const owner = assignmentTitle(sql`(select t.completed_by from ${deliverableTypes} t where t.id = "work_products"."type_id")`);
  return sql<string>`coalesce(${owner}, (select nullif(trim(d.title), '') from ${documents} d
    where d.company_id = "work_products"."company_id" and d.owner_kind = 'work_product'
      and d.owner_id = "work_products"."id" and d.key = ${WORK_PRODUCT_DELIVERABLE_KEY}
      and d.current_revision_id is not null limit 1), ${workProducts.title})`;
}

/**
 * The reads behind the Work page, the work product page and the Task Board. Each one is a batch: a list of fifty
 * work products or fifty tasks is a fixed number of queries.
 */

const CLOSED: TaskStatus[] = ["done", "cancelled"];
const isOpen = (status: TaskStatus) => !CLOSED.includes(status);

export type WorkProductFilter = Omit<WorkProductListQuery, "limit">;

/** A work product with its function, its type and its stage, as one row. */
export async function listWorkProductRows(db: Executor, companyId: string, filter: WorkProductFilter, limit: number, onlyId?: string) {
  const where: SQL[] = [eq(workProducts.companyId, companyId)];
  if (onlyId) where.push(eq(workProducts.id, onlyId));
  if (filter.teamId) where.push(eq(businessFunctions.teamId, filter.teamId));
  if (filter.functionId) where.push(eq(workProducts.businessFunctionId, filter.functionId));
  if (filter.typeId) where.push(eq(workProducts.typeId, filter.typeId));
  if (filter.open !== undefined) where.push(sql`${openWorkSql()} = ${filter.open}`);
  if (filter.sentOut === true) where.push(isNotNull(workProducts.sentOutAt));
  if (filter.sentOut === false) where.push(isNull(workProducts.sentOutAt));
  const outcome = workOutcomeSql();
  // Library membership is broader than verified external publication.
  if (filter.library) where.push(sql`${deliverableTypes.isDeliverable} and (
    ${outcome}->>'status' = 'published' or
    (${deliverableTypes.completedBy} = 'internal_assignment' and ${outcome}->>'status' = 'completed'
      and ${workProducts.approvedRevisionId} is not null))`);
  if (filter.published !== undefined) where.push(sql`(${outcome}->>'status' = 'published') = ${filter.published}`);
  // A publication is sorted by its observed date, a handoff by its send time, and other work by creation.
  const order = filter.sentOut === true ? [desc(workProducts.sentOutAt), desc(workProducts.id)] : [desc(workProducts.createdAt), desc(workProducts.id)];
  if (filter.published || filter.library) order.unshift(desc(sql`(${outcome}->>'completedAt')::timestamptz`));
  if (filter.order === "active-first") {
    // Keep the open queue ahead of recent results, including across page boundaries.
    order.unshift(desc(openWorkSql()), desc(workProducts.updatedAt));
  }
  if (filter.order === "dashboard") {
    where.push(isNull(workProducts.stopReason));
    // Use the same pending-request and current-revision rules as the card itself.
    const priority = sql`case when exists (
      select 1 from ${tasks} where ${tasks.workProductId} = ${workProducts.id}
        and ${tasks.companyId} = ${workProducts.companyId} and ${tasks.status} = 'in_review'
        and (${tasks.assigneeKind} = 'user' or exists (
          select 1 from ${taskInteractions} where ${taskInteractions.taskId} = ${tasks.id}
            and ${taskInteractions.status} = 'pending' and coalesce(${taskInteractions.payload}->>'optional', '') <> 'true'
            and ${holdsTaskSql}
        ))
      ) then 0 when exists (
        select 1 from ${documents} join ${documentRevisions} on ${documentRevisions.id} = ${documents.currentRevisionId}
        where ${documents.companyId} = ${workProducts.companyId} and ${documents.ownerKind} = 'work_product'
          and ${documents.ownerId} = ${workProducts.id} and ${documents.key} = ${WORK_PRODUCT_DELIVERABLE_KEY}
          and ${documentRevisions.mediaArtifactId} is not null
      ) then 1 else 2 end`;
    order.unshift(priority, desc(workProducts.updatedAt));
  }
  return db
    .select({
      workProduct: workProducts,
      assignmentTitle: assignmentTitle(sql`${deliverableTypes.completedBy}`),
      revising: sql<boolean>`exists (select 1 from ${requestReviewObligations}
        where ${requestReviewObligations.companyId} = ${workProducts.companyId}
          and ${requestReviewObligations.workProductId} = ${workProducts.id}
          and ${requestReviewObligations.status} = 'revising')`,
      outcome,
      fn: { id: businessFunctions.id, name: businessFunctions.name, slug: businessFunctions.slug },
      type: { id: deliverableTypes.id, key: deliverableTypes.key, label: deliverableTypes.label, isDeliverable: deliverableTypes.isDeliverable, deliverableMedia: deliverableTypes.deliverableMedia, pipelineId: deliverableTypes.pipelineId, resultAfterHours: deliverableTypes.resultAfterHours },
      stage: { id: pipelineStages.id, key: pipelineStages.key, name: pipelineStages.name, position: pipelineStages.position, isTerminal: pipelineStages.isTerminal },
    })
    .from(workProducts)
    .innerJoin(businessFunctions, eq(businessFunctions.id, workProducts.businessFunctionId))
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .leftJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
    .where(and(...where))
    .orderBy(...order)
    .limit(limit)
    .offset(filter.offset ?? 0);
}
export type WorkProductListRow = Awaited<ReturnType<typeof listWorkProductRows>>[number];

export async function workProductHistoryRows(
  db: Executor, companyId: string, query: WorkProductHistoryQuery,
  before?: Pick<WorkProductHistoryItem, "finishedAt" | "id">,
): Promise<WorkProductHistoryItem[]> {
  const result = sql`projected_outcome.value`;
  const status = sql`${result}->>'status'`;
  const finish = sql`case
    when ${workProducts.stopReason} is not null then ${workProducts.closedAt}
    when ${result}->>'completedAt' is null then null
    when ${status} = 'published' then (${result}->>'completedAt')::timestamptz
    else coalesce(${workProducts.sentOutAt}, ${workProducts.closedAt}) end`;
  // A normal close records its terminal destination. The activity retains that ID even if the stage is removed.
  const outcome = sql<WorkProductHistoryItem["outcome"]>`case
    when nullif(${workProducts.stopReason}, '') is not null then 'stopped'
    when ${status} in ('published','handed_over') then 'completed'
    when exists (
      select 1 from ${workProductActivity}
      where ${workProductActivity.companyId} = ${workProducts.companyId}
        and ${workProductActivity.workProductId} = ${workProducts.id}
        and ${workProductActivity.kind} = 'closed' and ${workProductActivity.toStageId} is not null
    ) then 'completed' else 'closed' end`;
  return db.select({
    id: workProducts.id, title: workProducts.title, stageName: pipelineStages.name, outcome,
    // Format in PostgreSQL so the cursor retains all six fractional digits.
    finishedAt: sql<string>`to_char(${finish} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    stopReason: sql<string | null>`nullif(${workProducts.stopReason}, '')`,
  }).from(workProducts)
    .innerJoin(businessFunctions, eq(businessFunctions.id, workProducts.businessFunctionId))
    .leftJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
    .crossJoin(sql`lateral (select ${workOutcomeSql()} as value) projected_outcome`)
    .where(and(
      eq(workProducts.companyId, companyId), eq(businessFunctions.teamId, query.teamId), eq(workProducts.typeId, query.typeId),
      isNotNull(finish),
      query.outcome === "all" ? undefined : eq(outcome, query.outcome),
      before ? sql`(${finish}, ${workProducts.id}) < (${before.finishedAt}::timestamptz, ${before.id}::uuid)` : undefined,
    ))
    .orderBy(desc(finish), desc(workProducts.id))
    .limit(query.limit + 1);
}

export interface WorkProductTaskRow {
  id: string;
  identifier: string;
  title: string;
  status: TaskStatus;
  assigneeKind: ActorKind | null;
  assigneeId: string | null;
  workProductId: string;
  workProductStageId: string | null;
  createdAt: Date;
  completedAt: Date | null;
  blockedReasonCode: string | null;
  blockedReasonParams: BlockedReasonParams | null;
  blockedSince: Date | null;
}

/** Every task of these work products, oldest first. */
export async function tasksOfWorkProducts(db: Executor, companyId: string, workProductIds: readonly string[]): Promise<WorkProductTaskRow[]> {
  if (workProductIds.length === 0) return [];
  const rows = await db
    .select({
      id: tasks.id,
      identifier: tasks.identifier,
      title: tasks.title,
      status: tasks.status,
      assigneeKind: tasks.assigneeKind,
      assigneeId: tasks.assigneeId,
      workProductId: workProducts.id,
      workProductStageId: tasks.workProductStageId,
      createdAt: tasks.createdAt,
      completedAt: tasks.completedAt,
      blockedReasonCode: tasks.blockedReasonCode,
      blockedReasonParams: tasks.blockedReasonParams,
      blockedSince: tasks.blockedSince,
    })
    .from(workProducts)
    .innerJoin(tasks, and(eq(tasks.companyId, companyId), or(
      eq(tasks.workProductId, workProducts.id),
      and(eq(tasks.id, workProducts.createdByTaskId), isNull(tasks.workProductId),
        eq(tasks.businessFunctionId, workProducts.businessFunctionId), isNull(tasks.conversationAgentId),
        isNull(mailRecipient), assignmentResult),
    )))
    .where(and(eq(workProducts.companyId, companyId), inArray(workProducts.id, [...workProductIds])))
    .orderBy(asc(tasks.createdAt), asc(tasks.id));
  return rows;
}

/**
 * The tasks of these that a person owes: an `in_review` task with a pending request, or with a person as the assignee.
 *
 * Every request on a task asks a person (see `services/waiting.ts`). An optional request is not owed, so it is not here.
 */
export async function tasksWaitingOnPerson(db: Executor, companyId: string, rows: ReadonlyArray<{ id: string; status: TaskStatus; assigneeKind: ActorKind | null }>): Promise<Set<string>> {
  const inReview = rows.filter((row) => row.status === "in_review");
  const waiting = new Set(inReview.filter((row) => row.assigneeKind === "user").map((row) => row.id));
  const rest = inReview.filter((row) => !waiting.has(row.id)).map((row) => row.id);
  if (rest.length === 0) return waiting;
  const pending = await db
    .selectDistinct({ taskId: taskInteractions.taskId })
    .from(taskInteractions)
    .where(and(eq(taskInteractions.companyId, companyId), inArray(taskInteractions.taskId, rest), eq(taskInteractions.status, "pending"), sql`coalesce(${taskInteractions.payload}->>'optional', '') <> 'true'`, holdsTaskSql));
  for (const row of pending) waiting.add(row.taskId);
  return waiting;
}

/** The running run on each of these tasks, newest first, with its agent. */
export async function runningOnTasks(db: Executor, companyId: string, taskIds: readonly string[]) {
  if (taskIds.length === 0) return [];
  return db
    .select({ taskId: runs.taskId, agentId: agents.id, agentName: agents.name, startedAt: runs.startedAt, createdAt: runs.createdAt })
    .from(runs)
    .innerJoin(agents, eq(agents.id, runs.agentId))
    .where(and(eq(runs.companyId, companyId), inArray(runs.taskId, [...taskIds]), eq(runs.status, "running")))
    .orderBy(desc(sql`coalesce(${runs.startedAt}, ${runs.createdAt})`));
}

/**
 * The readings about these work products, newest first. A reading is about a work product when it names the work
 * product, or when it names one of its tasks. `perWorkProduct` keeps that many of each.
 */
export async function factsOfWorkProducts(db: Executor, companyId: string, workProductIds: readonly string[], perWorkProduct: number | null) {
  if (workProductIds.length === 0) return [];
  const ids = [...workProductIds];
  const owner = sql<string>`coalesce(${facts.workProductId}, ${tasks.workProductId})`;
  const ranked = db
    .select({
      id: facts.id,
      workProductId: owner.as("owner_id"),
      measureId: facts.measureId,
      measureKey: measures.key,
      measureName: measures.name,
      unit: measures.unit,
      currency: facts.currency,
      value: facts.value,
      readAt: facts.readAt,
      taskId: facts.taskId,
      rank: sql<number>`row_number() over (partition by ${owner} order by ${facts.readAt} desc, ${facts.id} desc)`.as("rank"),
    })
    .from(facts)
    .innerJoin(measures, eq(measures.id, facts.measureId))
    .leftJoin(tasks, eq(tasks.id, facts.taskId))
    .where(and(eq(facts.companyId, companyId), or(inArray(facts.workProductId, ids), inArray(tasks.workProductId, ids)),
      sql`not exists (select 1 from ${facts} newer where newer.company_id = ${facts.companyId} and newer.measure_id = ${facts.measureId} and newer.observation_key = ${facts.observationKey} and newer.revision > ${facts.revision})`))
    .as("ranked");
  const rows = await db
    .select()
    .from(ranked)
    .where(perWorkProduct === null ? undefined : sql`${ranked.rank} <= ${perWorkProduct}`)
    .orderBy(desc(ranked.readAt), desc(ranked.id));
  return rows.map((row) => ({ ...row, value: Number(row.value), readAt: row.readAt instanceof Date ? row.readAt : new Date(String(row.readAt)) }));
}

/** The artifacts of a work product: those that name it, and those of its tasks. Newest first. */
export async function artifactsOfWorkProduct(db: Executor, companyId: string, workProductId: string, taskIds: readonly string[]) {
  const mine = taskIds.length > 0 ? or(eq(artifacts.workProductId, workProductId), inArray(artifacts.taskId, [...taskIds])) : eq(artifacts.workProductId, workProductId);
  return db
    .select({ id: artifacts.id, kind: artifacts.kind, title: artifacts.title, createdAt: artifacts.createdAt, taskId: artifacts.taskId, sha256: assets.sha256 })
    .from(artifacts)
    .leftJoin(assets, eq(assets.id, artifacts.assetId))
    .where(and(eq(artifacts.companyId, companyId), mine))
    .orderBy(desc(artifacts.createdAt), desc(artifacts.id));
}

/** The required final file category. Null when the type has no final-file requirement. */
export async function deliverableMediaOf(db: Executor, companyId: string, workProductId: string): Promise<DeliverableMedia | null> {
  const [row] = await db
    .select({ media: deliverableTypes.deliverableMedia })
    .from(workProducts)
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, workProductId)))
    .limit(1);
  return (row?.media as DeliverableMedia | null | undefined) ?? null;
}

/** The word for the declared media in a sentence an agent reads. */
export const mediaWord = (media: DeliverableMedia): string => (media === "image" ? "picture" : media);

/** The declared media and the newest version of the deliverable, with the file it names. */
async function signOffFacts(db: Executor, companyId: string, workProductId: string) {
  const media = await deliverableMediaOf(db, companyId, workProductId);
  const [current] = await db
    .select({ id: documentRevisions.id, number: documentRevisions.revisionNumber, mediaArtifactId: documentRevisions.mediaArtifactId })
    .from(documents)
    .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "work_product"), eq(documents.ownerId, workProductId), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY)))
    .limit(1);
  return { media, current: current ?? null };
}

const namesNoFile = (media: DeliverableMedia) =>
  [
    `The newest version of the deliverable names no ${mediaWord(media)}.`,
    "Hand over the final file with hand_over, its path and deliverable: true.",
    "A file you hand over without the flag is a working file, and the boss never sees it as the deliverable.",
    "Then ask again.",
    "If another agent made the file, send the work product back to its stage with move_work_product.",
  ].join(" ");

/**
 * Why an agent may not yet ask a person to review this work product, or null when it may.
 *
 * For a type that declares its media, once a file of that kind hangs on the work product or its tasks, the newest
 * version must name its file. Only a hand-over with `deliverable: true` names one. A review of a script, with no file
 * yet, passes. On 2026-11-22 the page of Short 6 played a 10 s working clip for approval (MYORGA-818).
 */
export async function versionMediaRefusal(db: Executor, companyId: string, workProductId: string): Promise<string | null> {
  const { media, current } = await signOffFacts(db, companyId, workProductId);
  if (!media || current?.mediaArtifactId) return null;
  const ofWork = db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId)));
  const [file] = await db
    .select({ id: artifacts.id })
    .from(artifacts)
    .innerJoin(assets, eq(assets.id, artifacts.assetId))
    .where(and(eq(artifacts.companyId, companyId), or(eq(artifacts.workProductId, workProductId), inArray(artifacts.taskId, ofWork)), media === "file" ? undefined : sql`${assets.contentType} like ${media + "/%"}`))
    .limit(1);
  return file ? namesNoFile(media) : null;
}

/**
 * Why this work product may not be signed off, sent out or moved into its last stage, or null when it may. For a type
 * that declares its media, the newest version must name its file, whatever else hangs on the work product. A type
 * that declares none passes: a memo, an article or a post with an optional file field.
 */
export async function signOffRefusal(db: Executor, companyId: string, workProductId: string): Promise<string | null> {
  const { media, current } = await signOffFacts(db, companyId, workProductId);
  return media && !current?.mediaArtifactId ? namesNoFile(media) : null;
}

/** The versions the person sent back on any task of the work product, newest request first. */
async function sentBackVersions(db: Executor, companyId: string, workProductId: string) {
  const ofWork = db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId)));
  return db
    .select({ revisionId: sql<string | null>`${taskInteractions.payload}->>'revisionId'`, at: taskInteractions.resolvedAt, number: documentRevisions.revisionNumber, documentId: documentRevisions.documentId, mediaArtifactId: documentRevisions.mediaArtifactId })
    .from(taskInteractions)
    .innerJoin(documentRevisions, sql`${documentRevisions.id}::text = ${taskInteractions.payload}->>'revisionId'`)
    .where(and(eq(taskInteractions.companyId, companyId), inArray(taskInteractions.taskId, ofWork), eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "change_requested")))
    .orderBy(desc(taskInteractions.resolvedAt), desc(documentRevisions.revisionNumber));
}

/**
 * Why an agent may not ask again after the person asked for a change, or null when it may.
 *
 * The person sent back version R on some task of the work product. A change on a send-out cancels that task, and a
 * new task asks next, so the check reads every task of the work product. The newest version must name another file,
 * unless a version written after R says `sameFile: true`: a change of text only. On 2026-11-22 the person asked for a
 * change to Short 6, the Editor wrote new text, forgot the file, and asked again (MYORGA-801).
 */
export async function sameFileRefusal(db: Executor, companyId: string, workProductId: string): Promise<string | null> {
  const { media, current } = await signOffFacts(db, companyId, workProductId);
  if (!media || !current) return null;
  const [sent] = await sentBackVersions(db, companyId, workProductId);
  if (!sent || current.number < sent.number || current.mediaArtifactId !== sent.mediaArtifactId) return null;
  const [kept] = await db
    .select({ id: documentRevisions.id })
    .from(documentRevisions)
    .where(and(eq(documentRevisions.documentId, sent.documentId), gt(documentRevisions.revisionNumber, sent.number), eq(documentRevisions.sameFile, true)))
    .limit(1);
  if (kept) return null;
  return [
    `The boss asked for a change on version ${sent.number}.`,
    "The newest version names the same file.",
    "Hand over the new file with hand_over, its path and deliverable: true.",
    "If you changed only the text, write the version with write_deliverable and sameFile: true.",
    "Then ask again.",
  ].join(" ");
}

/**
 * For each version that says `sameFile: true`, the number of the version the person sent back before it. The person
 * reads that the file did not change on purpose (MYORGA-801).
 */
export async function sameFileAsByRevision(db: Executor, companyId: string, workProductId: string, revisions: ReadonlyArray<{ id: string; number: number; sameFile: boolean }>): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!revisions.some((revision) => revision.sameFile)) return out;
  const sent = await sentBackVersions(db, companyId, workProductId);
  for (const revision of revisions) {
    if (!revision.sameFile) continue;
    const before = sent.filter((row) => row.number < revision.number).map((row) => row.number);
    if (before.length > 0) out.set(revision.id, Math.max(...before));
  }
  return out;
}

/** The work product whose file has these bytes: a version names it, or it is a working file of a type that declares its media. Null for none. */
export async function workProductOfMedia(db: Executor, companyId: string, sha256: string): Promise<string | null> {
  const [named] = await db
    .select({ workProductId: documents.ownerId })
    .from(documentRevisions)
    .innerJoin(documents, and(eq(documents.id, documentRevisions.documentId), eq(documents.ownerKind, "work_product"), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY)))
    .innerJoin(artifacts, eq(artifacts.id, documentRevisions.mediaArtifactId))
    .innerJoin(assets, eq(assets.id, artifacts.assetId))
    .where(and(eq(documentRevisions.companyId, companyId), eq(assets.sha256, sha256)))
    .limit(1);
  if (named) return named.workProductId;
  // A working file, such as a draft handed over without the flag, of a work product whose type declares its media.
  const owner = sql<string>`coalesce(${artifacts.workProductId}, ${tasks.workProductId})`;
  const [working] = await db
    .select({ workProductId: owner })
    .from(artifacts)
    .innerJoin(assets, eq(assets.id, artifacts.assetId))
    .leftJoin(tasks, eq(tasks.id, artifacts.taskId))
    .innerJoin(workProducts, sql`${workProducts.id} = coalesce(${artifacts.workProductId}, ${tasks.workProductId})`)
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .where(and(eq(artifacts.companyId, companyId), eq(assets.sha256, sha256), isNotNull(deliverableTypes.deliverableMedia)))
    .limit(1);
  return working?.workProductId ?? null;
}

/**
 * The version of the deliverable the person approved last, with the file it names. Null until a person approves one.
 * The publish step uploads this asset and no other file.
 */
export async function approvedVersionOf(db: Executor, companyId: string, workProductId: string): Promise<{ revisionId: string; number: number; mediaArtifactId: string | null; assetId: string | null; sha256: string | null } | null> {
  const [row] = await db
    .select({ revisionId: documentRevisions.id, number: documentRevisions.revisionNumber, mediaArtifactId: documentRevisions.mediaArtifactId, assetId: artifacts.assetId, sha256: assets.sha256 })
    .from(workProducts)
    .innerJoin(documentRevisions, eq(documentRevisions.id, workProducts.approvedRevisionId))
    .leftJoin(artifacts, eq(artifacts.id, documentRevisions.mediaArtifactId))
    .leftJoin(assets, eq(assets.id, artifacts.assetId))
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, workProductId)))
    .limit(1);
  return row ?? null;
}

/** The newest version of a work product's deliverable. Null when nobody wrote it yet. */
export async function currentDeliverableRevisionId(db: Executor, companyId: string, workProductId: string): Promise<string | null> {
  const [row] = await db
    .select({ revisionId: documents.currentRevisionId })
    .from(documents)
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "work_product"), eq(documents.ownerId, workProductId), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY)))
    .limit(1);
  return row?.revisionId ?? null;
}

/** The newest version of the deliverable of a task's work product. Null for a task outside a work product, or none written. */
export async function currentDeliverableRevisionOfTask(db: Executor, companyId: string, taskId: string, options: { lock?: boolean } = {}): Promise<{ workProductId: string; revisionId: string } | null> {
  const [found] = await db
    .select({ workProductId: tasks.workProductId, documentId: documents.id })
    .from(tasks)
    .innerJoin(documents, and(eq(documents.companyId, tasks.companyId), eq(documents.ownerKind, "work_product"), eq(documents.ownerId, tasks.workProductId), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY)))
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)))
    .limit(1);
  if (!found) return null;
  /*
   * `lock`: the document row stays locked to the caller's commit, so no new version lands between the check and the yes.
   * Every transaction locks the work product row before its deliverable's row. A version write does, and so does
   * this read, so the two never wait on each other in a circle.
   */
  if (options.lock && found.workProductId) await db.select({ id: workProducts.id }).from(workProducts).where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, found.workProductId))).for("update");
  const read = db.select({ revisionId: documents.currentRevisionId }).from(documents).where(eq(documents.id, found.documentId)).limit(1);
  const [doc] = options.lock ? await read.for("update") : await read;
  const row = doc ? { workProductId: found.workProductId, revisionId: doc.revisionId } : null;
  return row?.workProductId && row.revisionId ? { workProductId: row.workProductId, revisionId: row.revisionId } : null;
}

/** How much of a text a card preview carries: enough for a heading and a first paragraph. */
const PREVIEW_CHARS = 2000;

export interface WorkProductPreviewRow {
  title: string | null;
  text: string;
  by: string | null;
  mediaArtifactId: string | null;
}

/**
 * What a gallery card draws for each work product: the opening of its deliverable document and who wrote its current
 * version, and the picture or video that version names.
 *
 * A work product from before the deliverable document has none. Its newest text or document artifact stands in, so an
 * old card still shows its words. Two queries for any number of work products.
 */
export async function previewsOfWorkProducts(db: Executor, companyId: string, ids: readonly string[]): Promise<Map<string, WorkProductPreviewRow>> {
  const previews = new Map<string, WorkProductPreviewRow>();
  if (ids.length === 0) return previews;
  const [docs, older] = await Promise.all([
    db
      .select({ ownerId: documents.ownerId, title: documents.title, text: sql<string>`left(${documentRevisions.body}, ${PREVIEW_CHARS})`, by: agents.name, mediaArtifactId: documentRevisions.mediaArtifactId })
      .from(documents)
      .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
      .leftJoin(agents, and(eq(documentRevisions.authorKind, "agent"), eq(agents.id, documentRevisions.authorId)))
      .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "work_product"), inArray(documents.ownerId, [...ids]), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY))),
    db
      .select({ workProductId: artifacts.workProductId, title: artifacts.title, text: sql<string | null>`left(coalesce(${artifacts.body}, ${documentRevisions.body}), ${PREVIEW_CHARS})`, by: agents.name })
      .from(artifacts)
      .leftJoin(documents, eq(documents.id, artifacts.documentId))
      .leftJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
      .leftJoin(agents, eq(agents.id, artifacts.producedByAgentId))
      .where(and(eq(artifacts.companyId, companyId), inArray(artifacts.workProductId, [...ids]), inArray(artifacts.kind, ["text", "document"])))
      .orderBy(desc(artifacts.createdAt), desc(artifacts.id)),
  ]);
  for (const id of ids) {
    const doc = docs.find((row) => row.ownerId === id);
    // The card plays the file the newest version names, as the review page does. Nothing else (MYORGA-818).
    const old = doc ? undefined : older.find((row) => row.workProductId === id && row.text);
    if (!doc && !old) continue;
    previews.set(id, {
      title: doc?.title ?? old?.title ?? null,
      text: doc?.text ?? old?.text ?? "",
      by: doc?.by ?? old?.by ?? null,
      mediaArtifactId: doc?.mediaArtifactId ?? null,
    });
  }
  return previews;
}

/** The stages of a pipeline, first stage first, each with the name of its owner and the slug of its skill. */
export async function stagesWithOwners(db: Executor, pipelineId: string) {
  return db
    .select({ id: pipelineStages.id, key: pipelineStages.key, name: pipelineStages.name, position: pipelineStages.position, isTerminal: pipelineStages.isTerminal, ownerAgentId: pipelineStages.ownerAgentId, ownerAgentName: agents.name, description: pipelineStages.description, skillSlug: skills.slug })
    .from(pipelineStages)
    .leftJoin(agents, eq(agents.id, pipelineStages.ownerAgentId))
    .leftJoin(skills, eq(skills.id, pipelineStages.skillId))
    .where(eq(pipelineStages.pipelineId, pipelineId))
    .orderBy(asc(pipelineStages.position), asc(pipelineStages.key));
}

/** The stage names by id, for the activity's from and to. */
export async function stageNames(db: Executor, stageIds: readonly string[]): Promise<Map<string, string>> {
  if (stageIds.length === 0) return new Map();
  const rows = await db.select({ id: pipelineStages.id, name: pipelineStages.name }).from(pipelineStages).where(inArray(pipelineStages.id, [...stageIds]));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** The names of these agents and people, keyed `kind:id`. A system actor has no name. */
export async function actorNames(db: Executor, companyId: string, actors: ReadonlyArray<{ kind: ActorKind; id: string }>): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const agentIds = [...new Set(actors.filter((actor) => actor.kind === "agent").map((actor) => actor.id))];
  const userIds = [...new Set(actors.filter((actor) => actor.kind === "user").map((actor) => actor.id))];
  const [agentRows, userRows] = await Promise.all([
    agentIds.length > 0 ? db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.companyId, companyId), inArray(agents.id, agentIds))) : Promise.resolve([]),
    userIds.length > 0 ? db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, userIds)) : Promise.resolve([]),
  ]);
  for (const row of agentRows) names.set(`agent:${row.id}`, row.name);
  for (const row of userRows) names.set(`user:${row.id}`, row.name);
  return names;
}

/**
 * What every task read adds: the work product of each task, and whether it waits on a person. Two queries for a
 * page of any size.
 */
export async function taskReadsOf(
  db: Executor,
  companyId: string,
  rows: ReadonlyArray<{ id: string; status: TaskStatus; assigneeKind: ActorKind | null; workProductId: string | null; goalId?: string | null }>,
): Promise<Map<string, { finalStageWait?: NonNullable<TaskListItem["finalStageWait"]>; workProduct: TaskWorkProduct | null; waitsOnPerson: boolean; goal: TaskGoal | null }>> {
  const workProductIds = [...new Set(rows.flatMap((row) => (row.workProductId ? [row.workProductId] : [])))];
  const goalIds = [...new Set(rows.flatMap((row) => (row.goalId ? [row.goalId] : [])))];
  const [waiting, named, goalRows, finalWaits] = await Promise.all([
    tasksWaitingOnPerson(db, companyId, rows),
    workProductIds.length > 0
      ? db
          .select({ id: workProducts.id, title: workProducts.title, typeLabel: deliverableTypes.label, stageId: workProducts.stageId, stageName: pipelineStages.name })
          .from(workProducts)
          .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
          .leftJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
          .where(and(eq(workProducts.companyId, companyId), inArray(workProducts.id, workProductIds)))
      : Promise.resolve([]),
    goalIds.length > 0
      ? db.select({ id: goals.id, measureKey: goals.measureKey, target: goals.target, endOn: goals.endOn, status: goals.status }).from(goals).where(and(eq(goals.companyId, companyId), inArray(goals.id, goalIds)))
      : Promise.resolve([]),
    finalStageWaits(db, { companyId, ids: rows.filter(row => row.workProductId).map(row => row.id) }),
  ]);
  const checks = new Map(finalWaits.filter(row => !row.accepted).map(row => [row.taskId, {
    policyId: row.policyId, evidenceType: row.evidenceType, revisionId: row.revisionId,
    observationId: row.current?.id ?? null, ownerId: row.agentId, waitsOnBoss: row.definition.reporter === "person",
    nextCheckAt: row.bookedAt && row.agentStatus === "active" && row.functionStatus !== "paused" ? new Date(row.bookedAt).toISOString() : null,
  }]));
  const byId = new Map(named.map((row) => [row.id, row]));
  const goalById = new Map(goalRows.map((row) => [row.id, { id: row.id, measureKey: row.measureKey, target: row.target, endOn: row.endOn, proposed: row.status === "proposed" }]));
  return new Map(
    rows.map((row) => {
      const workProduct = row.workProductId ? byId.get(row.workProductId) : undefined;
      const finalStageWait = checks.get(row.id);
      return [row.id, { ...(finalStageWait ? { finalStageWait } : {}), workProduct: workProduct ? { id: workProduct.id, title: workProduct.title, typeLabel: workProduct.typeLabel, stageId: workProduct.stageId, stageName: workProduct.stageName } : null, waitsOnPerson: waiting.has(row.id) || finalStageWait?.waitsOnBoss === true, goal: row.goalId ? (goalById.get(row.goalId) ?? null) : null }];
    }),
  );
}

export { isOpen };

/**
 * How many finished work products of the function wait to go out. A work product waits when it is open, and a
 * request to send it out waits for the person, or it is in the last stage of its type.
 */
export async function waitingToGoOut(db: Executor, companyId: string, functionId: string): Promise<number> {
  const open = await db
    .select({ id: workProducts.id, stageId: workProducts.stageId, pipelineId: deliverableTypes.pipelineId })
    .from(workProducts)
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.businessFunctionId, functionId), isNull(workProducts.sentOutAt), isNull(workProducts.closedAt)));
  if (open.length === 0) return 0;
  const asked = await db
    .selectDistinct({ workProductId: tasks.workProductId })
    .from(taskInteractions)
    .innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "pending"), sql`${taskInteractions.payload}->'effect'->>'kind' = 'send_out'`, inArray(tasks.workProductId, open.map((row) => row.id))));
  const held = new Set(asked.map((row) => row.workProductId));
  const graphs = new Map<string, StageGraph | null>();
  for (const pipelineId of new Set(open.flatMap((row) => (row.pipelineId ? [row.pipelineId] : [])))) graphs.set(pipelineId, await graphOfPipeline(db, pipelineId));
  const inLastStage = (row: (typeof open)[number]) => {
    const graph = row.pipelineId ? graphs.get(row.pipelineId) : null;
    const stage = graph?.stages.find((candidate) => candidate.id === row.stageId);
    return graph && stage ? isTerminal(graph, stage) : false;
  };
  return open.filter((row) => held.has(row.id) || inLastStage(row)).length;
}

/** Evidence comes from the exact stored revision and its media artifact. */
export async function deliverableReviewEvidence(
  db: Executor, companyId: string, workProductId: string, revisionId: string,
): Promise<Omit<RequestReviewEvidence, "effectKind" | "previewUrl"> | null> {
  const [row] = await db.select({
    revisionId: documentRevisions.id, revisionNumber: documentRevisions.revisionNumber,
    mediaArtifactId: documentRevisions.mediaArtifactId, assetId: assets.id,
  }).from(documents)
    .innerJoin(documentRevisions, and(eq(documentRevisions.documentId, documents.id), eq(documentRevisions.companyId, companyId)))
    .leftJoin(artifacts, and(eq(artifacts.id, documentRevisions.mediaArtifactId), eq(artifacts.companyId, companyId)))
    .leftJoin(assets, and(eq(assets.id, artifacts.assetId), eq(assets.companyId, companyId)))
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "work_product"),
      eq(documents.ownerId, workProductId), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY), eq(documentRevisions.id, revisionId)));
  return row ? { ...row, workProductId } : null;
}

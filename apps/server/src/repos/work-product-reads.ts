import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { agents, artifacts, businessFunctions, deliverableTypes, documentRevisions, documents, facts, goals, measures, pipelineStages, runs, taskInteractions, tasks, users, workProducts, type Executor } from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY, mediaKindOf, mediaOfVersion, type ActorKind, type BlockedReasonParams, type TaskGoal, type TaskStatus, type TaskWorkProduct } from "@hindsight-os/shared";

/**
 * The reads behind the Work page, the work product page and the Task Board. Each one is a batch: a list of fifty
 * work products or fifty tasks is a fixed number of queries.
 */

const CLOSED: TaskStatus[] = ["done", "cancelled"];
const isOpen = (status: TaskStatus) => !CLOSED.includes(status);

export interface WorkProductFilter {
  teamId?: string;
  functionId?: string;
  typeId?: string;
  /** true: not sent out and not closed. false: sent out or closed. */
  open?: boolean;
  /** true: sent out. false: not sent out. */
  sentOut?: boolean;
}

/** A work product with its function, its type and its stage, as one row. */
export async function listWorkProductRows(db: Executor, companyId: string, filter: WorkProductFilter, limit: number, onlyId?: string) {
  const where: SQL[] = [eq(workProducts.companyId, companyId)];
  if (onlyId) where.push(eq(workProducts.id, onlyId));
  if (filter.teamId) where.push(eq(businessFunctions.teamId, filter.teamId));
  if (filter.functionId) where.push(eq(workProducts.businessFunctionId, filter.functionId));
  if (filter.typeId) where.push(eq(workProducts.typeId, filter.typeId));
  if (filter.open === true) where.push(isNull(workProducts.sentOutAt), isNull(workProducts.closedAt));
  if (filter.open === false) where.push(or(isNotNull(workProducts.sentOutAt), isNotNull(workProducts.closedAt))!);
  if (filter.sentOut === true) where.push(isNotNull(workProducts.sentOutAt));
  if (filter.sentOut === false) where.push(isNull(workProducts.sentOutAt));
  // Published work reads the newest sent out first. Every other list reads the newest first.
  const order = filter.sentOut === true ? [desc(workProducts.sentOutAt), desc(workProducts.id)] : [desc(workProducts.createdAt), desc(workProducts.id)];
  return db
    .select({
      workProduct: workProducts,
      fn: { id: businessFunctions.id, name: businessFunctions.name, slug: businessFunctions.slug },
      type: { id: deliverableTypes.id, key: deliverableTypes.key, label: deliverableTypes.label, isDeliverable: deliverableTypes.isDeliverable, pipelineId: deliverableTypes.pipelineId },
      stage: { id: pipelineStages.id, key: pipelineStages.key, name: pipelineStages.name, position: pipelineStages.position, isTerminal: pipelineStages.isTerminal },
    })
    .from(workProducts)
    .innerJoin(businessFunctions, eq(businessFunctions.id, workProducts.businessFunctionId))
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .leftJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
    .where(and(...where))
    .orderBy(...order)
    .limit(limit);
}
export type WorkProductListRow = Awaited<ReturnType<typeof listWorkProductRows>>[number];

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
      workProductId: tasks.workProductId,
      workProductStageId: tasks.workProductStageId,
      createdAt: tasks.createdAt,
      completedAt: tasks.completedAt,
      blockedReasonCode: tasks.blockedReasonCode,
      blockedReasonParams: tasks.blockedReasonParams,
      blockedSince: tasks.blockedSince,
    })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), inArray(tasks.workProductId, [...workProductIds])))
    .orderBy(asc(tasks.createdAt), asc(tasks.id));
  return rows.map((row) => ({ ...row, workProductId: row.workProductId! }));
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
    .where(and(eq(taskInteractions.companyId, companyId), inArray(taskInteractions.taskId, rest), eq(taskInteractions.status, "pending"), sql`coalesce(${taskInteractions.payload}->>'optional', '') <> 'true'`));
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
      value: facts.value,
      readAt: facts.readAt,
      taskId: facts.taskId,
      rank: sql<number>`row_number() over (partition by ${owner} order by ${facts.readAt} desc, ${facts.id} desc)`.as("rank"),
    })
    .from(facts)
    .innerJoin(measures, eq(measures.id, facts.measureId))
    .leftJoin(tasks, eq(tasks.id, facts.taskId))
    .where(and(eq(facts.companyId, companyId), or(inArray(facts.workProductId, ids), inArray(tasks.workProductId, ids))))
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
    .select({ id: artifacts.id, kind: artifacts.kind, title: artifacts.title, createdAt: artifacts.createdAt, taskId: artifacts.taskId })
    .from(artifacts)
    .where(and(eq(artifacts.companyId, companyId), mine))
    .orderBy(desc(artifacts.createdAt), desc(artifacts.id));
}

/** The words a refusal uses for each kind of media. */
const MEDIA_NOUN = { video: "video", image: "picture" } as const;

/**
 * Why an agent may not yet ask a person to approve this work product, or null when it may.
 *
 * A type with a file field delivers a file. When the work product holds a video or a picture, the newest version of
 * its deliverable must have one of its own: one uploaded after the version before it (`mediaOfVersion`). On
 * 2026-11-22 the Editor recorded version 10 of Short 6 and uploaded no video for it. The person was asked to approve
 * version 10 and saw the older video (MYORGA-801).
 */
export async function versionMediaRefusal(db: Executor, companyId: string, workProductId: string): Promise<string | null> {
  const [type] = await db
    .select({ fields: deliverableTypes.fields })
    .from(workProducts)
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, workProductId)))
    .limit(1);
  if (!(type?.fields ?? []).some((field) => (field as { kind?: string }).kind === "file")) return null;
  const ofWork = db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProductId)));
  const [revisions, media] = await Promise.all([
    db
      .select({ number: documentRevisions.revisionNumber, createdAt: documentRevisions.createdAt })
      .from(documentRevisions)
      .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
      .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "work_product"), eq(documents.ownerId, workProductId), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY))),
    db
      .select({ id: artifacts.id, kind: artifacts.kind, createdAt: artifacts.createdAt })
      .from(artifacts)
      .where(and(eq(artifacts.companyId, companyId), or(eq(artifacts.workProductId, workProductId), inArray(artifacts.taskId, ofWork)), inArray(artifacts.kind, ["image", "video"]))),
  ]);
  const kind = mediaKindOf(media);
  const newest = Math.max(0, ...revisions.map((revision) => revision.number));
  if (!kind || newest === 0 || mediaOfVersion(revisions, media, newest)) return null;
  const noun = MEDIA_NOUN[kind];
  const latest = media.filter((row) => row.kind === kind).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]!;
  const at = latest.createdAt.toISOString();
  return [
    `Version ${newest} of the deliverable has no ${noun} of its own.`,
    `No ${noun} was uploaded after version ${newest - 1}.`,
    `The newest ${noun} is from ${at.slice(0, 10)} ${at.slice(11, 16)} UTC, so the person would see an older ${noun} under version ${newest}.`,
    "Upload the file with hand_over and its path, or attach it with attach_file to a task of this work product.",
    "Then ask again.",
    "If another agent made the file, send the work product back to its stage with move_work_product.",
  ].join(" ");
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
 * version, and the picture or video of that version.
 *
 * A work product from before the deliverable document has none. Its newest text or document artifact stands in, so an
 * old card still shows its words. Four queries for any number of work products.
 */
export async function previewsOfWorkProducts(db: Executor, companyId: string, ids: readonly string[]): Promise<Map<string, WorkProductPreviewRow>> {
  const previews = new Map<string, WorkProductPreviewRow>();
  if (ids.length === 0) return previews;
  const [docs, media, older, revisions] = await Promise.all([
    db
      .select({ ownerId: documents.ownerId, title: documents.title, text: sql<string>`left(${documentRevisions.body}, ${PREVIEW_CHARS})`, by: agents.name })
      .from(documents)
      .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
      .leftJoin(agents, and(eq(documentRevisions.authorKind, "agent"), eq(agents.id, documentRevisions.authorId)))
      .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "work_product"), inArray(documents.ownerId, [...ids]), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY))),
    db
      .select({ id: artifacts.id, kind: artifacts.kind, createdAt: artifacts.createdAt, workProductId: artifacts.workProductId, by: agents.name })
      .from(artifacts)
      .leftJoin(agents, eq(agents.id, artifacts.producedByAgentId))
      .where(and(eq(artifacts.companyId, companyId), inArray(artifacts.workProductId, [...ids]), inArray(artifacts.kind, ["image", "video"])))
      .orderBy(desc(artifacts.createdAt), desc(artifacts.id)),
    db
      .select({ workProductId: artifacts.workProductId, title: artifacts.title, text: sql<string | null>`left(coalesce(${artifacts.body}, ${documentRevisions.body}), ${PREVIEW_CHARS})`, by: agents.name })
      .from(artifacts)
      .leftJoin(documents, eq(documents.id, artifacts.documentId))
      .leftJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
      .leftJoin(agents, eq(agents.id, artifacts.producedByAgentId))
      .where(and(eq(artifacts.companyId, companyId), inArray(artifacts.workProductId, [...ids]), inArray(artifacts.kind, ["text", "document"])))
      .orderBy(desc(artifacts.createdAt), desc(artifacts.id)),
    db
      .select({ ownerId: documents.ownerId, number: documentRevisions.revisionNumber, createdAt: documentRevisions.createdAt })
      .from(documentRevisions)
      .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
      .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "work_product"), inArray(documents.ownerId, [...ids]), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY))),
  ]);
  for (const id of ids) {
    const doc = docs.find((row) => row.ownerId === id);
    const files = media.filter((row) => row.workProductId === id);
    /*
     * A card shows the newest version. With a deliverable document, its picture or video is the one of that version,
     * and none when that version has none (MYORGA-801). A work product without the document shows its newest file.
     */
    const versions = revisions.filter((row) => row.ownerId === id);
    const newest = Math.max(0, ...versions.map((row) => row.number));
    const picture = doc && newest > 0 ? mediaOfVersion(versions, files, newest) : files[0];
    const old = doc ? undefined : older.find((row) => row.workProductId === id && row.text);
    if (!doc && !picture && !old) continue;
    previews.set(id, {
      title: doc?.title ?? old?.title ?? null,
      text: doc?.text ?? old?.text ?? "",
      by: doc?.by ?? old?.by ?? picture?.by ?? null,
      mediaArtifactId: picture?.id ?? null,
    });
  }
  return previews;
}

/** The stages of a pipeline, first stage first, with the owner's name. */
export async function stagesWithOwners(db: Executor, pipelineId: string) {
  return db
    .select({ id: pipelineStages.id, key: pipelineStages.key, name: pipelineStages.name, position: pipelineStages.position, isTerminal: pipelineStages.isTerminal, ownerAgentId: pipelineStages.ownerAgentId, ownerAgentName: agents.name })
    .from(pipelineStages)
    .leftJoin(agents, eq(agents.id, pipelineStages.ownerAgentId))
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
): Promise<Map<string, { workProduct: TaskWorkProduct | null; waitsOnPerson: boolean; goal: TaskGoal | null }>> {
  const workProductIds = [...new Set(rows.flatMap((row) => (row.workProductId ? [row.workProductId] : [])))];
  const goalIds = [...new Set(rows.flatMap((row) => (row.goalId ? [row.goalId] : [])))];
  const [waiting, named, goalRows] = await Promise.all([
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
  ]);
  const byId = new Map(named.map((row) => [row.id, row]));
  const goalById = new Map(goalRows.map((row) => [row.id, { id: row.id, measureKey: row.measureKey, target: row.target, endOn: row.endOn, proposed: row.status === "proposed" }]));
  return new Map(
    rows.map((row) => {
      const workProduct = row.workProductId ? byId.get(row.workProductId) : undefined;
      return [row.id, { workProduct: workProduct ? { id: workProduct.id, title: workProduct.title, typeLabel: workProduct.typeLabel, stageId: workProduct.stageId, stageName: workProduct.stageName } : null, waitsOnPerson: waiting.has(row.id), goal: row.goalId ? (goalById.get(row.goalId) ?? null) : null }];
    }),
  );
}

export { isOpen };

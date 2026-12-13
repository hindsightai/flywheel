import { findTask, type TaskRow } from "../repos/tasks";
import { requireAttachable } from "./attached-documents";
import { findWorkProduct } from "../repos/work-products";
import { agents, artifacts, businessFunctions, documentRevisions, documents, pipelineStages, tasks, workProducts, type Executor } from "@hindsight-os/db";
import { type ReviewScope, WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { and, eq, isNull, notInArray } from "drizzle-orm";
import { ConflictError, ForbiddenError } from "../errors";
import { mailRecipient } from "../repos/mail-recipient";

const denied = () => new ForbiddenError("This task cannot request this decision. Use an assigned task of this product and team.");

/** A legacy task-only document decision must not substitute for a product checkpoint. */
export async function requireIndependentReviewTask(db: Executor, companyId: string, task: TaskRow | null) {
  const visited = new Set<string>();
  while (task && !visited.has(task.id)) {
    if (task.workProductId) throw new ConflictError("Use request_review with a product_checkpoint scope and the revision you checked, or name an owned task_artifact.");
    visited.add(task.id);
    task = task.parentTaskId ? await findTask(db, companyId, task.parentTaskId) : null;
  }
}

export async function resolveReviewScope(db: Executor, companyId: string, agentId: string, sourceId: string, scope: ReviewScope) {
  const taskOf = async (id: string) => (await db.select({ task: tasks, recipient: mailRecipient }).from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, id))))[0];
  const source = await taskOf(sourceId);
  if (!source || source.task.assigneeKind !== "agent" || source.task.assigneeId !== agentId ||
    ["done", "cancelled"].includes(source.task.status)) throw denied();
  if (scope.kind === "task_artifact") {
    const [artifact] = await db.select().from(artifacts).where(and(eq(artifacts.companyId, companyId),
      eq(artifacts.taskId, sourceId), eq(artifacts.id, scope.artifactId)));
    if (!artifact) throw denied();
    const [canonical] = await db.select({ id: documents.id }).from(documents)
      .leftJoin(documentRevisions, eq(documentRevisions.documentId, documents.id))
      .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "work_product"),
        eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY), artifact.documentId ? eq(documents.id, artifact.documentId) : eq(documentRevisions.mediaArtifactId, artifact.id))).limit(1);
    if (canonical || artifact.deliveryRevisionId) throw new ConflictError("Use product_checkpoint for the canonical deliverable.");
    if (artifact.documentId) await requireAttachable(db, companyId, [artifact.documentId], { kind: "agent", id: agentId });
    const [document] = artifact.documentId ? await db.select({ title: documents.title, revisionId: documentRevisions.id, body: documentRevisions.body })
      .from(documents).innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
      .where(and(eq(documents.companyId, companyId), eq(documents.id, artifact.documentId))).for("update") : [];
    if (artifact.documentId && !document) throw new ConflictError("The artifact document is unavailable.");
    return { kind: scope.kind, task: source.task, artifact, document } as const;
  }
  await findWorkProduct(db, companyId, scope.workProductId, { lock: true });
  const [work] = await db.select({ product: workProducts, teamId: businessFunctions.teamId,
    ownerId: pipelineStages.ownerAgentId }).from(workProducts)
    .innerJoin(businessFunctions, eq(businessFunctions.id, workProducts.businessFunctionId))
    .leftJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
    .innerJoin(agents, and(eq(agents.id, agentId), eq(agents.companyId, companyId),
      eq(agents.teamId, businessFunctions.teamId), eq(agents.status, "active")))
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, scope.workProductId)));
  if (!work) throw denied();
  let ancestor = source;
  const visited = new Set<string>();
  while (!ancestor.task.workProductId) {
    if (visited.has(ancestor.task.id) || !ancestor.task.parentTaskId ||
        (ancestor.task.businessFunctionId && ancestor.task.businessFunctionId !== work.product.businessFunctionId)) throw denied();
    visited.add(ancestor.task.id);
    const parent = await taskOf(ancestor.task.parentTaskId);
    if (!parent || parent.recipient !== source.recipient) throw denied();
    ancestor = parent;
  }
  if (ancestor.task.workProductId !== work.product.id) throw denied();
  if (work.product.closedAt || work.product.stageId !== scope.stageId) throw new ConflictError("This checkpoint closed. Read the current product and stage before requesting review.");
  const candidates = await db.select({ task: tasks, recipient: mailRecipient }).from(tasks)
    .innerJoin(agents, and(eq(agents.id, tasks.assigneeId), eq(agents.teamId, work.teamId), eq(agents.status, "active")))
    .where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, work.product.id),
      scope.stageId ? eq(tasks.workProductStageId, scope.stageId) : isNull(tasks.workProductStageId), eq(tasks.waitsForStage, false), eq(tasks.assigneeKind, "agent"), notInArray(tasks.status, ["done", "cancelled"])));
  const eligible = candidates.filter(row => row.recipient === source.recipient);
  const owned = eligible.filter(row => row.task.assigneeId === work.ownerId);
  const matches = owned.length ? owned : eligible;
  if (matches.length !== 1) throw new ConflictError("The current product checkpoint needs one assigned stage task for this recipient.");
  return { kind: scope.kind, task: matches[0]!.task } as const;
}

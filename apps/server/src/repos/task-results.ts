import { taskResults, tasks, workProducts, workProductRevisionSources, documents, documentRevisions, type Executor } from "@hindsightai/db";
import { and, eq, inArray, sql, type SQLWrapper } from "drizzle-orm";
import { outsideDeliveryRecords } from "./assignment-review";
import { mailRecipient } from "./mail-recipient";
import { ConflictError } from "../errors";

// For queries whose outer relation is work_products. A reference conveys no ownership.
export const assignmentResultFor = (work: { companyId: SQLWrapper; id: SQLWrapper; createdByTaskId: SQLWrapper }) => sql<boolean>`exists (
  select 1 from ${taskResults} b join ${tasks} t on t.id=b.task_id and t.company_id=b.company_id
  where b.company_id=${work.companyId} and b.work_product_id=${work.id}
    and b.task_id=${work.createdByTaskId} and b.binding_kind='producer'
    and t.work_product_id is null and t.conversation_agent_id is null)`;

export const assignmentResult = assignmentResultFor(workProducts);

export async function producerOf(tx: Executor, companyId: string, productId: string) {
  const [row] = await tx.select({ taskId: tasks.id, key: taskResults.resultKey, functionId: tasks.businessFunctionId,
    publicIdentifier: sql<string | null>`case when ${mailRecipient} is null then ${tasks.identifier} end`,
    stage: tasks.workProductId, conversation: tasks.conversationAgentId }).from(taskResults)
    .innerJoin(tasks, and(eq(tasks.id, taskResults.taskId), eq(tasks.companyId, companyId)))
    .where(and(eq(taskResults.companyId, companyId), eq(taskResults.workProductId, productId), eq(taskResults.bindingKind, "producer")));
  return row && { ...row, mode: row.stage ? "stage" : row.conversation ? "conversation" : "assignment" };
}

export async function resultForWrite(tx: Executor, companyId: string, taskId: string, key: string) {
  const [row] = await tx.select({ product: workProducts, kind: taskResults.bindingKind }).from(taskResults)
    .innerJoin(workProducts, and(eq(workProducts.id, taskResults.workProductId), eq(workProducts.companyId, companyId)))
    .where(and(eq(taskResults.companyId, companyId), eq(taskResults.taskId, taskId), eq(taskResults.resultKey, key))).for("update");
  if (row && (row.kind !== "producer" || row.product.createdByTaskId !== taskId))
    throw new ConflictError("Only the producer can edit this result.");
  return row?.product;
}

export async function validateSources(tx: Executor, companyId: string, taskId: string, ids: string[]) {
  if (!ids.length) return;
  const readable = await tx.select({ id: documents.currentRevisionId }).from(documents)
    .innerJoin(documentRevisions, and(eq(documentRevisions.id, documents.currentRevisionId),
      eq(documentRevisions.documentId, documents.id), eq(documentRevisions.companyId, companyId)))
    .where(and(
    sql`${documents.sourceTrust}->>'state' is distinct from 'quarantined'`,
    sql`length(trim(${documentRevisions.body})) > 0`,
    eq(documents.companyId, companyId), eq(documents.ownerKind, "task"), eq(documents.ownerId, taskId),
    outsideDeliveryRecords, inArray(documents.currentRevisionId, ids))).for("share");
  if (readable.length !== ids.length) throw new ConflictError("Choose distinct, current source revisions from this task.");
}

export async function bindSources(tx: Executor, companyId: string, taskId: string, outputRevisionId: string, ids: string[]) {
  if (!ids.length) return;
  await validateSources(tx, companyId, taskId, ids);
  await tx.insert(workProductRevisionSources).values(ids.map((sourceRevisionId, ordinal) =>
    ({ companyId, outputRevisionId, sourceRevisionId, ordinal })));
}

export async function sourceIds(tx: Executor, companyId: string, revisionId: string) {
  const edges = workProductRevisionSources;
  const rows = await tx.select({ id: edges.sourceRevisionId }).from(edges)
    .where(and(eq(edges.companyId, companyId), eq(edges.outputRevisionId, revisionId)))
    .orderBy(edges.ordinal);
  return rows.map(row => row.id);
}

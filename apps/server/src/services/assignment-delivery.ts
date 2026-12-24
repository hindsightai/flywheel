import { createHash } from "node:crypto";
import { and, eq, asc } from "drizzle-orm";
import { workProducts, artifacts, assets, type Executor } from "@hindsightai/db";
import type { DeliverySpecV1 } from "@hindsightai/shared";
import { ConflictError } from "../errors";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import type { TaskRow } from "../repos/tasks";

export const SPEC = "assignment-delivery-v1";
export const REVIEW = "assignment-review-v1";
export const PREFIX = "delivery-v1/";
export const digest = (data:unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
export interface SpecRecord {spec:DeliverySpecV1; operationId:string; reason:string; baseRevisionId:string|null}
export async function deliveryDocument<T>(tx:Executor, task:TaskRow, key:string) {
  const doc = await findDocumentByOwnerKey(tx, task.companyId, "task", task.id, key);
  if (!doc?.currentRevisionId) return null;
  const rev = await findRevisionById(tx, task.companyId, doc.currentRevisionId);
  if (!rev) throw new ConflictError("Missing delivery record");
  return { revisionId:rev.id, value:JSON.parse(rev.body) as T };
}

export async function deliveryInventory(tx:Executor, task:TaskRow) {
  const record=await deliveryDocument<SpecRecord>(tx,task,SPEC);
  const spec=record?.value.spec;
  const products=await tx.select().from(workProducts).where(and(eq(workProducts.companyId,task.companyId),
    eq(workProducts.createdByTaskId,task.id))).orderBy(asc(workProducts.id));
  const items=[];
  for(const product of products) {
    if(!product.externalRef?.startsWith(PREFIX)) continue;
    const key=product.externalRef.slice(PREFIX.length);
    const doc=await findDocumentByOwnerKey(tx,task.companyId,"work_product",product.id,"deliverable");
    const rev=doc?.currentRevisionId ? await findRevisionById(tx,task.companyId,doc.currentRevisionId) : null;
    const [file]=rev?.mediaArtifactId ? await tx.select({assetId:assets.id,sha256:assets.sha256,filename:assets.originalFilename})
      .from(artifacts).innerJoin(assets,eq(assets.id,artifacts.assetId)).where(and(eq(artifacts.id,rev.mediaArtifactId),
        eq(artifacts.workProductId,product.id),eq(assets.companyId,task.companyId))) : [];
    items.push({key,title:product.title,workProductId:product.id,revisionId:rev?.id??null,
      file:file??null, readable:!!rev && (rev.mediaArtifactId ? !!file : !!rev.body.trim()),
      stopped:!!product.stopReason,closed:!!product.closedAt});
  }
  return {spec:spec??null,revisionId:record?.revisionId??null,items};
}

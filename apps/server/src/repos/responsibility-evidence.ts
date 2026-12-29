import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, isNotNull, or, sql } from "drizzle-orm";
import { agents, businessFunctions, documents, documentRevisions, routines, routineTriggers, taskActivity, tasks, teams, type Executor } from "@hindsightai/db";
import type { DeliverySpecV1 } from "@hindsightai/shared";
import type { TaskRow } from "./tasks";
import { hasResponsibilityContract } from "./assignment-origin";

const digest = (data:unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
type Ongoing = Extract<DeliverySpecV1["responsibility"], {kind:"ongoing"}>;

export function activeMember(companyId:string, teamId:string) {
  return and(eq(agents.companyId, companyId), eq(agents.teamId, teamId), eq(agents.status, "active"), isNull(agents.pausedAt));
}

// Only include the scoped decision and the live trigger. Never include a public
// endpoint, secret, or the changing tick time in a review or its fingerprint.
async function readOperation(tx:Executor, task:TaskRow, duty:Ongoing, lock:boolean) {
  const { companyId, businessFunctionId, teamId } = task;
  if (!businessFunctionId || !teamId || !task.assigneeId) return null;
  const ownerQuery = tx.select({ lead:teams.leadAgentId, pipeline:businessFunctions.pipelineId })
    .from(businessFunctions).innerJoin(teams,eq(teams.id,businessFunctions.teamId))
    .innerJoin(agents,eq(agents.id,teams.leadAgentId))
    .where(and(eq(businessFunctions.companyId,companyId),eq(businessFunctions.id,businessFunctionId),
      eq(teams.id,teamId),eq(teams.companyId,companyId),eq(teams.leadAgentId,task.assigneeId),activeMember(companyId,teamId)));
  const [owner] = await (lock ? ownerQuery.for("share") : ownerQuery);
  if (!owner?.pipeline) return null;
  const decisionQuery = tx.select({ id:documents.id, title:documents.title, revisionId:documentRevisions.id,
    number:documentRevisions.revisionNumber, body:documentRevisions.body })
    .from(documents).innerJoin(documentRevisions,and(eq(documentRevisions.id,documents.currentRevisionId),
      eq(documentRevisions.documentId,documents.id),eq(documentRevisions.companyId,companyId)))
    .where(and(eq(documents.companyId,companyId),eq(documents.ownerKind,"pipeline"),eq(documents.ownerId,owner.pipeline),
      eq(documentRevisions.id,duty.decisionRevisionId ?? ""),eq(documentRevisions.authorKind,"agent"),eq(documentRevisions.authorId,task.assigneeId)));
  const [decision] = duty.decisionRevisionId ? await (lock ? decisionQuery.for("share") : decisionQuery) : [];
  const triggerQuery = tx.select({ id:routineTriggers.id, routineId:routines.id, owner:agents.id,
    instructions:routines.instructions, kind:routineTriggers.kind,schedule:routineTriggers.schedule })
    .from(routineTriggers).innerJoin(routines,eq(routines.id,routineTriggers.routineId))
    .innerJoin(agents,eq(agents.id,routines.agentId))
    .where(and(eq(routineTriggers.companyId,companyId),eq(routineTriggers.id,duty.nextTriggerId),
      eq(routines.companyId,companyId),eq(routines.businessFunctionId,businessFunctionId),isNull(routines.keptKey),
      eq(routines.enabled,true),eq(routineTriggers.enabled,true),activeMember(companyId,teamId),
      or(and(eq(routineTriggers.kind,"schedule"),isNotNull(routineTriggers.nextDueAt)),
         and(eq(routineTriggers.kind,"public"),isNotNull(routineTriggers.publicId),isNotNull(routineTriggers.secretHash)))));
  const [trigger] = await (lock ? triggerQuery.for("share") : triggerQuery);
  return {lead:owner.lead,decision:decision ?? null,trigger:trigger ?? null};
}

export async function responsibilityEvidence(tx:Executor, task:TaskRow, spec:DeliverySpecV1|null, lock:boolean) {
  const duty = spec?.responsibility;
  if (!duty && !await hasResponsibilityContract(tx,task)) return null;
  const created = and(eq(taskActivity.taskId,tasks.id),eq(taskActivity.companyId,task.companyId),eq(taskActivity.kind,"created"));
  const children = await tx.select({taskId:tasks.id,status:tasks.status,closedAt:tasks.completedAt,
    title:tasks.title,resolution:tasks.resolution}).from(tasks)
    .where(and(eq(tasks.companyId,task.companyId),eq(tasks.parentTaskId,task.id),eq(tasks.returnMode,"parent")))
    .orderBy(asc(tasks.id));
  const detached = await tx.select({taskId:tasks.id,title:tasks.title,
    reason:sql<string>`${taskActivity.data}->>'independenceReason'`}).from(tasks).innerJoin(taskActivity,created)
    .where(and(eq(tasks.companyId,task.companyId),eq(tasks.returnMode,"record"),
      sql`${taskActivity.data}->>'originatingRootId' = ${task.id}`)).orderBy(asc(tasks.id));
  const ids = children.map(c=>c.taskId);
  const revisions = ids.length ? await tx.select({taskId:documentRevisions.taskId,id:documentRevisions.id})
    .from(documentRevisions).innerJoin(documents,and(eq(documents.id,documentRevisions.documentId),
      eq(documents.companyId,task.companyId),eq(documents.currentRevisionId,documentRevisions.id)))
    .where(and(eq(documentRevisions.companyId,task.companyId),inArray(documentRevisions.taskId,ids)))
    .orderBy(asc(documentRevisions.id)) : [];
  const returns = children.map(c=>({...c,closedAt:c.closedAt?.toISOString() ?? null,
    revisions:revisions.filter(r=>r.taskId===c.taskId).map(r=>r.id)}));
  const consideredReturns = returns.length ? digest(returns) : undefined;
  const operation = duty?.kind === "ongoing" ? await readOperation(tx,task,duty,lock) : null;
  return {returns,detached,consideredReturns,operation,
    fingerprint:digest([duty,consideredReturns,detached,operation?.lead,operation?.decision?.revisionId,operation?.trigger])};
}

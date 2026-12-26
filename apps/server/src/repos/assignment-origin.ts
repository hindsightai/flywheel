import { ConflictError } from "../errors";
import { and, eq, sql } from "drizzle-orm";
import { taskActivity, taskResults, tasks, type Executor } from "@hindsightai/db";

/** The original assignee survives later task reassignment and changes to the team roster. */
export async function originalAssignmentLead(db: Executor, companyId: string, functionId: string) {
  const rows = await db.select({ data: taskActivity.data }).from(taskActivity)
    .innerJoin(tasks, and(eq(tasks.companyId, companyId), eq(tasks.id, taskActivity.taskId)))
    .where(and(eq(taskActivity.companyId, companyId), eq(tasks.businessFunctionId, functionId),
      eq(taskActivity.kind, "created"), sql`${taskActivity.data}->>'directAssignment' = 'true'`))
    .limit(2);
  if (rows.length !== 1 || rows[0]!.data.directAssignment !== true) return null;
  const assignee = rows[0]!.data.assignee as { kind?: unknown; id?: unknown } | null;
  return assignee?.kind === "agent" && typeof assignee.id === "string" ? assignee.id : null;
}

export const DELIVERY_MODE = "delivery-v1";
export function classifyOrigin(data: Record<string,unknown>, delivered: boolean) {
  if (data.assignmentMode !== undefined) {
    if (data.directAssignment !== true || data.assignmentMode !== DELIVERY_MODE)
      throw new ConflictError("Unsupported assignment mode. Check the task creation record before retrying.");
    return "commissioned";
  }
  return delivered ? "correction" : data.directAssignment === true ? "legacy-direct" : "ordinary";
}

const deliveredChild = (company: string | typeof taskActivity.companyId, task: string | typeof taskActivity.taskId) => sql<boolean>`exists (
    select 1 from ${taskResults} producer
    join ${taskResults} ref on ref.work_product_id=producer.work_product_id and ref.company_id=producer.company_id
    join ${tasks} coordinator on coordinator.id=ref.task_id and coordinator.company_id=ref.company_id
    where producer.company_id=${company} and producer.task_id=${task} and producer.binding_kind='producer'
      and ref.binding_kind='reference' and coordinator.status='done')`;
export const commissioned = sql`${taskActivity.data} @> ${JSON.stringify({directAssignment:true,assignmentMode:DELIVERY_MODE})}::jsonb`;
export const deliveryCandidate = sql`(${commissioned} or (not (${taskActivity.data} ? 'assignmentMode') and ${deliveredChild(taskActivity.companyId, taskActivity.taskId)}))`;

export async function deliveryOrigin(db: Executor, companyId: string, taskId: string) {
  const [created] = await db.select({ data: taskActivity.data, delivered: deliveredChild(companyId, taskId) }).from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId), eq(taskActivity.kind, "created")))
    .limit(1);
  return created ? classifyOrigin(created.data, created.delivered) : "ordinary";
}

export async function usesDelivery(db: Executor, companyId: string, taskId: string) {
  const origin = await deliveryOrigin(db, companyId, taskId);
  return origin === "commissioned" || origin === "correction";
}

import { ConflictError } from "../errors";
import { and, eq, inArray, sql } from "drizzle-orm";
import { agents, businessFunctions, inboxSubjects, taskActivity, taskResults, tasks, type Executor } from "@hindsightai/db";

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
export type AssignmentOrigin = "ordinary" | "legacy-direct" | "commissioned" | "correction";

/** Join the tenant's created activity first. A missing creation (left join) is ordinary. */
export const originSql = sql<AssignmentOrigin | "invalid">`case
  when ${taskActivity.data} @> ${JSON.stringify({directAssignment: true, assignmentMode: DELIVERY_MODE})}::jsonb then 'commissioned'
  when ${taskActivity.data} ? 'assignmentMode' then 'invalid'
  when exists (
    select 1 from ${taskResults} producer
    join ${taskResults} ref on ref.work_product_id=producer.work_product_id and ref.company_id=producer.company_id
    join ${tasks} coordinator on coordinator.id=ref.task_id and coordinator.company_id=ref.company_id
    where producer.company_id=${taskActivity}.company_id and producer.task_id=${taskActivity}.task_id and producer.binding_kind='producer'
      and ref.binding_kind='reference' and coordinator.status='done') then 'correction'
  when ${taskActivity.data}->'directAssignment' = 'true'::jsonb then 'legacy-direct'
  else 'ordinary' end`;

export const deliveryCandidate = inArray(originSql, ["commissioned", "correction", "invalid"]);

export async function deliveryOrigin(db: Executor, companyId: string, taskId: string): Promise<AssignmentOrigin> {
  const [created] = await db.select({ origin: originSql }).from(taskActivity)
    .where(and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, taskId), eq(taskActivity.kind, "created")))
    .limit(1);
  if (created?.origin === "invalid")
    throw new ConflictError("Unsupported assignment mode. Check the task creation record before retrying.");
  return created?.origin ?? "ordinary";
}

export function isDelivery(origin: AssignmentOrigin) {
  return origin === "commissioned" || origin === "correction";
}

export async function usesDelivery(db: Executor, companyId: string, taskId: string) {
  return isDelivery(await deliveryOrigin(db, companyId, taskId));
}

type Worker = Pick<typeof tasks.$inferSelect, "assigneeKind" | "assigneeId" | "businessFunctionId">;

export function workerChanged(current: Worker, changes: Partial<Worker>) {
  return (changes.assigneeKind !== undefined && changes.assigneeKind !== current.assigneeKind)
    || (changes.assigneeId !== undefined && changes.assigneeId !== current.assigneeId)
    || (changes.businessFunctionId !== undefined && changes.businessFunctionId !== current.businessFunctionId);
}

/** A delegated producer can legitimately change hands before its first delivery. */
export async function verifyReopen(db: Executor, task: typeof tasks.$inferSelect, origin: "commissioned" | "correction") {
  const { companyId, businessFunctionId, assigneeId } = task;
  const [member] = assigneeId && businessFunctionId && task.assigneeKind === "agent" ? await db.select({ id: agents.id })
    .from(agents).innerJoin(businessFunctions, and(eq(businessFunctions.id, businessFunctionId),
      eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, agents.teamId)))
    .innerJoin(taskActivity, and(eq(taskActivity.companyId, companyId), eq(taskActivity.taskId, task.id), eq(taskActivity.kind, "created")))
    .where(and(eq(agents.id, assigneeId), eq(agents.companyId, companyId), inArray(agents.status, ["active", "paused"]),
      origin === "commissioned" ? sql`${taskActivity.data}->'assignee' @> ${JSON.stringify({kind: "agent", id: assigneeId})}::jsonb` : undefined,
      sql`not exists (select 1 from ${inboxSubjects} s join ${tasks} t on t.id=s.task_id and t.company_id=s.company_id
        where s.company_id=${companyId} and s.assignment_id=${task.id} and t.conversation_agent_id is distinct from ${agents.id})`)) : [];
  if (!member) throw new ConflictError("Check the assignment worker, function and conversation before reopening.");
}

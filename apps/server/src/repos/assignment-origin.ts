import { ConflictError } from "../errors";
import { and, eq, inArray, sql } from "drizzle-orm";
import { specifiedStaff } from "./assignment-review";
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

// Preflight checks the active set. Reopening checks the same evidence for
// one locked historical task, whose producer may differ from its coordinator.
export function assignmentOwners(db: Executor, task?: Pick<typeof tasks.$inferSelect, "companyId" | "id">) {
  return db.execute<{company_id: string; identifier: string; origin: string; reasons: string[]}>(sql`
    with active as (
      select t.*, ${originSql} as origin, ${taskActivity.data}->'assignee' as original
      from flywheel.tasks t join ${taskActivity}
        on ${taskActivity.taskId}=t.id and ${taskActivity.companyId}=t.company_id and ${taskActivity.kind}='created'
      where ${task ? sql`t.company_id=${task.companyId} and t.id=${task.id}` : sql`t.status not in ('done','cancelled')`} and ${deliveryCandidate}
    )
    select t.company_id, t.identifier, t.origin, array_remove(array[
      case when t.origin='invalid' then 'unknown mode' end,
      case when t.origin='commissioned' and ((t.original->>'kind') is distinct from 'agent' or (t.original->>'id') is distinct from t.assignee_id::text) then 'creation' end,
      case when a.id is null or a.status not in ('active','paused') then 'team or worker' end,
      case when exists (select from flywheel.inbox_subjects s join flywheel.tasks c on c.id=s.task_id and c.company_id=t.company_id
        where s.company_id=t.company_id and s.assignment_id=t.id and c.conversation_agent_id is distinct from a.id) then 'recipient' end,
      case when exists (select from (${specifiedStaff}) member where not exists (
        select from flywheel.agents m where m.company_id=t.company_id and m.team_id=f.team_id
          and m.id::text=member.id and m.status='active' and m.paused_at is null
          and m.id is distinct from f.lead_agent_id and m.id<>t.assignee_id)) then 'staffing' end,
      case when t.origin='commissioned' and first.owner_agent_id is distinct from t.assignee_id then 'first stage' end
    ], null) as reasons
    from active t left join flywheel.business_functions f on f.company_id=t.company_id and f.id=t.business_function_id
      left join flywheel.agents a on a.id=t.assignee_id and t.assignee_kind='agent' and a.company_id=t.company_id and a.team_id=f.team_id
      left join lateral (select s.owner_agent_id from flywheel.pipeline_stages s join flywheel.deliverable_types dt
        on dt.company_id=s.company_id and dt.pipeline_id=s.pipeline_id where dt.company_id=t.company_id
        and dt.business_function_id=f.id and dt.completed_by='internal_assignment' order by s.position limit 1) first on true`);
}

/** Only new commissions opt in. Never infer the contract from today's installation settings. */
export const responsibilityCreation = and(eq(taskActivity.kind, "created"),
  sql`${taskActivity.data} @> ${JSON.stringify({
    directAssignment: true, assignmentMode: DELIVERY_MODE, responsibilityVersion: 1,
  })}::jsonb`);

export async function hasResponsibilityContract(tx: Executor, task: Pick<typeof tasks.$inferSelect, "companyId" | "id">) {
  const [created] = await tx.select({ id: taskActivity.id }).from(taskActivity)
    .where(and(eq(taskActivity.companyId, task.companyId), eq(taskActivity.taskId, task.id), responsibilityCreation))
    .limit(1);
  return !!created;
}

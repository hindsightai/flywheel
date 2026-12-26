// Read-only preflight. Historical corrections belong to the producer, which
// need not be the coordinator or the worker who originally delegated it.
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { createDatabase, taskActivity } from "@hindsightai/db";
import { deliveryCandidate, originSql } from "../src/repos/assignment-origin";

if (!process.env.FLYWHEEL_DATABASE_URL) throw Error("Set FLYWHEEL_DATABASE_URL to the deployment to inspect");
const client = postgres(process.env.FLYWHEEL_DATABASE_URL, { max: 1 });
try {
  const rows = await createDatabase(client).execute(sql`
    with active as (
      select t.*, ${originSql} as origin, ${taskActivity.data}->'assignee' as original
      from flywheel.tasks t join ${taskActivity}
        on ${taskActivity.taskId}=t.id and ${taskActivity.companyId}=t.company_id and ${taskActivity.kind}='created'
      where t.status not in ('done','cancelled') and ${deliveryCandidate}
    )
    select t.company_id, t.identifier, t.origin, array_remove(array[
      case when t.origin='invalid' then 'unknown mode' end,
      case when t.origin='commissioned' and (t.original->>'id') is distinct from t.assignee_id::text then 'creation' end,
      case when a.id is null or a.status not in ('active','paused') then 'team or worker' end,
      case when exists (select from flywheel.inbox_subjects s join flywheel.tasks c on c.id=s.task_id and c.company_id=t.company_id
        where s.company_id=t.company_id and s.assignment_id=t.id and c.conversation_agent_id is distinct from a.id) then 'recipient' end,
      case when exists (select from flywheel.documents d join flywheel.document_revisions v on v.id=d.current_revision_id
        cross join lateral jsonb_array_elements_text(v.body::jsonb->'spec'->'agentIds') member(id)
        where d.company_id=t.company_id and d.owner_kind='task' and d.owner_id=t.id and d.key='assignment-delivery-v1'
          and not exists (select from flywheel.agents m where m.company_id=t.company_id and m.team_id=f.team_id
            and m.id::text=member.id and m.status='active' and m.id<>f.lead_agent_id)) then 'staffing' end,
      case when t.origin='commissioned' and first.owner_agent_id is distinct from t.assignee_id then 'first stage' end
    ], null) as reasons
    from active t left join flywheel.business_functions f on f.company_id=t.company_id and f.id=t.business_function_id
      left join flywheel.agents a on a.id=t.assignee_id and t.assignee_kind='agent' and a.company_id=t.company_id and a.team_id=f.team_id
      left join lateral (select s.owner_agent_id from flywheel.pipeline_stages s join flywheel.deliverable_types dt
        on dt.company_id=s.company_id and dt.pipeline_id=s.pipeline_id where dt.company_id=t.company_id
        and dt.business_function_id=f.id and dt.completed_by='internal_assignment' order by s.position limit 1) first on true`);
  const blocked = rows.filter(row => Array.isArray(row.reasons) && row.reasons.length);
  console.log(JSON.stringify({ inspected: rows.length, blocked }));
  if (blocked.length) process.exitCode = 1;
} finally {
  await client.end();
}

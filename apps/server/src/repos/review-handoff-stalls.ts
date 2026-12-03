import {
  agents, agentWakeupRequests, businessFunctions, documentRevisions, documents, runs, supervisorActions, taskActivity, taskRelations, tasks,
  type Executor,
} from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { sql } from "drizzle-orm";

interface HandoffStall {
  taskId: string;
  taskIdentifier: string;
  blockedTaskId: string;
  blockedTaskIdentifier: string;
  refusedWakeId: string;
  episode: string;
}

/** Find the oldest unpaged handoff of this team. Admission checks the live edges when it refuses a wake, which can be later than enqueue. */
export async function nextReviewHandoffStall(db: Executor, companyId: string, teamId: string, threshold: Date, checkCount: number) {
  const checkOnly = sql`r.status = 'completed'
    and r.effects @> '{"taskPatches":0,"documents":0,"childTasks":0,"blocked":false,"reviewRequested":false}'::jsonb
    and ((r.effects->>'comments')::int > 0 or r.effects @> '{"wakeScheduled":true}'::jsonb)`;
  const rows = await db.execute(sql`
    select review.id as "taskId", review.identifier as "taskIdentifier",
           author.id as "blockedTaskId", author.identifier as "blockedTaskIdentifier",
           wake.id as "refusedWakeId", episode.key as episode
    from ${taskRelations} edge
    join ${tasks} author on author.id = edge.related_task_id and author.assignee_kind = 'agent'
    join ${tasks} review on review.id = edge.task_id
    join ${agents} owner on review.assignee_kind = 'agent' and owner.id = review.assignee_id and owner.id <> author.assignee_id
    left join ${businessFunctions} fn on fn.id = review.business_function_id
    -- block_task can open a blocker without a wake_id. Admission leaves that row in place on repeat refusals.
    cross join lateral (
      select w.id, w.resolved_at from ${agentWakeupRequests} w
      where w.task_id = author.id and w.agent_id = author.assignee_id
        and w.status = 'refused' and w.refused_code = 'dependency' and w.resolved_at >= edge.created_at
        and not exists (select 1 from ${runs} resumed where resumed.task_id = author.id and resumed.started_at > w.resolved_at)
        and not exists (
          select 1 from ${taskActivity} changed where changed.created_at > w.resolved_at
            and ((changed.task_id = author.id and changed.kind = 'assigned')
              or (changed.task_id in (author.id, review.id) and changed.kind = 'status_changed'
                  and changed.data->>'before' in ('done','cancelled')))
        )
      order by w.resolved_at, w.id limit 1
    ) wake
    cross join lateral (
      select count(*) as n, bool_and(coalesce(r.check_only, false)) as all_checks, min(r.started_at) as oldest
      from (
        select r.started_at, (${checkOnly}) as check_only from ${runs} r where r.task_id = review.id
        order by r.created_at desc, r.id desc limit ${checkCount}
      ) r
    ) checks
    cross join lateral (
      select greatest(edge.created_at, review.updated_at, author.updated_at,
        (select max(a.created_at) from ${taskActivity} a where a.task_id in (review.id, author.id)
          and a.kind in ('assigned','status_changed','priority_changed','parent_changed','project_changed',
                         'relation_added','relation_removed','transitioned','reopened','promoted')
          and a.data->>'auto' is distinct from 'true'),
        (select max(v.created_at) from ${documentRevisions} v join ${documents} d on d.id = v.document_id
          where v.company_id = edge.company_id and (v.task_id in (review.id, author.id)
            or (d.owner_kind = 'task' and d.owner_id in (review.id, author.id))
            or (d.owner_kind = 'work_product' and d.owner_id in (review.work_product_id, author.work_product_id) and d.key = ${WORK_PRODUCT_DELIVERABLE_KEY}))),
        (select max(r.finished_at) from ${runs} r where r.task_id = review.id and (${checkOnly}) is not true)
      ) as since
    ) progress
    cross join lateral (select concat(edge.id, ':', extract(epoch from progress.since)) as key) episode
    where edge.company_id = ${companyId} and edge.kind = 'blocks'
      and coalesce(fn.team_id, owner.team_id) = ${teamId}
      and review.status not in ('done','cancelled') and author.status not in ('done','cancelled')
      and review.conversation_agent_id is null and author.conversation_agent_id is null
      and not exists (
        select 1 from ${taskRelations} other join ${tasks} blocker on blocker.id = other.task_id
        where other.related_task_id = author.id and other.kind = 'blocks' and other.id <> edge.id and blocker.status not in ('done','cancelled')
      )
      and checks.n = ${checkCount} and checks.all_checks and checks.oldest >= date_trunc('milliseconds', progress.since)
      and greatest(progress.since, wake.resolved_at) <= ${threshold.toISOString()}::timestamptz
      and not exists (
        select 1 from ${supervisorActions} page where page.task_id = review.id and page.code = 'supervisor_paged'
          and page.params->>'handoffEpisode' = episode.key
      )
    order by progress.since, edge.id limit 1
  `);
  return (rows as unknown as HandoffStall[])[0];
}

import { assignmentResultFor } from "./task-results";
import { workProducts, type Executor } from "@hindsightai/db";
import type { WorkOutcome } from "@hindsightai/shared";
import { and, eq, sql, type SQLWrapper } from "drizzle-orm";

/** All readers share this projection, including SQL filters applied before pagination. */
export function workOutcomeSql(workId: SQLWrapper = sql`"flywheel"."work_products"."id"`) {
  const utc = (value: SQLWrapper) => sql`to_char(${value} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
  return sql<WorkOutcome>`(
    select jsonb_build_object(
      'status', result.status,
      'publicationExpected', facts.publication,
      'delivery', case when binding.scope is not null then jsonb_build_object(
        'operation', binding.scope->>'operation', 'destination', binding.scope->>'destination',
        'account', binding.scope->>'account', 'actor', binding.scope->>'actor',
        'blocker', coalesce(w.delivery_authorization->>'blocker',binding.scope->>'blocker'), 'verifiedAt', attempt.delivery_verification->>'verifiedAt') end,
      'open', w.stop_reason is null and case when result.status in ('authorized','blocked','uncertain') then true
        when result.status = 'draft_uploaded' then facts.publication
        when facts.publication then result.status <> 'published'
        else result.status <> 'handed_over' and w.sent_out_at is null and w.closed_at is null end,
      'revisionId', w.approved_revision_id,
      'handedOverAt', ${utc(sql`facts.handed_at`)},
      'scheduledFor', case when result.status = 'scheduled' then facts.schedule end,
      'completedAt', ${utc(sql`(case when result.status = 'published' then coalesce(ir.created_at,e.observed_at,legacy.published_at)
        when result.status = 'draft_uploaded' and not facts.publication then (attempt.delivery_verification->>'verifiedAt')::timestamptz
        when result.status = 'completed' and facts.assignment then w.first_delivered_at
        when result.status = 'completed' then coalesce(e.observed_at,w.closed_at,w.sent_out_at)
        when result.status = 'handed_over' and not facts.publication then facts.handed_at end)`)},
      'publicationTimePrecision', case when result.status = 'published'
        then coalesce(e.source_record->>'publicationTimePrecision', 'instant') end,
      'confirmedAt', case when result.status in ('published','completed') then ${utc(sql`coalesce(ir.created_at,e.recorded_at,legacy.recorded_at)`)} end,
      'confirmedBy', case when result.status in ('published','completed') then coalesce(ir.released_by,e.actor_id,legacy.author_id) end,
      'externalReference', case when result.status = 'draft_uploaded' then attempt.delivery_verification->>'remoteReference'
        when result.status in ('published','scheduled')
        then coalesce(e.values->>'externalReference',e.target->>(v.definition#>>'{publicLink,identityField}'),
          (select string_agg(entry.value, ' / ' order by entry.key)
           from jsonb_each_text(e.target) entry where entry.key <> 'revisionId' and not coalesce(v.definition->'boundValues', '{}'::jsonb) ? entry.key)) end,
      'canConfirmPublication', result.status = 'handed_over' and w.approved_revision_id is not null
        and coalesce((v.definition#>>'{receipt,afterHandoff}')::boolean,false)
    )
    from flywheel.work_products w
    join flywheel.deliverable_types t on t.id = w.type_id and t.company_id = w.company_id
    left join flywheel.work_product_internal_releases ir on ir.revision_id=w.approved_revision_id
      and ir.company_id=w.company_id and ir.work_product_id=w.id and w.stage_id is null and w.final_policy_id is null
    left join flywheel.final_stage_policies p on p.id = w.final_policy_id
      and p.company_id = w.company_id and p.type_id = t.id
    left join flywheel.evidence_type_versions v on v.id = p.evidence_version_id
    left join flywheel.work_evidence_targets target on target.work_product_id = w.id and target.policy_id = p.id
    left join flywheel.work_product_evidence e on e.id = target.observation_id and e.work_product_id = w.id and e.policy_id = p.id
    left join flywheel.artifacts handoff on handoff.work_product_id = w.id
      and handoff.company_id = w.company_id and handoff.delivery_revision_id = w.approved_revision_id
    cross join lateral (select case when w.approved_revision_id::text = w.delivery_authorization->>'revisionId'
      then w.delivery_authorization->'scope' end as scope) binding
    left join lateral (
      select i.id, i.delivery_verification from flywheel.tool_invocations i
      where binding.scope is not null and i.company_id = w.company_id and i.delivery_work_product_id = w.id
        and i.delivery_revision_id = w.approved_revision_id and i.delivery_scope = binding.scope
      order by i.created_at desc, i.id desc limit 1
    ) attempt on true
    left join lateral (
      select d_rev.author_id, d_rev.created_at as recorded_at, parsed.published_at
      from flywheel.documents d
      join flywheel.document_revisions d_rev on d_rev.id = d.current_revision_id and d_rev.document_id = d.id
      cross join lateral (select case when d_rev.body is json object then d_rev.body::jsonb end as receipt) data
      cross join lateral (select case when pg_input_is_valid(data.receipt->>'publishedAt','timestamp with time zone')
        and data.receipt->>'publishedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
        then (data.receipt->>'publishedAt')::timestamptz end as published_at) parsed
      where w.final_policy_id is null and w.sent_out_at is not null and w.approved_revision_id is not null
        and d.owner_kind = 'work_product' and d.owner_id = w.id and d.company_id = w.company_id
        and d.key = 'publication-receipt' and d.source_trust is null and d_rev.author_kind = 'user' and d_rev.author_id is not null
        and data.receipt->>'kind' = 'publication' and data.receipt->>'workProductId' = w.id::text
        and data.receipt->>'revisionId' = w.approved_revision_id::text and parsed.published_at <= now()
        and exists (select 1 from jsonb_array_elements(t.work_memory_policy->'terminals') m
          where t.work_memory_policy->>'mode' <> 'disabled' and m->>'stageId' = w.stage_id::text
            and m->>'outcome' = 'published' and m->>'evidence' = 'approved_summary')
    ) legacy on true
    cross join lateral (select
      coalesce(t.completed_by = 'internal_assignment' and w.final_policy_id is null and
        ${assignmentResultFor({ companyId: sql`w.company_id`, id: sql`w.id`, createdByTaskId: sql`w.created_by_task_id` })},false) as assignment,
      ir.revision_id is not null or coalesce(t.completed_by = 'publish',false)
        or exists (select 1 from jsonb_array_elements(t.work_memory_policy->'terminals') m
          where t.work_memory_policy->>'mode' <> 'disabled' and m->>'stageId' = w.stage_id::text and m->>'outcome' = 'published')
        or coalesce(v.definition#>>'{receipt,kind}' = 'publication',false) as publication,
      case when w.delivery_authorization is not null
        and w.delivery_authorization->>'revisionId' is not distinct from w.approved_revision_id::text then
          coalesce(handoff.created_at, case when w.sent_out_at is not null and exists (
            select 1 from flywheel.work_product_activity a where a.work_product_id = w.id
              and a.company_id = w.company_id and a.kind = 'sent_out') then w.sent_out_at end)
        end as handed_at,
      e.values @> (v.definition->'acceptedValues') as accepted,
      w.approved_revision_id = e.revision_id as delivered_revision,
      e.values->>coalesce(v.definition->>'scheduledForField',
        (select rule->>'valueField' from jsonb_array_elements(v.definition->'requiredWhen') rule
         where rule->>'value' = 'scheduled' and rule->>'valueField' = v.definition->>'nextCheckField'
           and e.values->(rule->>'field') = rule->'value' limit 1)) as schedule
    ) facts
    cross join lateral (select case
      when w.stop_reason is not null then 'unverified'
      when ir.revision_id is not null or legacy.published_at is not null or (facts.publication and facts.delivered_revision and facts.accepted
        and binding.scope->>'operation' is distinct from 'upload_draft') then 'published'
      when binding.scope->>'operation' = 'upload_draft' and attempt.delivery_verification->>'remoteReference' is not null then 'draft_uploaded'
      when attempt.id is not null and attempt.delivery_verification is null then 'uncertain'
      when binding.scope is not null and (binding.scope->>'method' = 'blocked' or w.delivery_authorization->>'blocker' is not null) then 'blocked'
      when facts.publication and facts.delivered_revision and facts.schedule is not null
        and binding.scope->>'operation' is distinct from 'upload_draft' then 'scheduled'
      when not facts.publication and facts.accepted and (w.sent_out_at is not null or w.closed_at is not null)
        and (v.definition->>'requireApproval' = 'false' or facts.delivered_revision) then 'completed'
      when binding.scope->>'operation' in ('upload_draft','publish') then 'authorized'
      when facts.handed_at is not null then 'handed_over'
      when binding.scope is not null then 'authorized'
      when facts.assignment and w.first_delivered_at is null then 'unverified'
      when w.closed_at is not null and not facts.publication and p.id is null then 'completed'
      else 'unverified' end as status
    ) result
    where w.id = ${workId}
  )`;
}

/** These are the completed outcomes eligible for a work-product lookback. */
export function completedOutcome(outcome: WorkOutcome) {
  if (!outcome.completedAt) return null;
  const { status } = outcome;
  if (status === "draft_uploaded") return "completed";
  return status === "published" || status === "completed" || status === "handed_over" ? status : null;
}

export function inWorkLibrarySql(outcome: SQLWrapper, deliverable: SQLWrapper, completedBy: SQLWrapper, revisionId: SQLWrapper) {
  return sql<boolean>`${deliverable} and (
    ${outcome}->>'status' = 'published' or
    (${completedBy} = 'internal_assignment' and ${outcome}->>'status' = 'completed' and ${revisionId} is not null))`;
}

export function openWorkSql() {
  return sql<boolean>`(${workOutcomeSql()}->>'open')::boolean`;
}

export async function readWorkOutcome(db: Executor, companyId: string, workProductId: string) {
  const [row] = await db.select({ outcome: workOutcomeSql() }).from(workProducts)
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, workProductId)));
  return row?.outcome ?? null;
}

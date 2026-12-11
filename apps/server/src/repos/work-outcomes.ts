import { workProducts, type Executor } from "@hindsight-os/db";
import type { WorkOutcome } from "@hindsight-os/shared";
import { and, eq, sql, type SQLWrapper } from "drizzle-orm";

/** All readers share this projection, including SQL filters applied before pagination. */
export function workOutcomeSql(workId: SQLWrapper = sql`"hindsight_os"."work_products"."id"`) {
  const utc = (value: SQLWrapper) => sql`to_char(${value} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
  return sql<WorkOutcome>`(
    select jsonb_build_object(
      'status', result.status,
      'publicationExpected', facts.publication,
      'open', w.stop_reason is null and case when facts.publication then result.status <> 'published'
        else result.status <> 'handed_over' and w.sent_out_at is null and w.closed_at is null end,
      'revisionId', w.approved_revision_id,
      'handedOverAt', ${utc(sql`facts.handed_at`)},
      'scheduledFor', case when result.status = 'scheduled' then facts.schedule end,
      'completedAt', ${utc(sql`(case when result.status = 'published' then coalesce(e.observed_at,legacy.published_at)
        when result.status = 'completed' then coalesce(e.observed_at,w.closed_at,w.sent_out_at)
        when result.status = 'handed_over' and not facts.publication then facts.handed_at end)`)},
      'confirmedAt', case when result.status in ('published','completed') then ${utc(sql`coalesce(e.recorded_at,legacy.recorded_at)`)} end,
      'confirmedBy', case when result.status in ('published','completed') then coalesce(e.actor_id,legacy.author_id) end,
      'externalReference', case when result.status in ('published','scheduled')
        then coalesce(e.values->>'externalReference',e.target->>(v.definition#>>'{publicLink,identityField}'),
          (select string_agg(entry.value, ' / ' order by entry.key)
           from jsonb_each_text(e.target) entry where entry.key <> 'revisionId' and not coalesce(v.definition->'boundValues', '{}'::jsonb) ? entry.key)) end,
      'canConfirmPublication', result.status = 'handed_over' and w.approved_revision_id is not null
        and coalesce((v.definition#>>'{receipt,afterHandoff}')::boolean,false)
    )
    from hindsight_os.work_products w
    join hindsight_os.deliverable_types t on t.id = w.type_id and t.company_id = w.company_id
    left join hindsight_os.final_stage_policies p on p.id = w.final_policy_id
      and p.company_id = w.company_id and p.type_id = t.id
    left join hindsight_os.evidence_type_versions v on v.id = p.evidence_version_id
    left join hindsight_os.work_evidence_targets target on target.work_product_id = w.id and target.policy_id = p.id
    left join hindsight_os.work_product_evidence e on e.id = target.observation_id and e.work_product_id = w.id and e.policy_id = p.id
    left join hindsight_os.artifacts handoff on handoff.work_product_id = w.id
      and handoff.company_id = w.company_id and handoff.delivery_revision_id = w.approved_revision_id
    left join lateral (
      select d_rev.author_id, d_rev.created_at as recorded_at, parsed.published_at
      from hindsight_os.documents d
      join hindsight_os.document_revisions d_rev on d_rev.id = d.current_revision_id and d_rev.document_id = d.id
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
      coalesce(t.completed_by = 'publish',false)
        or exists (select 1 from jsonb_array_elements(t.work_memory_policy->'terminals') m
          where t.work_memory_policy->>'mode' <> 'disabled' and m->>'stageId' = w.stage_id::text and m->>'outcome' = 'published')
        or coalesce(v.definition#>>'{receipt,kind}' = 'publication',false) as publication,
      case when w.delivery_authorization is not null
        and w.delivery_authorization->>'revisionId' is not distinct from w.approved_revision_id::text then
          coalesce(handoff.created_at, case when w.sent_out_at is not null and exists (
            select 1 from hindsight_os.work_product_activity a where a.work_product_id = w.id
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
      when legacy.published_at is not null or (facts.publication and facts.delivered_revision and facts.accepted) then 'published'
      when facts.publication and facts.delivered_revision and facts.schedule is not null then 'scheduled'
      when not facts.publication and facts.accepted and (w.sent_out_at is not null or w.closed_at is not null)
        and (v.definition->>'requireApproval' = 'false' or facts.delivered_revision) then 'completed'
      when facts.handed_at is not null then 'handed_over'
      when w.closed_at is not null and not facts.publication and p.id is null then 'completed'
      else 'unverified' end as status
    ) result
    where w.id = ${workId}
  )`;
}

export function openWorkSql() {
  return sql<boolean>`(${workOutcomeSql()}->>'open')::boolean`;
}

export async function readWorkOutcome(db: Executor, companyId: string, workProductId: string) {
  const [row] = await db.select({ outcome: workOutcomeSql() }).from(workProducts)
    .where(and(eq(workProducts.companyId, companyId), eq(workProducts.id, workProductId)));
  return row?.outcome ?? null;
}

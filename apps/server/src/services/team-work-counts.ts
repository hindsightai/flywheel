import { agentWakeupRequests as wakes, agents, businessFunctions, deliverableTypes, taskInteractions, tasks, teams, workProducts, type Executor } from "@hindsightai/db";
import type { TeamWorkCounts } from "@hindsightai/shared";
import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { finalStageWaits } from "../repos/final-stage-waits";
import { inWorkLibrarySql, workOutcomeSql } from "../repos/work-outcomes";
import { standingTasksOf } from "../repos/tasks";
import { slotOfTask } from "./connect-tasks";

/** Older optional setup tasks are recognized by the same pending request and slot as Improvements. */
async function legacyOptionalIds(db: Executor, companyId: string) {
  const rows = await db.selectDistinct({
    id: tasks.id, companyId: tasks.companyId, businessFunctionId: tasks.businessFunctionId,
    setupSlotKey: tasks.setupSlotKey, setupSlot: tasks.setupSlot,
  }).from(taskInteractions).innerJoin(tasks, eq(tasks.id, taskInteractions.taskId))
    .where(and(eq(tasks.companyId, companyId), eq(tasks.setupOptional, false), isNotNull(tasks.businessFunctionId),
      sql`${tasks.status} not in ('scheduled','done','cancelled')`, eq(taskInteractions.status, "pending"),
      sql`${taskInteractions.payload}->>'setup' = 'true' and ${taskInteractions.payload}->>'optional' = 'true'`));
  const ids: string[] = [];
  for (const row of rows) {
    if (!row.setupSlotKey || await slotOfTask(db, row)) ids.push(row.id);
  }
  return ids;
}

async function futureChecks(db: Executor, companyId: string, now: Date) {
  const candidates = await db.selectDistinct({ id: wakes.taskId }).from(wakes)
    .where(and(eq(wakes.companyId, companyId), eq(wakes.reason, "scheduled"), inArray(wakes.status, ["pending", "deferred"]),
      isNull(wakes.refusedCode), gt(wakes.notBefore, now), sql`${wakes.payload} ? 'evidenceVerification'`));
  const waits = await finalStageWaits(db, { companyId, ids: candidates.flatMap(row => row.id ? [row.id] : []) });
  return waits.flatMap(row => {
    const at = row.bookedAt && new Date(row.bookedAt);
    return !row.accepted && row.agentStatus === "active" && row.functionStatus !== "paused" && at && at > now
      ? [{ id: row.taskId, at }] : [];
  });
}

export async function teamWorkCounts(db: Executor, companyId: string, now: Date): Promise<TeamWorkCounts> {
  const [legacy, checks, functions] = await Promise.all([
    legacyOptionalIds(db, companyId), futureChecks(db, companyId, now),
    db.select({ id: businessFunctions.id }).from(businessFunctions).where(eq(businessFunctions.companyId, companyId)),
  ]);
  const standing = await standingTasksOf(db, companyId, functions.map(fn => fn.id));
  const excluded = [...standing.values(), ...legacy, ...checks.map(check => check.id)];
  const boardTeam = sql`case when t.business_function_id is not null then f.team_id else coalesce(t.team_id, a.team_id) end`;
  const items = await db.execute<TeamWorkCounts["items"][number]>(sql`
    with board as (
      select ${boardTeam} as team_id, count(*)::int as count from ${tasks} t
      left join ${businessFunctions} f on f.id = t.business_function_id and f.company_id = t.company_id
      left join ${agents} a on t.assignee_kind = 'agent' and a.id = t.assignee_id and a.company_id = t.company_id
      where t.company_id = ${companyId} and t.conversation_agent_id is null and not t.setup_optional
        and t.status not in ('done','cancelled','scheduled')
        ${excluded.length ? sql`and t.id <> all(${sql.param(excluded)}::uuid[])` : sql``}
      group by 1
    ), outcomes as materialized (
      select f.team_id, d.is_deliverable, d.completed_by, product.approved_revision_id,
        ${workOutcomeSql(sql`product.id`)} as outcome
      from ${workProducts} product
      join ${businessFunctions} f on f.id = product.business_function_id and f.company_id = product.company_id
      join ${deliverableTypes} d on d.id = product.type_id and d.company_id = product.company_id
      where product.company_id = ${companyId} and f.team_id is not null
    ), products as (
      select team_id, count(*) filter (where (outcome->>'open')::boolean)::int as open,
        count(*) filter (where ${inWorkLibrarySql(sql`outcome`, sql`is_deliverable`, sql`completed_by`, sql`approved_revision_id`)})::int as published
      from outcomes group by team_id
    )
    select t.id as "teamId", coalesce(board.count,0) as "boardCount", coalesce(products.open,0) as "workCount",
      coalesce(products.published,0) as "publishedCount"
    from ${teams} t left join board on board.team_id = t.id left join products on products.team_id = t.id
    where t.company_id = ${companyId} order by t.id
  `);
  return { items: [...items], nextCheckAt: checks.length ? new Date(checks.reduce((at, check) => Math.min(at, check.at.getTime()), Infinity)).toISOString() : null };
}

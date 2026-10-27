import { and, asc, count, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import { agents, costEvents, projects, tasks, users, type Executor } from "@hindsight-os/db";
import type { BudgetScopeKind, CostBreakdownBy, CostBreakdownRow, CostEvent, CostSummary, TaskCost } from "@hindsight-os/shared";

export type CostEventRow = typeof costEvents.$inferSelect;
export type NewCostEventRow = typeof costEvents.$inferInsert;

/** `numeric(20, 6)` reads back as a string (Library facts), and so does `sum()` over it; the contract is a number of cents. */
const cents = (value: string | number | null | undefined) => Number(value ?? 0);

export function toCostEvent(row: CostEventRow): CostEvent {
  return {
    id: row.id,
    companyId: row.companyId,
    agentId: row.agentId,
    taskId: row.taskId,
    projectId: row.projectId,
    runId: row.runId,
    provider: row.provider,
    model: row.model,
    inputTokens: row.inputTokens,
    cachedInputTokens: row.cachedInputTokens,
    cacheWriteTokens: row.cacheWriteTokens,
    outputTokens: row.outputTokens,
    costCents: cents(row.costCents),
    status: row.status,
    pricingVersion: row.pricingVersion,
    occurredAt: row.occurredAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

/** `inserted: false` means `(company_id, idempotency_key)` was already there: the caller's write is a replay, and the stored row is returned instead. */
export async function insertCostEvent(db: Executor, row: NewCostEventRow): Promise<{ row: CostEventRow; inserted: boolean }> {
  const [created] = await db.insert(costEvents).values(row).onConflictDoNothing({ target: [costEvents.companyId, costEvents.idempotencyKey] }).returning();
  if (created) return { row: created, inserted: true };
  const [existing] = await db
    .select()
    .from(costEvents)
    .where(and(eq(costEvents.companyId, row.companyId), eq(costEvents.idempotencyKey, row.idempotencyKey)))
    .limit(1);
  if (!existing) throw new Error("insert into cost_events returned no row and no conflicting row");
  return { row: existing, inserted: false };
}

export interface CostEventFilter {
  from: Date;
  to: Date;
  agentId?: string;
  taskId?: string;
  runId?: string;
}

/** Newest first, like every other list in the server. `from` is inclusive, `to` exclusive. */
export async function listCostEvents(db: Executor, companyId: string, filter: CostEventFilter, limit: number): Promise<CostEventRow[]> {
  const conditions: SQL[] = [eq(costEvents.companyId, companyId), gte(costEvents.occurredAt, filter.from), lt(costEvents.occurredAt, filter.to)];
  if (filter.agentId) conditions.push(eq(costEvents.agentId, filter.agentId));
  if (filter.taskId) conditions.push(eq(costEvents.taskId, filter.taskId));
  if (filter.runId) conditions.push(eq(costEvents.runId, filter.runId));
  return db.select().from(costEvents).where(and(...conditions)).orderBy(desc(costEvents.occurredAt), desc(costEvents.id)).limit(limit);
}

/** The one aggregate the summary and the breakdown share. `count(distinct run_id)` ignores nulls, so a manual event never inflates `runCount`. */
const aggregate = {
  costCents: sql<string>`coalesce(sum(${costEvents.costCents}), 0)`,
  eventCount: count(),
  estimatedEventCount: sql<number>`(count(*) filter (where ${costEvents.status} = 'estimated'))::int`,
  unpricedEventCount: sql<number>`(count(*) filter (where ${costEvents.status} = 'unpriced'))::int`,
  includedEventCount: sql<number>`(count(*) filter (where ${costEvents.status} = 'included'))::int`,
  inputTokens: sql<number>`coalesce(sum(${costEvents.inputTokens}), 0)::int`,
  cachedInputTokens: sql<number>`coalesce(sum(${costEvents.cachedInputTokens}), 0)::int`,
  cacheWriteTokens: sql<number>`coalesce(sum(${costEvents.cacheWriteTokens}), 0)::int`,
  outputTokens: sql<number>`coalesce(sum(${costEvents.outputTokens}), 0)::int`,
  runCount: sql<number>`count(distinct ${costEvents.runId})::int`,
};

/** The Costs page's tiles. `from` and `to` are added by the service, which owns the window. An empty window is all zeroes, never no row. */
export async function sumCostEvents(db: Executor, companyId: string, from: Date, to: Date): Promise<Omit<CostSummary, "from" | "to">> {
  const [row] = await db
    .select(aggregate)
    .from(costEvents)
    .where(and(eq(costEvents.companyId, companyId), gte(costEvents.occurredAt, from), lt(costEvents.occurredAt, to)));
  return {
    costCents: cents(row?.costCents),
    eventCount: row?.eventCount ?? 0,
    estimatedEventCount: row?.estimatedEventCount ?? 0,
    unpricedEventCount: row?.unpricedEventCount ?? 0,
    includedEventCount: row?.includedEventCount ?? 0,
    inputTokens: row?.inputTokens ?? 0,
    cachedInputTokens: row?.cachedInputTokens ?? 0,
    cacheWriteTokens: row?.cacheWriteTokens ?? 0,
    outputTokens: row?.outputTokens ?? 0,
    runCount: row?.runCount ?? 0,
  };
}

/**
 * The grouping key and the name shown beside it. `model` and `provider` are their own label; the other three join the
 * row that holds the name. A null key is the remainder (no agent, no project, nobody responsible): `label` comes back
 * empty and the web names it from `en.json`, because the server writes no product copy.
 */
function dimension(by: CostBreakdownBy): { key: SQL<string | null>; label: SQL<string> } {
  switch (by) {
    case "agent":
      return { key: sql<string | null>`${costEvents.agentId}`, label: sql<string>`coalesce(${agents.name}, '')` };
    case "project":
      return { key: sql<string | null>`${costEvents.projectId}`, label: sql<string>`coalesce(${projects.name}, '')` };
    case "user":
      return { key: sql<string | null>`${costEvents.responsibleUserId}`, label: sql<string>`coalesce(${users.displayName}, '')` };
    case "model":
      return { key: sql<string | null>`${costEvents.model}`, label: sql<string>`${costEvents.model}` };
    case "provider":
      return { key: sql<string | null>`${costEvents.provider}`, label: sql<string>`${costEvents.provider}` };
  }
}

/**
 * Biggest spender first, then by name so the order is stable; the web shows each row's share of the total.
 * All three joins are on a primary key, so none of them can multiply a cost event into two rows.
 */
export async function breakdownCostEvents(db: Executor, companyId: string, by: CostBreakdownBy, from: Date, to: Date): Promise<CostBreakdownRow[]> {
  const { key, label } = dimension(by);
  const rows = await db
    .select({ key, label, ...aggregate })
    .from(costEvents)
    .leftJoin(agents, eq(agents.id, costEvents.agentId))
    .leftJoin(projects, eq(projects.id, costEvents.projectId))
    .leftJoin(users, eq(users.id, costEvents.responsibleUserId))
    .where(and(eq(costEvents.companyId, companyId), gte(costEvents.occurredAt, from), lt(costEvents.occurredAt, to)))
    .groupBy(key, label)
    .orderBy(desc(sql`coalesce(sum(${costEvents.costCents}), 0)`), asc(label));
  return rows.map((row) => ({
    key: row.key,
    label: row.label,
    costCents: cents(row.costCents),
    eventCount: row.eventCount,
    unpricedEventCount: row.unpricedEventCount,
    includedEventCount: row.includedEventCount,
    inputTokens: row.inputTokens,
    cachedInputTokens: row.cachedInputTokens,
    outputTokens: row.outputTokens,
    runCount: row.runCount,
  }));
}

/**
 * The task and everything under it: `WITH RECURSIVE` walks `tasks.parent_task_id` down from one task, then the ledger
 * is summed over the branch. For a leaf the CTE yields exactly one id — the task's own — so the answer is that task's
 * events alone, and all zeroes when it has none. Written raw because Drizzle 0.45 has no recursive-CTE builder; the
 * tables are interpolated (so the schema qualifier stays right) and the columns are named as the schema names them.
 * `execute` over postgres-js hands back the rows themselves, so `rows[0]` is the row, not `result.rows[0]`.
 */
export async function sumForTaskSubtree(db: Executor, companyId: string, taskId: string): Promise<Omit<TaskCost, "taskId">> {
  const rows = await db.execute<{ cost_cents: string; run_count: number; input_tokens: number; output_tokens: number; unpriced_event_count: number; included_event_count: number }>(sql`
    with recursive subtree as (
      select root.id
        from ${tasks} root
       where root.company_id = ${companyId} and root.id = ${taskId}
      union all
      select child.id
        from ${tasks} child
        join subtree on child.parent_task_id = subtree.id
       where child.company_id = ${companyId}
    )
    select coalesce(sum(e.cost_cents), 0) as cost_cents,
           count(distinct e.run_id)::int as run_count,
           coalesce(sum(e.input_tokens), 0)::int as input_tokens,
           coalesce(sum(e.output_tokens), 0)::int as output_tokens,
           (count(*) filter (where e.status = 'unpriced'))::int as unpriced_event_count,
           (count(*) filter (where e.status = 'included'))::int as included_event_count
      from ${costEvents} e
      join subtree on subtree.id = e.task_id
     where e.company_id = ${companyId}
  `);
  const row = rows[0];
  return {
    costCents: cents(row?.cost_cents),
    runCount: row?.run_count ?? 0,
    inputTokens: row?.input_tokens ?? 0,
    outputTokens: row?.output_tokens ?? 0,
    unpricedEventCount: row?.unpriced_event_count ?? 0,
    includedEventCount: row?.included_event_count ?? 0,
  };
}

/** What one agent has cost in a window: admission's `costTodayCents`, read from the ledger and never from `runs.cost_cents`. */
export async function sumForAgentInWindow(db: Executor, agentId: string, from: Date, to: Date): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${costEvents.costCents}), 0)` })
    .from(costEvents)
    .where(and(eq(costEvents.agentId, agentId), gte(costEvents.occurredAt, from), lt(costEvents.occurredAt, to)));
  return cents(row?.total);
}

/** One budget policy's window: the whole company, one project's tasks, or one agent. `scopeId` is unused for the company scope. */
export async function sumInWindowForScope(
  db: Executor,
  companyId: string,
  scope: { scopeKind: BudgetScopeKind; scopeId: string },
  from: Date,
  to: Date,
): Promise<{ costCents: number; unpricedEventCount: number }> {
  const conditions: SQL[] = [eq(costEvents.companyId, companyId), gte(costEvents.occurredAt, from), lt(costEvents.occurredAt, to)];
  if (scope.scopeKind === "agent") conditions.push(eq(costEvents.agentId, scope.scopeId));
  if (scope.scopeKind === "project") conditions.push(eq(costEvents.projectId, scope.scopeId));
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${costEvents.costCents}), 0)`, unpriced: sql<number>`(count(*) filter (where ${costEvents.status} = 'unpriced'))::int` })
    .from(costEvents)
    .where(and(...conditions));
  return { costCents: cents(row?.total), unpricedEventCount: row?.unpriced ?? 0 };
}

/**
 * `Run.billedCents` for a page of runs in one query. A run with no event is absent from the map, and reads back
 * null: an unpriced run is not a zero-cost run.
 *
 * Nor is a run whose only events are unpriced. A Codex run reports no cost, so its event is stored `unpriced` at
 * zero, the sum came to zero, and the run read "$0.00" on the Boss's run table. He had a $2,500 budget and a run
 * that claimed to be free. A run is left out of the map unless something about it was actually priced.
 */
export async function sumByRun(db: Executor, runIds: readonly string[]): Promise<Map<string, number>> {
  if (runIds.length === 0) return new Map();
  const rows = await db
    .select({
      runId: costEvents.runId,
      total: sql<string>`coalesce(sum(${costEvents.costCents}), 0)`,
      priced: sql<number>`(count(*) filter (where ${costEvents.status} <> 'unpriced'))::int`,
    })
    .from(costEvents)
    .where(inArray(costEvents.runId, [...runIds]))
    .groupBy(costEvents.runId);
  const billed = new Map<string, number>();
  for (const row of rows) if (row.runId && row.priced > 0) billed.set(row.runId, cents(row.total));
  return billed;
}

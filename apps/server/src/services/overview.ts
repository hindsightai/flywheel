import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { agents, businessFunctions, costEvents, facts, kpis, measures, tasks, teams, type Database } from "@hindsightai/db";
import { OVERVIEW_TREND_DAYS, utcWindow, type Overview, type OverviewMeasure, type OverviewReading, type OverviewTeam, type OverviewTeamStatus } from "@hindsightai/shared";
import { NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import type { RunService } from "../runtime/runs";
import { classified, metricSeries } from "./metric-series";
import { dayValue, type ProgressReading } from "./progress";
import type { WaitingService } from "./waiting";

export interface OverviewServiceDeps {
  db: Database;
  runs: Pick<RunService, "live">;
  /** What waits on the person. The overview counts it the same way as the rail and the team screens. */
  waiting: Pick<WaitingService, "list">;
}

type FunctionRow = { id: string; teamId: string; name: string; status: "setting_up" | "running" | "paused" };

/** The first function of each team: the one made first. A UUIDv7 id breaks a tie in the order of the insert. */
function firstFunctionOfEachTeam(functions: readonly FunctionRow[]): Map<string, FunctionRow> {
  const first = new Map<string, FunctionRow>();
  for (const fn of functions) if (!first.has(fn.teamId)) first.set(fn.teamId, fn);
  return first;
}

function statusOf(teamFunctions: readonly FunctionRow[], working: boolean): OverviewTeamStatus {
  if (working) return "working";
  if (teamFunctions.some((fn) => fn.status === "setting_up")) return "setting_up";
  if (teamFunctions.length > 0 && teamFunctions.every((fn) => fn.status === "paused")) return "paused";
  return "idle";
}

/** One value per UTC day, oldest first. Each day's time is its newest reading. */
export function dailyReadings(unit: OverviewMeasure["unit"], readings: readonly ProgressReading[]): OverviewReading[] {
  const byDay = new Map<string, ProgressReading[]>();
  for (const reading of readings) {
    const day = reading.readAt.toISOString().slice(0, 10);
    const list = byDay.get(day);
    if (list) list.push(reading);
    else byDay.set(day, [reading]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([, ofDay]) => {
      const value = dayValue(unit, ofDay);
      const newest = ofDay.reduce((at, reading) => (reading.readAt > at ? reading.readAt : at), ofDay[0]!.readAt);
      return value === null ? [] : [{ value, readAt: newest.toISOString() }];
    });
}

export function createOverviewService(deps: OverviewServiceDeps) {
  const { db, runs, waiting } = deps;

  /** The main measure of each team, by team id. A team whose first function declares no measure has none. */
  async function mainMeasures(companyId: string, first: Map<string, FunctionRow>, now: Date): Promise<Map<string, OverviewMeasure>> {
    const functionIds = [...first.values()].map((fn) => fn.id);
    const out = new Map<string, OverviewMeasure>();
    if (functionIds.length === 0) return out;
    const rows = await db
      .select()
      .from(measures)
      .where(and(eq(measures.companyId, companyId), inArray(measures.businessFunctionId, functionIds)))
      .orderBy(asc(measures.createdAt), asc(measures.id));
    const measureOf = new Map<string, (typeof rows)[number]>();
    for (const row of rows) if (!measureOf.has(row.businessFunctionId)) measureOf.set(row.businessFunctionId, row);
    const definitions = await db.select().from(kpis).where(and(eq(kpis.companyId, companyId), inArray(kpis.businessFunctionId, functionIds))).orderBy(asc(kpis.position), asc(kpis.id));
    const named = new Map<string, typeof definitions[number]>();
    for (const fn of first.values()) {
      const primary = definitions.find(k => k.businessFunctionId === fn.id && k.calculation?.overview);
      const kpi = primary ?? definitions.find(k => k.businessFunctionId === fn.id && k.measureId === measureOf.get(fn.id)?.id);
      const measure = rows.find(m => m.id === kpi?.measureId);
      if (kpi && measure && classified(measure, kpi)) { named.set(fn.id, kpi); measureOf.set(fn.id, measure); }
    }
    const measureIds = [...measureOf.values()].filter(row => !named.has(row.businessFunctionId)).map((row) => row.id);
    // The readings of the newest days with a reading, per measure. One query for every team.
    const readings =
      measureIds.length === 0
        ? []
        : await db
            .select({ measureId: facts.measureId, taskId: facts.taskId, workProductId: facts.workProductId, value: facts.value, readAt: facts.readAt })
            .from(facts)
            .where(
              and(
                eq(facts.companyId, companyId),
                inArray(facts.measureId, measureIds),
                sql`(${facts.measureId}, (${facts.readAt} at time zone 'UTC')::date) in (
                  select d.measure_id, d.day from (
                    select f.measure_id, (f.read_at at time zone 'UTC')::date as day,
                      dense_rank() over (partition by f.measure_id order by (f.read_at at time zone 'UTC')::date desc) as n
                    from ${facts} f
                    where f.company_id = ${companyId} and f.measure_id in (${sql.join(measureIds.map((id) => sql`${id}::uuid`), sql`, `)})
                  ) d where d.n <= ${OVERVIEW_TREND_DAYS}
                )`,
              ),
            );
    for (const [teamId, fn] of first) {
      const measure = measureOf.get(fn.id);
      if (!measure) continue;
      const kpi = named.get(fn.id);
      const series = kpi ? await metricSeries(db, measure, kpi, { companyId, functionId: fn.id, asOf: now }) : null;
      const trend = series ? series.points.flatMap(p => p.value === null ? [] : [{ value: p.value, readAt: p.day + "T00:00:00.000Z" }]).slice(-OVERVIEW_TREND_DAYS) : dailyReadings(
        measure.unit,
        readings.filter((row) => row.measureId === measure.id).map((row) => ({ taskId: row.taskId, workProductId: row.workProductId, value: Number(row.value), readAt: row.readAt, dimensions: {} })),
      );
      out.set(teamId, {
        id: measure.id,
        businessFunctionId: fn.id,
        businessFunctionName: fn.name,
        name: kpi?.name ?? measure.name,
        ...(series ? { metric: series.metric } : {}),
        unit: measure.unit,
        latest: series?.metric.headline ? { value: series.metric.headline.value, readAt: series.metric.headline.day + "T00:00:00.000Z" } : trend.at(-1) ?? null,
        previous: trend.at(-2) ?? null,
        trend,
      });
    }
    return out;
  }

  /**
   * This month's spend, by team.
   *
   * The task's function names the team, because the function is the work the money paid for. An agent can move to
   * another team later, and its old costs stay with the work. An event with no task, or a task under no function,
   * falls back to the agent's team.
   */
  async function spendByTeam(companyId: string, now: Date) {
    const month = utcWindow("month", now);
    const teamId = sql<string | null>`coalesce(${businessFunctions.teamId}, ${tasks.teamId}, ${agents.teamId})`;
    const rows = await db
      .select({
        teamId,
        cents: sql<string>`coalesce(sum(${costEvents.costCents}), 0)`,
        unpriced: sql<number>`(count(*) filter (where ${costEvents.status} = 'unpriced'))::int`,
        included: sql<number>`(count(*) filter (where ${costEvents.status} = 'included'))::int`,
      })
      .from(costEvents)
      .leftJoin(tasks, eq(tasks.id, costEvents.taskId))
      .leftJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
      .leftJoin(agents, eq(agents.id, costEvents.agentId))
      .where(and(eq(costEvents.companyId, companyId), gte(costEvents.occurredAt, month.start), lt(costEvents.occurredAt, month.end)))
      .groupBy(teamId);
    return new Map(rows.flatMap((row) => (row.teamId ? [[row.teamId, { cents: Math.round(Number(row.cents)), unpriced: row.unpriced, included: row.included }] as const] : [])));
  }

  return {
    /** What waits on the person across the organization, and one row per team. */
    async get(companyId: string, now = new Date()): Promise<Overview> {
      if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
      const [teamRows, functionRows, agentRows, queue, live, spend] = await Promise.all([
        db.select({ id: teams.id, slug: teams.slug, name: teams.name }).from(teams).where(eq(teams.companyId, companyId)),
        db
          .select({ id: businessFunctions.id, teamId: businessFunctions.teamId, name: businessFunctions.name, status: businessFunctions.status })
          .from(businessFunctions)
          .where(eq(businessFunctions.companyId, companyId))
          .orderBy(asc(businessFunctions.createdAt), asc(businessFunctions.id)),
        db.select({ id: agents.id, teamId: agents.teamId }).from(agents).where(eq(agents.companyId, companyId)),
        waiting.list(companyId, now),
        runs.live(companyId),
        spendByTeam(companyId, now),
      ]);
      const first = firstFunctionOfEachTeam(functionRows);
      const main = await mainMeasures(companyId, first, now);
      const teamOfAgent = new Map(agentRows.map((agent) => [agent.id, agent.teamId]));
      const workingTeams = new Set(live.items.filter((item) => item.run.status === "running").map((item) => teamOfAgent.get(item.agent.id) ?? null));

      // Each waiting item, with when it started to wait and the team of its function.
      const waits = queue.groups.flatMap((group) => [...group.questions, ...group.rules, ...group.signIns].map((item) => ({ teamId: group.teamId, since: item.since })));
      const oldest = (list: readonly { since: string }[]) => list.reduce<string | null>((min, item) => (min === null || item.since < min ? item.since : min), null);

      const rows: OverviewTeam[] = teamRows.map((team) => {
        const own = waits.filter((item) => item.teamId === team.id);
        const cost = spend.get(team.id);
        return {
          id: team.id,
          slug: team.slug,
          name: team.name,
          status: statusOf(functionRows.filter((fn) => fn.teamId === team.id), workingTeams.has(team.id)),
          waitingCount: own.length,
          oldestWaitingSince: oldest(own),
          mainMeasure: main.get(team.id) ?? null,
          spendMonthCents: cost?.cents ?? 0,
          unpricedRunsMonth: cost?.unpriced ?? 0,
          includedRunsMonth: cost?.included ?? 0,
        };
      });
      // The oldest wait first. The teams with nothing waiting follow, by name.
      rows.sort((a, b) => {
        if (a.oldestWaitingSince !== null && b.oldestWaitingSince !== null && a.oldestWaitingSince !== b.oldestWaitingSince) return a.oldestWaitingSince.localeCompare(b.oldestWaitingSince);
        if (a.oldestWaitingSince === null && b.oldestWaitingSince !== null) return 1;
        if (a.oldestWaitingSince !== null && b.oldestWaitingSince === null) return -1;
        return a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug);
      });
      return { waitingCount: waits.length, oldestWaitingSince: oldest(waits), teams: rows };
    },
  };
}

export type OverviewService = ReturnType<typeof createOverviewService>;

import { and, asc, eq, gt, gte, inArray, isNull, lt, notInArray, or } from "drizzle-orm";
import { agents, deliverableTypes, documentRevisions, documents, facts, measures as measureTable, routines, rules, skillVersions, skills, workProducts, type Database } from "@hindsightai/db";
import {
  CHARTER_DOCUMENT,
  PLAN_DOCUMENT,
  PROGRESS_DEFAULT_DAYS,
  PROGRESS_MAX_DAYS,
  type Actor,
  type FunctionProgress,
  type MeasureUnit,
  type ProgressChange,
  type ProgressChoiceMedian,
  type ProgressPoint,
  type ProgressQuery,
} from "@hindsightai/shared";
import { requireOnTeam } from "./team-lead";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { findFunction } from "../repos/business-functions";
import { listKpis, listMeasures, publicationDates } from "../repos/facts";
import { classified, metricSeries } from "./metric-series";
import { isEarly } from "./measure-value";
import { UPSTREAM_SUMMARIES } from "./skills";
import { outcomeOfFunction } from "./function-outcome";

export interface ProgressServiceDeps {
  db: Database;
  now?: () => Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A UTC day, as `2026-10-28`. */
const dayOf = (at: Date): string => at.toISOString().slice(0, 10);
const startOf = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

/** Every day from `from` to `to`, both included. */
function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let at = startOf(from).getTime(); at <= startOf(to).getTime(); at += DAY_MS) days.push(dayOf(new Date(at)));
  return days;
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** One reading, as this file uses it. */
export interface ProgressReading {
  taskId: string | null;
  /** The work product the reading is about. Two tasks of one work product read one deliverable. */
  workProductId?: string | null;
  value: number;
  readAt: Date;
  dimensions: Record<string, string>;
}

/**
 * The newest reading of each deliverable.
 *
 * A reading with no deliverable is about the whole function, so the newest one of each day counts. A count
 * read twice in one day is one count, read twice.
 */
export function newestPerDeliverable(readings: readonly ProgressReading[]): ProgressReading[] {
  const newest = new Map<string, ProgressReading>();
  for (const reading of readings) {
    const key = reading.workProductId ? `work:${reading.workProductId}` : reading.taskId === null ? `day:${dayOf(reading.readAt)}` : `task:${reading.taskId}`;
    const held = newest.get(key);
    if (!held || held.readAt < reading.readAt) newest.set(key, reading);
  }
  return [...newest.values()];
}

/**
 * The value of one day of one measure.
 *
 * A deliverable read twice in one day counts once, with its newest reading. So does a number about the whole
 * function. A count or an amount of money is
 * the sum of those readings, because each one is a part of the day's total. A percent or a time in seconds is
 * their mean, because a sum of two percents is not a percent.
 */
export function dayValue(unit: MeasureUnit, readings: readonly ProgressReading[]): number | null {
  const counted = newestPerDeliverable(readings);
  if (counted.length === 0) return null;
  const sum = counted.reduce((total, reading) => total + reading.value, 0);
  return unit === "count" || unit === "money_cents" ? sum : sum / counted.length;
}

/**
 * The median of each value of one choice, over the window.
 *
 * Each deliverable counts once, with its newest reading in the window. A reading that does not hold the choice
 * is left out. The largest sample comes first. The choice is read from the reading's own keys only, so a name
 * such as `constructor` finds nothing.
 */
export function choiceMedians(choice: string, readings: readonly ProgressReading[]): ProgressChoiceMedian[] {
  const byValue = new Map<string, number[]>();
  for (const reading of newestPerDeliverable(readings)) {
    if (!Object.hasOwn(reading.dimensions, choice)) continue;
    const value: unknown = reading.dimensions[choice];
    if (typeof value !== "string" || value === "") continue;
    const values = byValue.get(value);
    if (values) values.push(reading.value);
    else byValue.set(value, [reading.value]);
  }
  return [...byValue.entries()]
    .map(([value, values]) => ({ value, median: median(values), sampleSize: values.length }))
    .sort((a, b) => b.sampleSize - a.sampleSize || a.value.localeCompare(b.value));
}

/** The authors whose rows are changes to the team. The install writes no author, or the system. */
const BY_SOMEBODY: Array<"user" | "agent"> = ["user", "agent"];

/**
 * Task 4.4: "Is this team getting better?"
 *
 * One function's numbers, one point per UTC day, and the changes made to the team in the same window. An early
 * reading of a work product is left out of the numbers, as the value of a goal leaves it out. The
 * changes are the plan's revisions, the function's rules and the rules for every team, and the charters of
 * the agents on the function's team, and the deliverable types, routines and measures a person or an agent
 * declared, and each version of a skill of the team that a person or an agent wrote. What the install wrote is the
 * starting point, so it is not a change: revision 1 of a document, a rule the catalog entry or a guardrail wrote, a
 * type, routine or measure with no author or the system as author, and a skill version that an install or an
 * update wrote.
 */
export function createProgressService(deps: ProgressServiceDeps) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  function windowOf(query: ProgressQuery): { from: string; to: string } {
    const to = query.to ?? dayOf(now());
    const from = query.from ?? dayOf(new Date(startOf(to).getTime() - (PROGRESS_DEFAULT_DAYS - 1) * DAY_MS));
    if (from > to) throw new ValidationError("The first day comes after the last day.", { field: "from" });
    if ((startOf(to).getTime() - startOf(from).getTime()) / DAY_MS + 1 > PROGRESS_MAX_DAYS) {
      throw new ValidationError(`Ask for ${PROGRESS_MAX_DAYS} days or fewer.`, { field: "from" });
    }
    return { from, to };
  }

  async function documentChanges(companyId: string, ownerKind: "pipeline" | "agent", ownerIds: string[], key: string, start: Date, end: Date) {
    if (ownerIds.length === 0) return [];
    return db
      .select({ ownerId: documents.ownerId, revisionNumber: documentRevisions.revisionNumber, summary: documentRevisions.summary, authorKind: documentRevisions.authorKind, authorId: documentRevisions.authorId, createdAt: documentRevisions.createdAt })
      .from(documentRevisions)
      .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
      .where(
        and(
          eq(documents.companyId, companyId),
          eq(documents.ownerKind, ownerKind),
          inArray(documents.ownerId, ownerIds),
          eq(documents.key, key),
          gt(documentRevisions.revisionNumber, 1),
          gte(documentRevisions.createdAt, start),
          lt(documentRevisions.createdAt, end),
        ),
      )
      .orderBy(asc(documentRevisions.createdAt));
  }

  const actorOf = (kind: Actor["kind"] | null, id: string | null): Actor | null => (kind && id ? { kind, id } : null);

  async function ruleChanges(companyId: string, functionId: string, start: Date, end: Date): Promise<ProgressChange[]> {
    const rows = await db
      .select()
      .from(rules)
      .where(and(eq(rules.companyId, companyId), or(eq(rules.businessFunctionId, functionId), isNull(rules.businessFunctionId)), gte(rules.createdAt, start), lt(rules.createdAt, end)))
      .orderBy(asc(rules.createdAt));
    const replacedIds = rows.map((row) => row.replacesRuleId).filter((id): id is string => id !== null);
    const replaced = replacedIds.length === 0 ? [] : await db.select({ id: rules.id, status: rules.status }).from(rules).where(and(eq(rules.companyId, companyId), inArray(rules.id, replacedIds)));
    const statusOf = new Map(replaced.map((row) => [row.id, row.status]));
    const changes: ProgressChange[] = [];
    for (const row of rows) {
      let kind: ProgressChange["kind"] | null;
      // A declined proposal drops a rule that never held. The team did not change.
      if (row.status === "dropped") kind = row.replacesRuleId !== null && statusOf.get(row.replacesRuleId) === "proposed" ? null : "rule_dropped";
      else if (row.status === "proposed") kind = null;
      else if (row.replacesRuleId === null) kind = row.source === "person" ? "rule_added" : null;
      else kind = statusOf.get(row.replacesRuleId) === "proposed" ? "rule_accepted" : "rule_changed";
      if (!kind) continue;
      changes.push({ at: row.createdAt.toISOString(), kind, title: row.text, revisionNumber: null, agent: null, reason: row.reason, author: { kind: row.createdByKind, id: row.createdById } });
    }
    return changes;
  }

  /**
   * Part 6, Task 6.2: the deliverable types, routines and measures declared after the install.
   *
   * The install writes no author, or the system as author. A row by a person or an agent is a change to the team.
   * A person gives no reason, so its reason is null.
   */
  async function shapeChanges(companyId: string, functionId: string, start: Date, end: Date): Promise<ProgressChange[]> {
    const change = (kind: "deliverable_type" | "routine" | "measure", row: { title: string; reason: string | null; createdAt: Date; createdByKind: Actor["kind"] | null; createdById: string | null }): ProgressChange => ({
      at: row.createdAt.toISOString(),
      kind,
      title: row.title,
      revisionNumber: null,
      agent: null,
      reason: row.reason,
      author: actorOf(row.createdByKind, row.createdById),
    });
    const types = await db
      .select({ title: deliverableTypes.label, reason: deliverableTypes.reason, createdAt: deliverableTypes.createdAt, createdByKind: deliverableTypes.createdByKind, createdById: deliverableTypes.createdById })
      .from(deliverableTypes)
      .where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, functionId), inArray(deliverableTypes.createdByKind, BY_SOMEBODY), gte(deliverableTypes.createdAt, start), lt(deliverableTypes.createdAt, end)));
    const routineRows = await db
      .select({ title: routines.name, reason: routines.reason, createdAt: routines.createdAt, createdByKind: routines.createdByKind, createdById: routines.createdById })
      .from(routines)
      .where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, functionId), inArray(routines.createdByKind, BY_SOMEBODY), gte(routines.createdAt, start), lt(routines.createdAt, end)));
    const measureRows = await db
      .select({ title: measureTable.name, reason: measureTable.reason, createdAt: measureTable.createdAt, createdByKind: measureTable.createdByKind, createdById: measureTable.createdById })
      .from(measureTable)
      .where(and(eq(measureTable.companyId, companyId), eq(measureTable.businessFunctionId, functionId), inArray(measureTable.createdByKind, BY_SOMEBODY), gte(measureTable.createdAt, start), lt(measureTable.createdAt, end)));
    return [...types.map((row) => change("deliverable_type", row)), ...routineRows.map((row) => change("routine", row)), ...measureRows.map((row) => change("measure", row))];
  }

  /**
   * Part C3: each version of a skill of the function's team that a person or an agent wrote. A new skill is version 1.
   * The version's summary is the reason. An install or an update from the catalog is not a change.
   */
  async function skillChanges(companyId: string, teamId: string | null, start: Date, end: Date): Promise<ProgressChange[]> {
    if (!teamId) return [];
    const rows = await db
      .select({ slug: skills.slug, versionNumber: skillVersions.versionNumber, summary: skillVersions.summary, authorKind: skillVersions.authorKind, authorId: skillVersions.authorId, createdAt: skillVersions.createdAt })
      .from(skillVersions)
      .innerJoin(skills, eq(skills.id, skillVersions.skillId))
      .where(
        and(
          eq(skills.companyId, companyId),
          eq(skills.teamId, teamId),
          inArray(skillVersions.authorKind, BY_SOMEBODY),
          or(isNull(skillVersions.summary), notInArray(skillVersions.summary, UPSTREAM_SUMMARIES)),
          gte(skillVersions.createdAt, start),
          lt(skillVersions.createdAt, end),
        ),
      )
      .orderBy(asc(skillVersions.createdAt));
    return rows.map((row) => ({ at: row.createdAt.toISOString(), kind: "skill" as const, title: row.slug, revisionNumber: row.versionNumber, agent: null, reason: row.summary, author: actorOf(row.authorKind, row.authorId) }));
  }

  return {
    async read(companyId: string, functionId: string, query: ProgressQuery, agentId?: string): Promise<FunctionProgress> {
      const fn = await findFunction(db, companyId, functionId);
      if (!fn) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: functionId });
      if (agentId) await requireOnTeam(db, companyId, functionId, agentId, () => new ForbiddenError("This function belongs to another team."));
      if (query.workProductId) {
        const [subject] = await db.select({ id: workProducts.id }).from(workProducts).where(and(eq(workProducts.companyId, companyId), eq(workProducts.businessFunctionId, functionId), eq(workProducts.id, query.workProductId))).limit(1);
        if (!subject) throw new NotFoundError("Work product not found in this function.");
      }
      const { from, to } = windowOf(query);
      const start = startOf(from);
      const end = new Date(startOf(to).getTime() + DAY_MS);
      const days = daysBetween(from, to);

      const [measureRows, kpiRows] = await Promise.all([listMeasures(db, companyId, functionId), listKpis(db, companyId, functionId)]);
      function sourceDetails(measure: typeof measureRows[number]) {
        const previous = measure.predecessorMeasureId && measureRows.find(row => row.id === measure.predecessorMeasureId);
        return {
          better: measure.better,
          countsAllPublished: measure.sourceBinding?.capability === "publications_confirmed" && !measure.sourceBinding.typeKey,
          ...(previous && { seriesChange: { version: measure.definitionVersion, previousName: previous.name, effectiveFrom: measure.createdAt.toISOString() } }),
        };
      }
      const legacyRows = measureRows.filter(measure => !kpiRows.some(kpi => kpi.measureId === measure.id && classified(measure, kpi)));
      // An early reading counts for no value of a measure, so it counts for no number here.
      const factRows = legacyRows.length === 0 ? [] : (
        await db
          .select({ measureId: facts.measureId, taskId: facts.taskId, workProductId: facts.workProductId, value: facts.value, readAt: facts.readAt, dimensions: facts.dimensions, sentOutAt: workProducts.sentOutAt, resultAfterHours: deliverableTypes.resultAfterHours })
          .from(facts)
          .leftJoin(workProducts, eq(workProducts.id, facts.workProductId))
          .leftJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
          .where(and(eq(facts.companyId, companyId), eq(facts.businessFunctionId, functionId), inArray(facts.measureId, legacyRows.map(m => m.id)), query.workProductId ? eq(facts.workProductId, query.workProductId) : undefined, gte(facts.readAt, start), lt(facts.readAt, end)))
      ).filter((row) => !isEarly(row.workProductId ? { sentOutAt: row.sentOutAt, resultAfterHours: row.resultAfterHours } : null, row.readAt));

      const measures: FunctionProgress["measures"] = await Promise.all(legacyRows.filter(row => !query.metricKey || query.metricKey === row.key).map(async (measure) => {
        const kpi = kpiRows.find((row) => row.measureId === measure.id);
        const binding = measure.sourceBinding;
        const publicationTimes = binding?.capability === "publications_confirmed"
          ? (await publicationDates(db, companyId, functionId, binding.typeKey, query.workProductId)).filter(at => at < end) : null;
        const readings: ProgressReading[] = publicationTimes ? publicationTimes.map((readAt, index) => ({
          taskId: null, value: index + 1, readAt, dimensions: {},
        })) : factRows
          .filter((row) => row.measureId === measure.id)
          .map((row) => ({ taskId: row.taskId, workProductId: row.workProductId, value: Number(row.value), readAt: row.readAt, dimensions: row.dimensions }));
        const byDay = new Map<string, ProgressReading[]>();
        for (const reading of readings) {
          const ofDay = byDay.get(dayOf(reading.readAt));
          if (ofDay) ofDay.push(reading);
          else byDay.set(dayOf(reading.readAt), [reading]);
        }
        let publicationCount = 0;
        const points: ProgressPoint[] = days.map((day) => {
          if (publicationTimes) {
            while (publicationTimes[publicationCount] && dayOf(publicationTimes[publicationCount]!) <= day) publicationCount++;
            return { day, value: publicationCount, readings: byDay.get(day)?.length ?? 0 };
          }
          const ofDay = byDay.get(day) ?? [];
          // The readings the value is over: a deliverable read twice in the day is one.
          return { day, value: dayValue(measure.unit, ofDay), readings: newestPerDeliverable(ofDay).length };
        });
        const last = readings.reduce<Date | null>((newest, reading) => (newest && newest >= reading.readAt ? newest : reading.readAt), null);
        return {
          ...sourceDetails(measure), measureId: measure.id,
          key: measure.key,
          name: measure.name,
          unit: measure.unit,
          from: measure.fromName,
          points,
          lastReadAt: last ? last.toISOString() : null,
          choices: query.choice ? choiceMedians(query.choice, readings) : null,
          target: kpi?.target == null ? null : Number(kpi.target),
          targetBy: kpi?.targetBy ?? null,
          baseline: kpi?.baseline == null ? null : Number(kpi.baseline),
          baselineAt: kpi?.baselineAt ?? null,
        };
      }));

      for (const kpi of kpiRows) {
        const measure = measureRows.find(m => m.id === kpi.measureId);
        if (!measure || !classified(measure, kpi) || (query.metricKey && query.metricKey !== kpi.key)) continue;
        const series = await metricSeries(db, measure, kpi, { ...query, asOf: now(), companyId, functionId });
        measures.push({
          ...sourceDetails(measure), measureId: measure.id, key: kpi.key, name: kpi.name, unit: kpi.calculation!.unit, from: measure.fromName,
          points: series.points, metric: series.metric, lastReadAt: series.lastReadAt, choices: series.choices,
          target: kpi.target === null ? null : Number(kpi.target), baseline: kpi.baseline === null ? null : Number(kpi.baseline), baselineAt: kpi.baselineAt, targetBy: kpi.targetBy
        });
      }

      const teamAgents = fn.teamId ? await db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.teamId, fn.teamId))) : [];
      const nameOf = new Map(teamAgents.map((agent) => [agent.id, agent.name]));
      const plans = fn.pipelineId ? await documentChanges(companyId, "pipeline", [fn.pipelineId], PLAN_DOCUMENT.key, start, end) : [];
      const charters = await documentChanges(companyId, "agent", teamAgents.map((agent) => agent.id), CHARTER_DOCUMENT.key, start, end);
      const changes: ProgressChange[] = [
        ...plans.map((row) => ({ at: row.createdAt.toISOString(), kind: "plan" as const, title: null, revisionNumber: row.revisionNumber, agent: null, reason: row.summary, author: actorOf(row.authorKind, row.authorId) })),
        ...charters.map((row) => ({
          at: row.createdAt.toISOString(),
          kind: "charter" as const,
          title: null,
          revisionNumber: row.revisionNumber,
          agent: { id: row.ownerId, name: nameOf.get(row.ownerId) ?? null },
          reason: row.summary,
          author: actorOf(row.authorKind, row.authorId),
        })),
        ...(await ruleChanges(companyId, functionId, start, end)),
        ...(await shapeChanges(companyId, functionId, start, end)),
        ...(await skillChanges(companyId, fn.teamId, start, end)),
      ].sort((a, b) => a.at.localeCompare(b.at));

      return { businessFunctionId: fn.id, from, to, choice: query.choice ?? null, measures, changes, ...(await outcomeOfFunction(db, companyId, fn, now(), !query.workProductId)) };
    },
  };
}

export type ProgressService = ReturnType<typeof createProgressService>;

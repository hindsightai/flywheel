import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import { agents, decisionEffects, documentRevisions, documents, experiments, goals, hypotheses, measures, routineRevisions, routines, skills, skillVersions, teamTests, type Database } from "@hindsight-os/db";
import { DECISION_TITLE_MAX, pacingOf, PLAN_DOCUMENT, type DecisionList, type DecisionRow } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findFunction } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { dayIn } from "./business-functions";
import { isSettled, measureValues, seriesOf } from "./measure-value";
import { activeNorthStarOf } from "./north-stars";
import type { MemoryService } from "./memory";
import { effectOf, fnTag, hypothesisTag, measureTag, upOf } from "./outcome-tags";
import { median } from "./progress";
import { endOfDay, zoneOf } from "./schedule";
import { spreadOf } from "./team-tests";

/**
 * "Decisions from results" (PRD 4.11). Each row is a decision of the team: an ended goal, a decided test or team test,
 * a decided hypothesis, or a change to a skill, a routine or the plan, or a hire, that names a hypothesis, a goal or a
 * test as its reason. Each row compares the north star's measure over `decisionWindowDays` before the decision with
 * the same number of days after it. The server computes each value now. No row stores whether it is settled.
 */

const DAY_MS = 86_400_000;
const addDays = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The median and the spread of the daily values from `from` to `to`, both included. Null with no value. */
export function medianOver(series: ReadonlyArray<{ day: string; value: number }>, from: string, to: string): { median: number | null; spread: number | null } {
  const values = series.filter((point) => point.day >= from && point.day <= to).map((point) => point.value);
  return values.length > 0 ? { median: median(values), spread: spreadOf(values) } : { median: null, spread: null };
}

/** One decision before the comparison: what it is, when, and the goal that gives a direction when there is one. */
interface Decided {
  kind: DecisionRow["kind"];
  subjectId: string;
  title: string;
  decidedOn: string;
  decision: string;
  measureKey: string | null;
  goal: { startValue: number; target: number } | null;
  /** The goal, hypothesis and test the decision names, as the ids of their rows. */
  links: { goalId: string | null; hypothesisId: string | null; testId: string | null };
}

/** The reason links of a change row, as the change tables store them. */
interface Linked {
  reasonHypothesisId: string | null;
  reasonGoalId: string | null;
  reasonExperimentId: string | null;
}
const linkedWhere = (table: { reasonHypothesisId: Parameters<typeof isNotNull>[0]; reasonGoalId: Parameters<typeof isNotNull>[0]; reasonExperimentId: Parameters<typeof isNotNull>[0] }) =>
  or(isNotNull(table.reasonHypothesisId), isNotNull(table.reasonGoalId), isNotNull(table.reasonExperimentId));

export interface DecisionServiceDeps {
  db: Database;
  now?: () => Date;
  /** PRD AC 28: the measured effect of each settled decision goes to the team's memory. */
  memory?: Pick<MemoryService, "retainEffect" | "effectsPage"> | undefined;
}

/** One row of the comparison, with what the effect fact needs. */
interface Compared {
  row: DecisionRow;
  links: Decided["links"];
  spread: number | null;
}

export function createDecisionService(deps: DecisionServiceDeps) {
  const { db } = deps;
  const clock = deps.now ?? (() => new Date());

  /** Every decision of the function, before the comparison. */
  async function decidedOf(companyId: string, fn: { id: string; teamId: string; pipelineId: string | null }, zone: string): Promise<Decided[]> {
    // The day of a decision is a day of the function's timezone.
    const dayOf = (at: Date): string => dayIn(zone, at);
    const found: Decided[] = [];
    const ended = await db.select().from(goals).where(and(eq(goals.companyId, companyId), eq(goals.businessFunctionId, fn.id), inArray(goals.status, ["met", "missed", "dropped"])));
    for (const goal of ended) found.push({ kind: "goal", subjectId: goal.id, title: `${goal.measureKey} to ${goal.target} by ${goal.endOn}`, decidedOn: dayOf(goal.updatedAt), decision: `${goal.status}. ${goal.decision ?? ""}`.trim(), measureKey: goal.measureKey, goal: { startValue: goal.startValue, target: goal.target }, links: { goalId: goal.id, hypothesisId: goal.hypothesisId, testId: null } });

    const tests = await db.select({ row: experiments, measureKey: measures.key }).from(experiments).innerJoin(measures, eq(measures.id, experiments.measureId)).where(and(eq(experiments.companyId, companyId), eq(experiments.businessFunctionId, fn.id), inArray(experiments.status, ["kept", "dropped"])));
    for (const { row, measureKey } of tests) found.push({ kind: "test", subjectId: row.id, title: row.question, decidedOn: dayOf(row.updatedAt), decision: `${row.status}${row.keptValue ? ` ${row.keptValue}` : ""}. ${row.result ?? ""}`.trim(), measureKey, goal: null, links: { goalId: null, hypothesisId: row.hypothesisId, testId: row.id } });

    const teamDecided = await db.select().from(teamTests).where(and(eq(teamTests.companyId, companyId), eq(teamTests.businessFunctionId, fn.id), eq(teamTests.status, "decided")));
    for (const row of teamDecided) found.push({ kind: "team-test", subjectId: row.id, title: row.change, decidedOn: dayOf(row.decidedAt ?? row.createdAt), decision: `${row.decision ?? ""}. ${row.reason ?? ""}`.trim(), measureKey: row.measureKey, goal: null, links: { goalId: null, hypothesisId: row.hypothesisId, testId: row.id } });

    const decidedHypotheses = await db.select().from(hypotheses).where(and(eq(hypotheses.companyId, companyId), eq(hypotheses.businessFunctionId, fn.id), isNotNull(hypotheses.decidedOn)));
    for (const row of decidedHypotheses) found.push({ kind: "hypothesis", subjectId: row.id, title: row.title, decidedOn: row.decidedOn!, decision: `${row.status}. ${row.decision ?? ""}`.trim(), measureKey: row.measureKey, goal: null, links: { goalId: null, hypothesisId: row.id, testId: null } });

    // The changes that name a reason. The measure is the one of the hypothesis or goal the change names.
    const changes: Array<{ id: string; title: string; at: Date; summary: string } & Linked> = [];
    const skillRows = await db.select({ v: skillVersions, slug: skills.slug }).from(skillVersions).innerJoin(skills, eq(skills.id, skillVersions.skillId)).where(and(eq(skillVersions.companyId, companyId), eq(skills.teamId, fn.teamId), linkedWhere(skillVersions)));
    for (const { v, slug } of skillRows) changes.push({ ...v, title: `Skill ${slug}, version ${v.versionNumber}`, at: v.createdAt, summary: v.summary ?? "" });
    const routineRows = await db.select({ r: routineRevisions, name: routines.name }).from(routineRevisions).innerJoin(routines, eq(routines.id, routineRevisions.routineId)).where(and(eq(routineRevisions.companyId, companyId), eq(routines.businessFunctionId, fn.id), linkedWhere(routineRevisions)));
    for (const { r, name } of routineRows) changes.push({ ...r, title: `Routine ${name}, revision ${r.revisionNumber}`, at: r.createdAt, summary: r.summary ?? "" });
    if (fn.pipelineId) {
      const planRows = await db
        .select({ r: documentRevisions })
        .from(documentRevisions)
        .innerJoin(documents, eq(documents.id, documentRevisions.documentId))
        .where(and(eq(documentRevisions.companyId, companyId), eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, fn.pipelineId), eq(documents.key, PLAN_DOCUMENT.key), linkedWhere(documentRevisions)));
      for (const { r } of planRows) changes.push({ ...r, title: `Plan, revision ${r.revisionNumber}`, at: r.createdAt, summary: r.summary ?? "" });
    }
    const hires = await db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.teamId, fn.teamId), linkedWhere(agents)));
    for (const row of hires) changes.push({ ...row, title: `Hire of ${row.name}`, at: row.createdAt, summary: row.title });

    const hypothesisIds = [...new Set(changes.map((row) => row.reasonHypothesisId).filter((id): id is string => id !== null))];
    const goalIds = [...new Set(changes.map((row) => row.reasonGoalId).filter((id): id is string => id !== null))];
    const hypothesisMeasure = new Map((hypothesisIds.length > 0 ? await db.select({ id: hypotheses.id, measureKey: hypotheses.measureKey }).from(hypotheses).where(inArray(hypotheses.id, hypothesisIds)) : []).map((row) => [row.id, row.measureKey]));
    const goalOf = new Map((goalIds.length > 0 ? await db.select().from(goals).where(inArray(goals.id, goalIds)) : []).map((row) => [row.id, row]));
    for (const row of changes) {
      const goal = row.reasonGoalId ? goalOf.get(row.reasonGoalId) : undefined;
      const measureKey = goal?.measureKey ?? (row.reasonHypothesisId ? hypothesisMeasure.get(row.reasonHypothesisId) : undefined) ?? null;
      found.push({ kind: "change", subjectId: row.id, title: row.title, decidedOn: dayOf(row.at), decision: row.summary, measureKey, goal: goal ? { startValue: goal.startValue, target: goal.target } : null, links: { goalId: row.reasonGoalId, hypothesisId: row.reasonHypothesisId ?? goal?.hypothesisId ?? null, testId: row.reasonExperimentId } });
    }
    return found;
  }

  /** Each decision of the function, newest first, compared over the window before and after it. */
  async function compare(companyId: string, businessFunctionId: string, now: Date) {
      const fn = await findFunction(db, companyId, businessFunctionId);
      if (!fn) throw new NotFoundError("Business function not found", { companyId, businessFunctionId });
      const { decisionWindowDays: window } = pacingOf(fn.pacing, (await findCompanyById(db, companyId))?.pacing);
      const zone = await zoneOf(db, fn.id);
      const dayOf = (at: Date): string => dayIn(zone, at);
      const decided = (await decidedOf(companyId, fn, zone)).sort((a, b) => (a.decidedOn === b.decidedOn ? a.subjectId.localeCompare(b.subjectId) : b.decidedOn.localeCompare(a.decidedOn)));

      const northStar = await activeNorthStarOf(db, companyId, fn.id);
      const values = northStar ? await measureValues(db, companyId, fn.id, northStar.measureKey) : null;
      const settleDays = values?.combine.settleDays ?? 0;
      // One value for each day, read at the end of the day in the function's timezone, from the first day any row compares.
      const first = decided.at(-1)?.decidedOn;
      const series = values && first ? seriesOf(values.readings, values.combine, new Date(endOfDay(addDays(first, -window), zone) - 1), now, now, zone) : [];

      const items: Compared[] = decided.map((row) => {
        const before = medianOver(series, addDays(row.decidedOn, -window), addDays(row.decidedOn, -1));
        const lastAfter = addDays(row.decidedOn, window);
        const after = medianOver(series, addDays(row.decidedOn, 1), lastAfter);
        // The days after are settled when the last one has passed by the settle time, and each reading in them is settled.
        const inAfter = (values?.readings ?? []).filter((reading) => dayOf(reading.readAt) > row.decidedOn && dayOf(reading.readAt) <= lastAfter);
        const settled = now.getTime() >= endOfDay(lastAfter, zone) + settleDays * DAY_MS && inAfter.every((reading) => isSettled(reading, settleDays, now));
        let effect: DecisionRow["effect"] = null;
        if (settled && northStar && before.median !== null && after.median !== null) {
          // A4: with no direction from the done value or the goal, the server claims no effect.
          // A goal gives a direction only for the measure of the north star.
          const up = upOf({ doneValue: northStar.doneValue, start: before.median, goal: row.measureKey === northStar.measureKey ? row.goal : null });
          if (up !== null) effect = effectOf({ before: before.median, after: after.median, spread: before.spread ?? 0, up });
        }
        const shown: DecisionRow = { kind: row.kind, subjectId: row.subjectId, title: row.title.slice(0, DECISION_TITLE_MAX), decidedOn: row.decidedOn, decision: row.decision, measureKey: row.measureKey, before: northStar ? before.median : null, after: northStar ? after.median : null, settled, effect };
        return { row: shown, links: row.links, spread: before.spread };
      });
      return { fn, northStar, window, items };
  }

  /** The text of an effect fact: the decision, its reason, the medians, the spread and the effect. */
  function effectText(item: Compared, measureKey: string, window: number): string {
    const { row } = item;
    return [
      `Decision on ${row.decidedOn}: ${row.title}.`,
      ...(row.decision ? [`Decision and reason: ${row.decision}`] : []),
      `The north star measure is ${measureKey}. Each median is over the ${window} days before or after the decision.`,
      `The median before was ${row.before ?? "none"}, and the median after was ${row.after ?? "none"}.`,
      `The spread before was ${item.spread ?? "none"}.`,
      row.effect ? `The effect is ${row.effect}.` : row.before === null || row.after === null ? "There are too few readings to compare, so the server claims no effect." : "The north star gives no direction, so the server claims no effect.",
    ].join("\n");
  }

  return {
    /** The decisions of the function, newest first, with the two counts. */
    async list(companyId: string, businessFunctionId: string): Promise<DecisionList> {
      const { items: compared, window } = await compare(companyId, businessFunctionId, clock());
      const items = compared.map((item) => item.row);
      return { items, decisions: items.length, gains: items.filter((row) => row.effect === "helped").length, windowDays: window };
    },

    /**
     * PRD AC 28: the daily job retains one `kind:effect` fact for each decision whose days after have settled. The
     * fact carries `effect:<value>`, or no effect tag when the north star gives no direction. Each decision is
     * retained once. The first fact makes the page "Decisions and their effects". Answers how many it retained.
     */
    async retainSettled(companyId: string, businessFunctionId: string, now: Date): Promise<number> {
      const memory = deps.memory;
      if (!memory) return 0;
      const { fn, northStar, window, items } = await compare(companyId, businessFunctionId, now);
      if (!northStar) return 0;
      const due = items.filter((item) => item.row.settled);
      if (due.length === 0) return 0;
      const done = new Set((await db.select({ kind: decisionEffects.kind, subjectId: decisionEffects.subjectId }).from(decisionEffects).where(eq(decisionEffects.businessFunctionId, fn.id))).map((row) => `${row.kind}:${row.subjectId}`));
      const fresh = due.filter((item) => !done.has(`${item.row.kind}:${item.row.subjectId}`));
      if (fresh.length === 0) return 0;
      const hypothesisIds = [...new Set(fresh.map((item) => item.links.hypothesisId).filter((id): id is string => id !== null))];
      const slugOf = new Map((hypothesisIds.length > 0 ? await db.select({ id: hypotheses.id, slug: hypotheses.slug }).from(hypotheses).where(inArray(hypotheses.id, hypothesisIds)) : []).map((row) => [row.id, row.slug]));
      let retained = 0;
      for (const item of fresh) {
        const { row, links } = item;
        const slug = links.hypothesisId ? slugOf.get(links.hypothesisId) : undefined;
        const tags = [
          fnTag(fn.slug),
          measureTag(northStar.measureKey),
          ...(links.goalId ? [`goal:${links.goalId}`] : []),
          ...(slug ? [hypothesisTag(slug)] : []),
          ...(links.testId ? [`test:${links.testId}`] : []),
          ...(row.effect ? [`effect:${row.effect}`] : []),
        ];
        const kept = await memory.retainEffect({ companyId, businessFunctionId: fn.id, documentId: `effect:${row.kind}:${row.subjectId}`, content: effectText(item, northStar.measureKey, window), context: `the effect of a ${row.kind} decision`, tags });
        if (!kept) continue;
        await db.insert(decisionEffects).values({ kind: row.kind, subjectId: row.subjectId, companyId, businessFunctionId: fn.id, effect: row.effect }).onConflictDoNothing();
        retained += 1;
      }
      if (retained > 0) await memory.effectsPage(companyId, fn.id);
      return retained;
    },
  };
}

export type DecisionService = ReturnType<typeof createDecisionService>;

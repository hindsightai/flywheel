import { packageInstallations } from "@hindsightai/db";
import { upgradePendingChecksWithin } from "./schedule";
import { writeRoutineRevision } from "./routines";
import { and, eq, isNull } from "drizzle-orm";
import { businessFunctions, deliverableTypes, facts, kpis, measures, routines } from "@hindsightai/db";
import { findSolution, measureKeyOf, type MeasureDefine, type KpiDefine, type Measure, type Solution, type SolutionReport } from "@hindsightai/shared";
import { listMeasures, listKpis } from "../repos/facts";
import { kpiOf } from "./kpis";
import type { SolutionServiceDeps } from "./solutions";

export const METRIC_SOLUTIONS = ["run-a-youtube-channel", "order-to-cash", "book-qualified-meetings"];
/**
 * The measures the solution's REPORTS lines become. One per line.
 *
 * The timezone is the function's own promise, so a number is read in the zone the function publishes in. A
 * solution that promises no zone takes the zone the install gives: the zone of the person who installs.
 */
export function measuresOf(solution: Solution, fallbackZone = "UTC"): MeasureDefine[] {
  const timezone = solution.promises?.timezone ?? fallbackZone;
  return solution.reports.map((report, index) => ({
    key: measureKeyOf(report, index),
    name: report.name,
    better: report.better,
    unit: report.unit,
    source: report.source,
    from: report.from,
    // The page a `browser` number is read on. The server compares it to the origin the agent's browser is on.
    origin: report.origin,
    readAtClock: report.readAt,
    timezone: report.timezone ?? timezone,
    ...(report.sourceBinding && { sourceBinding: report.sourceBinding }),
    ...(report.meaning ? { meaning: report.meaning } : {}),
    settleDays: 0,
  }));
}

export function reportKpis(measure: Pick<Measure, "id" | "key" | "name" | "timezone" | "unit">, report: SolutionReport, index: number, reportCount: number): KpiDefine[] {
  const defaults = kpiOf(measure, index);
  const windowDays = report.windowDays ?? defaults.windowDays;
  const source = { timezone: measure.timezone, unit: measure.unit };
  return [
    { ...defaults, windowDays, ...(report.calculation ? { calculation: { ...report.calculation, ...source } } : {}) },
    ...(report.comparisons ?? []).map((comparison, offset) => ({
      ...defaults, name: comparison.name, key: comparison.key,
      position: reportCount + index * 8 + offset, calculation: { ...comparison.calculation, ...source },
    })),
  ];
}

const legacyKeys: Record<string, string[]> = {
  "run-a-youtube-channel": ["video-views", "average-percentage-viewed"],
  "order-to-cash": ["amount-outstanding"],
  "book-qualified-meetings": ["meetings-booked"],
};

const priorInstructions: Record<string, string> = {
  "studio-reading": "Read the lifetime numbers in Studio for each published video: views, average percent watched and engaged views. Record each one with record_reading, for its video, at the time you read it.",
  "calendar-reading": "Read how many meetings are booked and record it with record_reading. Name the meetings booked since yesterday and the leads they came from.",
};

export async function upgradeCatalogMetrics(deps: Pick<SolutionServiceDeps, "db" | "facts" | "kpis">, companyId: string, functionId: string, dryRun = false) {
  return deps.db.transaction(async (tx) => {
    const [fn] = await tx.select({ key: businessFunctions.solutionKey }).from(businessFunctions)
      .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId))).for("update");
    if (!fn || !METRIC_SOLUTIONS.includes(fn.key)) return [];
    const [installed] = await tx.select({ id: packageInstallations.id }).from(packageInstallations).where(eq(packageInstallations.businessFunctionId, functionId));
    if (installed) return [];
    const solution = findSolution(fn.key)!;
    const existing = await listMeasures(tx, companyId, functionId);
    const metrics = await listKpis(tx, companyId, functionId);
    const zone = existing.find((m) => !m.createdByKind && !m.reason)?.timezone ?? "UTC";
    const changes: string[] = [];
    let bookingKey = "meetings-booked";
    for (const [index, template] of measuresOf(solution, zone).entries()) {
      let input = template;
      if (!input.meaning) continue;
      const binding = input.sourceBinding;
      if (binding && "typeKey" in binding && binding.typeKey) {
        const type = await tx.select({ id: deliverableTypes.id }).from(deliverableTypes).where(and(
          eq(deliverableTypes.businessFunctionId, functionId), eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.key, binding.typeKey),
        )).limit(1);
        if (!type.length) continue;
      }
      const report = solution.reports[index]!;
      let stored = existing.find((m) => m.key === input.key);
      let primary = metrics.find((k) => k.key === input.key);
      if (stored?.meaning) continue;
      if (stored) {
        if (!legacyKeys[fn.key]?.includes(input.key)) continue;
        // Without an install signature, retain the team's original definitions and evidence.
        if (stored.createdByKind || stored.reason || stored.unit !== input.unit || stored.settleDays !== 0) continue;
        const oldBalance = fn.key === "order-to-cash" && input.key === "amount-outstanding" && stored.source === "count" && stored.fromName === "deal rows";
        if (stored.name !== input.name || (!oldBalance && (stored.source !== input.source || stored.fromName !== input.from || stored.origin !== input.origin))) continue;
        if (primary && (primary.measureId !== stored.id || primary.name !== stored.name || primary.combine !== "latest" || primary.windowDays !== 30 || primary.dependsOn.length || primary.target !== null || primary.calculation)) continue;
        if (oldBalance || input.key === "meetings-booked") {
          const prior = await tx.select({ id: facts.id }).from(facts).where(and(eq(facts.companyId, companyId), eq(facts.businessFunctionId, functionId), eq(facts.measureId, stored.id))).limit(1);
          if (prior.length) {
            const key = oldBalance ? "reconciled-amount-outstanding" : "daily-meetings-booked";
            if (!oldBalance) bookingKey = key;
            if (existing.some(m => m.key === key) || metrics.some(k => k.key === key)) continue;
            input = { ...input, key, name: oldBalance ? "Reconciled amount outstanding" : "Daily meetings booked" };
            stored = undefined;
            primary = undefined;
          }
        }
      } else if (primary) continue;
      changes.push((stored ? "classify " : "create ") + input.key);
      let id = stored?.id ?? "";
      if (!dryRun) {
        if (stored) {
          await tx.update(measures).set({ meaning: input.meaning, ...(input.sourceBinding && { sourceBinding: input.sourceBinding }), name: input.name, source: input.source, fromName: input.from }).where(and(eq(measures.companyId, companyId), eq(measures.businessFunctionId, functionId), eq(measures.id, stored.id)));
        } else id = (await deps.facts.defineWithin(tx, companyId, functionId, input)).id;
      }
      for (const metric of reportKpis({ ...input, id, timezone: stored?.timezone ?? input.timezone }, report, index, solution.reports.length)) {
        const old = metrics.find((k) => k.key === metric.key);
        if (old && old.id !== primary?.id) continue;
        changes.push((old ? "classify KPI " : "create KPI ") + metric.key);
        if (dryRun) continue;
        if (old) await tx.update(kpis).set({ name: metric.name, calculation: metric.calculation }).where(and(eq(kpis.companyId, companyId), eq(kpis.businessFunctionId, functionId), eq(kpis.id, old.id)));
        else await deps.kpis.defineWithin(tx, companyId, functionId, metric);
      }
    }
    if (changes.length && !dryRun) await upgradePendingChecksWithin(tx, companyId, functionId);
    for (const routine of solution.routines) {
      const previous = priorInstructions[routine.key];
      if (!previous) continue;
      const where = and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, functionId), eq(routines.name, routine.name), eq(routines.instructions, previous), isNull(routines.reason));
      if (!(await tx.select({ id: routines.id }).from(routines).where(where).limit(1)).length) continue;
      changes.push("update routine " + routine.key);
      if (!dryRun) {
        const changed = await tx.update(routines).set({ instructions: routine.instruction.replace("meetings-booked", bookingKey), updatedAt: new Date() }).where(where).returning();
        for (const row of changed) await writeRoutineRevision(tx, companyId, row, "Updated the catalog metric reading instructions.", null);
      }
    }
    return changes;
  });
}

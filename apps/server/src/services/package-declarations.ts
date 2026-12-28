import { and, eq } from "drizzle-orm";
import { businessFunctions, type packageInstallations, deliverableTypes, kpis, measures, type Tx } from "@hindsightai/db";
import {
  DashboardDefinition,
  resolveDashboardPreset,
  stableStringify,
  type DeliverableTypeCreate,
  type MeasureDefine,
  type Solution,
} from "@hindsightai/shared";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError } from "../errors";
import { listMeasures, listKpis, newestFact } from "../repos/facts";
import { measuresOf, reportKpis } from "./catalog-metrics";
import { dashboardBindings } from "./dashboard-layout";
import { changeWorkDefinition } from "./work-definitions";
import { typesOf, lifecycleTypeKeyOf, type SolutionServiceDeps } from "./solutions";

type Deps = Pick<SolutionServiceDeps, "facts" | "kpis" | "businessFunctions">;
type Compare = <T>(path: string[], base: T, local: T, incoming: T) => T;
const same = (a: unknown, b: unknown) => stableStringify(a) === stableStringify(b);
const typeFields = (t: DeliverableTypeCreate) => ({
  label: t.label,
  fields: t.fields,
  completedBy: t.completedBy,
  deliverableMedia: t.deliverableMedia ?? null,
  maxBytes: t.maxBytes ?? null,
  isDeliverable: t.isDeliverable,
  resultAfterHours: t.resultAfterHours ?? null,
  resultReadsAtHours: t.resultReadsAtHours ?? null,
});
const metricFields = (m: MeasureDefine) => ({
  better: m.better ?? "higher",
  name: m.name,
  unit: m.unit,
  source: m.source,
  fromName: m.from,
  origin: m.origin,
  readAtClock: m.readAtClock,
  timezone: m.timezone,
  meaning: m.meaning ?? null,
  sourceBinding: m.sourceBinding ?? null,
  settleDays: m.settleDays,
});
type Sources = NonNullable<(typeof packageInstallations.$inferSelect)["sources"]>;

/** Legacy installers omitted the author only on their original defaults. Require matching declarations as well. */
export async function legacyDeclarationSources(tx: Tx, companyId: string, functionId: string, solution: Solution, zone: string) {
  const declaredTypes = typesOf(solution);
  const types = await tx.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, functionId));
  const localMeasures = await listMeasures(tx, companyId, functionId);
  const localKpis = await listKpis(tx, companyId, functionId);
  const owned: Required<Pick<Sources, "types" | "measures" | "kpis">> = { types: {}, measures: {}, kpis: {} };
  for (const type of types) {
    const original = declaredTypes.find((entry) => entry.key === type.key);
    if (original && !type.createdByKind && !type.reason && type.label === original.label && same(type.fields, original.fields))
      owned.types[type.key] = type.id;
  }
  for (const [index, declared] of measuresOf(solution, zone).entries()) {
    const local = localMeasures.find((entry) => entry.key === declared.key);
    if (
      !local ||
      local.createdByKind ||
      local.reason ||
      !Object.entries(metricFields(declared)).every(([key, value]) => same(local[key as keyof typeof local], value))
    )
      continue;
    owned.measures[local.key] = local.id;
    for (const metric of reportKpis({ ...declared, id: local.id }, solution.reports[index]!, index, solution.reports.length)) {
      const kpi = localKpis.find((entry) => entry.key === metric.key && entry.measureId === local.id);
      if (
        kpi &&
        kpi.name === metric.name &&
        kpi.windowDays === metric.windowDays &&
        kpi.combine === metric.combine &&
        same(kpi.calculation, metric.calculation ?? null)
      )
        owned.kpis[kpi.key] = kpi.id;
    }
  }
  return owned;
}

/** Existing readings, item histories and user-owned definitions survive the removal of a catalog default. */
export async function reconcilePackageDeclarations(
  tx: Tx,
  deps: Deps,
  fn: typeof businessFunctions.$inferSelect,
  sources: Sources,
  base: Solution,
  next: Solution,
  zone: string,
  compare: Compare,
  actor?: RequestActor,
) {
  const { companyId, id } = fn;
  const dashboardChanged = !same(base.dashboard, next.dashboard) || !same(base.reports, next.reports) || !same(typesOf(base), typesOf(next));
  const beforeDashboard = dashboardChanged
    ? (sources.dashboardBase ?? resolveDashboardPreset(await dashboardBindings(tx, companyId, id), base.dashboard))
    : undefined;
  if (!sources.types || !sources.measures || !sources.kpis) {
    const legacy = await legacyDeclarationSources(tx, companyId, id, base, zone);
    sources.types ??= legacy.types;
    sources.measures ??= legacy.measures;
    sources.kpis ??= legacy.kpis;
  }
  const oldTypes = new Map(typesOf(base).map((t) => [t.key, t]));
  const localTypes = await tx.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, id)).for("update");
  for (const candidate of typesOf(next)) {
    const old = oldTypes.get(candidate.key);
    const local = localTypes.find((t) => t.key === candidate.key);
    if (!old) {
      if (local) {
        if (sources.types[candidate.key] !== local.id) compare(["types", candidate.key], null, local.id, candidate.label);
        continue;
      }
      if (actor) {
        const typeId = await deps.businessFunctions.addTypeWithin(tx, companyId, id, candidate);
        sources.types[candidate.key] = typeId;
        if (candidate.key === lifecycleTypeKeyOf(next))
          await tx.update(deliverableTypes).set({ pipelineId: fn.pipelineId }).where(eq(deliverableTypes.id, typeId));
      }
      continue;
    }
    if (!local || sources.types[candidate.key] !== local.id || same(old, candidate)) continue;
    const { label, fields, completedBy, deliverableMedia, maxBytes, isDeliverable, resultAfterHours, resultReadsAtHours } = local;
    const current = { label, fields, completedBy, deliverableMedia, maxBytes, isDeliverable, resultAfterHours, resultReadsAtHours };
    const merged = compare(["types", candidate.key], typeFields(old), current, typeFields(candidate));
    if (!actor || same(merged, current)) continue;
    const { fields: nextFields, ...metadata } = merged;
    if (!same(fields, nextFields))
      await changeWorkDefinition(tx, companyId, id, actor, {
        action: "apply",
        typeId: local.id,
        expectedVersion: local.activeVersion,
        fields: nextFields,
        reason: "Updated package work-product declaration",
      });
    await tx.update(deliverableTypes).set(metadata).where(eq(deliverableTypes.id, local.id));
  }
  const oldReports = new Map(measuresOf(base, zone).map((m, i) => [m.key, { m, i }]));
  const existing = await listMeasures(tx, companyId, id);
  const currentKpis = await listKpis(tx, companyId, id);
  for (const [index, candidate] of measuresOf(next, zone).entries()) {
    const prior = oldReports.get(candidate.key);
    const local = existing.find((m) => m.key === candidate.key);
    let measureId = local?.id;
    if (!prior) {
      if (local && sources.measures[candidate.key] !== local.id) {
        compare(["measures", candidate.key], null, local.id, candidate.name);
        continue;
      }
      if (actor && !local) {
        measureId = (await deps.facts.defineWithin(tx, companyId, id, candidate)).id;
        sources.measures[candidate.key] = measureId;
      }
    } else if (local && sources.measures[candidate.key] === local.id) {
      const { name, better, unit, source, fromName, origin, readAtClock, timezone, meaning, sourceBinding, settleDays } = local;
      const current = { name, better, unit, source, fromName, origin, readAtClock, timezone, meaning, sourceBinding, settleDays };
      const merged = compare(["measures", candidate.key], metricFields(prior.m), current, metricFields(candidate));
      if (
        merged.better !== better || merged.unit !== unit ||
        !same(merged.meaning, meaning) ||
        !same(merged.sourceBinding, sourceBinding) ||
        merged.source !== source ||
        merged.origin !== origin ||
        merged.timezone !== timezone
      ) {
        if (await newestFact(tx, local.id))
          throw new ConflictError(`Measure ${candidate.key} has recorded observations. Give the changed series a new key.`);
      }
      if (actor && !same(merged, current))
        await tx
          .update(measures)
          .set({ ...merged, updatedAt: new Date() })
          .where(eq(measures.id, local.id));
    }
    if (!measureId || sources.measures[candidate.key] !== measureId) continue;
    const oldKpis = new Map(
      prior ? reportKpis({ ...prior.m, id: measureId }, base.reports[prior.i]!, prior.i, base.reports.length).map((k) => [k.key, k]) : [],
    );
    for (const k of reportKpis({ ...candidate, id: measureId }, next.reports[index]!, index, next.reports.length)) {
      const previous = oldKpis.get(k.key);
      const localKpi = currentKpis.find((c) => c.key === k.key);
      if (!previous && !localKpi) {
        if (actor) sources.kpis[k.key] = (await deps.kpis.defineWithin(tx, companyId, id, k)).id;
        continue;
      }
      if (!previous || !localKpi || sources.kpis[k.key] !== localKpi.id || localKpi.measureId !== measureId) continue;
      const { name, windowDays, calculation, position, combine } = localKpi;
      const current = { name, windowDays, calculation, position, combine };
      const fields = (value: typeof k) => ({
        name: value.name,
        windowDays: value.windowDays,
        calculation: value.calculation ?? null,
        position: value.position,
        combine: value.combine,
      });
      const merged = compare(["kpis", k.key], fields(previous), current, fields(k));
      if (actor && !same(merged, current))
        await tx
          .update(kpis)
          .set({ ...merged, updatedAt: new Date() })
          .where(eq(kpis.id, localKpi.id));
    }
  }
  if (!beforeDashboard || (!next.dashboard && !fn.dashboardDefinition && !base.dashboard)) return;
  const proposed = resolveDashboardPreset(await dashboardBindings(tx, companyId, id), next.dashboard);
  if (actor) sources.dashboardBase = proposed;
  const local = fn.dashboardDefinition ?? beforeDashboard;
  const resolved = compare(["dashboard"], beforeDashboard, local, proposed);
  const result = DashboardDefinition.safeParse(resolved);
  if (!result.success) throw new ConflictError("Package dashboard and team edits refer to different widgets. Resolve the layout before upgrading.");
  if (actor && (!fn.dashboardDefinition || !same(local, result.data))) {
    const updated = await tx
      .update(businessFunctions)
      .set({ dashboardDefinition: result.data, dashboardRevision: fn.dashboardRevision + 1 })
      .where(and(eq(businessFunctions.id, id), eq(businessFunctions.dashboardRevision, fn.dashboardRevision)))
      .returning({ id: businessFunctions.id });
    if (!updated.length) throw new ConflictError("Dashboard changed while applying the package");
  }
}

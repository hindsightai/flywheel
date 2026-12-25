import { functionDefinition } from "../repos/function-definition";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { businessFunctions, deliverableTypes, workProducts, type Executor } from "@hindsightai/db";
import {
  DashboardDefinition,
  resolveDashboardPreset,
  type DashboardAvailable,
  type DashboardIssue,
  type DashboardLayout,
  type DashboardMetricRef,
  type DashboardPreset,
} from "@hindsightai/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { listMeasures, listKpis } from "../repos/facts";
import { activeNorthStarOf } from "./north-stars";
import { classified } from "./metric-series";

const functionScope = (companyId: string, id: string) => and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, id));
export async function dashboardBindings(db: Executor, companyId: string, id: string): Promise<DashboardAvailable> {
  const [measures, kpis, goal, types] = await Promise.all([
    listMeasures(db, companyId, id),
    listKpis(db, companyId, id),
    activeNorthStarOf(db, companyId, id),
    db
      .select()
      .from(deliverableTypes)
      .where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, id)))
      .orderBy(asc(deliverableTypes.createdAt), asc(deliverableTypes.id)),
  ]);
  const target = measures.find((m) => m.key === goal?.measureKey);
  // An explicit goal pins its definition. Otherwise follow the default
  // series through replacements without hiding historical chart bindings.
  const ordered = [...measures].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  const successors = new Map(ordered.flatMap(m => m.predecessorMeasureId ? [[m.predecessorMeasureId, m] as const] : []));
  const overview = kpis.find(k => k.calculation?.overview && (target ? k.measureId === target.id : !successors.has(k.measureId)));
  let primaryMeasure = target ?? ordered[0];
  while (!target && primaryMeasure && successors.has(primaryMeasure.id)) {
    const id = primaryMeasure.id;
    primaryMeasure = successors.get(id);
    successors.delete(id);
  }
  const primaryKpi = overview ?? kpis.find(k => k.measureId === primaryMeasure?.id);
  const metrics: DashboardAvailable["metrics"] = [];
  for (const measure of measures) {
    if (kpis.some((k) => k.measureId === measure.id && classified(measure, k))) continue;
    metrics.push({
      ref: { kind: "measure", id: measure.id },
      key: measure.key,
      name: measure.name,
      unit: measure.unit,
      currency: null,
      periodDays: 1,
      timezone: measure.timezone,
      subject: measure.meaning?.subject ?? "function",
      typeKey: measure.meaning?.workProductTypeKey ?? null,
      calculation: "latest",
      primary: measure.id === primaryMeasure?.id,
    });
  }
  for (const kpi of kpis) {
    const measure = measures.find((m) => m.id === kpi.measureId);
    if (!measure || !classified(measure, kpi)) continue;
    const calculation = kpi.calculation!;
    metrics.push({
      ref: { kind: "kpi", id: kpi.id },
      key: kpi.key,
      name: kpi.name,
      unit: calculation.unit,
      currency: calculation.currency ?? null,
      periodDays: ["period_sum", "checkpoint_median"].includes(calculation.kind) ? kpi.windowDays : 1,
      timezone: calculation.timezone,
      subject: measure.meaning!.subject,
      typeKey: measure.meaning!.workProductTypeKey ?? null,
      calculation: calculation.kind,
      primary: kpi.id === primaryKpi?.id,
    });
  }
  return {
    metrics,
    types: types.map((t) => ({
      id: t.id,
      key: t.key,
      label: t.label,
      isDeliverable: t.isDeliverable,
      fields: t.fields.map((f) => f.name),
    })),
  };
}

async function inspect(
  db: Executor,
  companyId: string,
  functionId: string,
  definition: DashboardDefinition,
  available: DashboardAvailable,
) {
  const ids = definition.widgets.flatMap((w) => (w.kind === "latest" && w.workProductId ? [w.workProductId] : []));
  const subjects = ids.length
    ? await db
        .select({ id: workProducts.id, type: workProducts.typeId })
        .from(workProducts)
        .where(and(eq(workProducts.companyId, companyId), eq(workProducts.businessFunctionId, functionId), inArray(workProducts.id, ids)))
    : [];
  const issues: DashboardIssue[] = [];
  for (const w of definition.widgets) {
    const report = (message: string, column?: number) =>
      issues.push({ widgetId: w.id, message, ...(column === undefined ? {} : { column }) });
    const metric = (ref: DashboardMetricRef, column?: number) => {
      const binding = available.metrics.find((m) => ref.id === m.ref.id && ref.kind === m.ref.kind);
      if (!binding) report(`Replace unavailable ${ref.kind} ${ref.id} with a metric from this function.`, column);
      return binding;
    };
    if (w.kind === "inventory") {
      const type = available.types.find((t) => t.id === w.typeId);
      if (!type) {
        report("Choose a work type installed in this function.");
        continue;
      }
      if (w.filter === "published" && !type.isDeliverable) report("The published filter requires a deliverable type.");
      w.columns.forEach((col, index) => {
        if (col.kind === "field") {
          if (!type.fields.includes(col.key)) report(`Replace field ${col.key} with a field declared on ${type.label}.`, index);
        } else {
          const m = metric(col.series, index);
          if (m && (m.subject !== "work_product" || (m.typeKey && m.typeKey !== type.key)))
            report(`Choose an item-scoped metric for ${type.label}.`, index);
        }
      });
    } else if (w.kind === "latest") {
      const m = metric(w.series);
      if (m?.subject === "work_product" && m.calculation === "latest" && !w.workProductId)
        report("Choose a work product for this per-item reading.");
      if (w.workProductId) {
        const subject = subjects.find((s) => s.id === w.workProductId);
        if (
          !subject ||
          m?.subject !== "work_product" ||
          (m.typeKey && available.types.find((t) => t.id === subject.type)?.key !== m.typeKey)
        )
          report("Choose a work product of the metric's declared type in this function.");
      }
    } else {
      const series = w.series.map((ref) => metric(ref)).filter((m) => m !== undefined);
      if (series.some((m) => m.subject === "work_product" && m.calculation === "latest"))
        report("A per-item reading needs a work product. Use a latest reading or inventory column.");
      const first = series[0];
      if (
        first &&
        series.length > 1 &&
        series.some(
          (m) =>
            m.unit !== first.unit ||
            m.currency !== first.currency ||
            (m.unit === "money_cents" && !m.currency) ||
            m.timezone !== first.timezone ||
            m.periodDays !== first.periodDays,
        )
      )
        report("Choose series with matching units, currency, reporting timezone and period.");
    }
  }
  return issues;
}

/** Initialize an explicit suggestion once. A custom function's common suggestion follows its declarations until edited. */
export async function initializeDashboardLayout(db: Executor, companyId: string, id: string, preset: DashboardPreset) {
  const available = await dashboardBindings(db, companyId, id);
  const definition = DashboardDefinition.parse(resolveDashboardPreset(available, preset));
  await db
    .update(businessFunctions)
    .set({ dashboardDefinition: definition })
    .where(and(functionScope(companyId, id), isNull(businessFunctions.dashboardDefinition)));
}

export async function readDashboardLayout(db: Executor, companyId: string, id: string): Promise<DashboardLayout> {
  const scope = functionScope(companyId, id);
  const [fn] = await db
    .select({
      definition: businessFunctions.dashboardDefinition,
      revision: businessFunctions.dashboardRevision,
      solutionKey: businessFunctions.solutionKey,
    })
    .from(businessFunctions)
    .where(scope);
  if (!fn) throw new NotFoundError("Business function not found.");
  const available = await dashboardBindings(db, companyId, id);
  const preset = fn.definition ? undefined : (await functionDefinition(db, id, fn.solutionKey))?.dashboard;
  const definition = fn.definition ?? DashboardDefinition.parse(resolveDashboardPreset(available, preset));
  if (!fn.definition && preset) {
    const saved = await db
      .update(businessFunctions)
      .set({ dashboardDefinition: definition })
      .where(and(scope, isNull(businessFunctions.dashboardDefinition)))
      .returning({ id: businessFunctions.id });
    if (!saved.length) return readDashboardLayout(db, companyId, id);
  }
  return { revision: fn.revision, definition, available, issues: await inspect(db, companyId, id, definition, available) };
}

export async function replaceDashboardLayout(
  db: Executor,
  companyId: string,
  id: string,
  expectedRevision: number,
  definition: DashboardDefinition,
): Promise<DashboardLayout> {
  const available = await dashboardBindings(db, companyId, id);
  const issues = await inspect(db, companyId, id, definition, available);
  if (issues.length) throw new ValidationError(issues[0]!.message, { issues });
  const [updated] = await db
    .update(businessFunctions)
    .set({ dashboardDefinition: definition, dashboardRevision: expectedRevision + 1 })
    .where(and(functionScope(companyId, id), eq(businessFunctions.dashboardRevision, expectedRevision)))
    .returning({ revision: businessFunctions.dashboardRevision });
  if (!updated) {
    const [actual] = await db
      .select({ revision: businessFunctions.dashboardRevision })
      .from(businessFunctions)
      .where(functionScope(companyId, id));
    if (!actual) throw new NotFoundError("Business function not found.");
    throw new ConflictError("The dashboard changed. Read its current definition and revision before retrying.", {
      revision: actual.revision,
    });
  }
  return { revision: updated.revision, definition, available, issues };
}

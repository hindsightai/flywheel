import type { DashboardAvailable, DashboardDefinition, DashboardPreset, DashboardWidget } from "./api/function-dashboard";

type Metric = DashboardAvailable["metrics"][number];
const needsItem = (metric: Metric) => metric.subject === "work_product" && metric.calculation === "latest";

function commonDashboard(available: DashboardAvailable, workFirst: boolean): DashboardDefinition {
  const primary = available.metrics.find((m) => m.primary && !needsItem(m)) ?? available.metrics.find((m) => !needsItem(m));
  const analytics: DashboardWidget[] = primary
    ? [{ kind: "trend", id: "primary", title: primary.name, series: [primary.ref], chart: "line", periodDays: 30, periodOptions: [7, 30] }]
    : [];
  const work: DashboardWidget[] = available.types.slice(0, 99).map((type) => ({
    kind: "inventory",
    id: "work-" + type.id,
    title: type.label,
    typeId: type.id,
    view: "table",
    filter: type.isDeliverable ? "all" : "open",
    pageSize: 10,
    showPreview: true,
    columns: [],
  }));
  const widgets = workFirst ? [...work, ...analytics] : [...analytics, ...work];
  return { width: "reading", showStrategy: true, widgets, sections: [{ id: "dashboard", kind: "widgets", widgetIds: widgets.map((w) => w.id) }] };
}

/** Resolve once with installed identities. Both catalog upgrades and new installs use these same declarations. */
export function resolveDashboardPreset(available: DashboardAvailable, preset?: DashboardPreset): DashboardDefinition {
  if (!preset || preset.kind === "common") return commonDashboard(available, preset?.order === "work-first");
  const widgets: DashboardWidget[] = [];
  const placements = new Map<string, string[]>();
  const trendKeys = new Set(preset.widgets.flatMap((w) => (w.kind === "trend" ? [w.metricKey] : [])));
  for (const slot of preset.widgets) {
    const resolved: DashboardWidget[] = [];
    if (slot.kind === "trend") {
      const metric = available.metrics.find((m) => m.key === slot.metricKey && !needsItem(m));
      if (metric)
        resolved.push({
          kind: "trend",
          id: slot.id,
          title: slot.title,
          chart: slot.chart,
          periodDays: slot.periodDays,
          periodOptions: slot.periodOptions,
          series: [metric.ref],
        });
    } else if (slot.kind === "latest") {
      const keys = slot.metricKeys;
      for (const m of available.metrics
        .filter((m) => !needsItem(m) && (keys === "supporting" ? !trendKeys.has(m.key) : keys.includes(m.key)))
        .slice(0, 64)) {
        resolved.push({ kind: "latest", id: slot.id + "-" + m.ref.id, series: m.ref, title: m.name, ...(keys === "supporting" ? {omitUnreadPublishedCount:true} : {}) });
      }
    } else {
      const type = available.types.find((t) => t.key === slot.typeKey);
      if (type) {
        const keys = slot.metrics;
        const columns: Extract<DashboardWidget, { kind: "inventory" }>["columns"] = (slot.fields ?? [])
          .filter((field) => type.fields.includes(field))
          .map((key) => ({ kind: "field", key }));
        for (const m of available.metrics) {
          if (needsItem(m) && (!m.typeKey || m.typeKey === type.key) && (keys === "latest-per-item" || keys?.includes(m.key))) {
            columns.push({ kind: "metric", series: m.ref });
          }
        }
        resolved.push({
          kind: "inventory",
          id: slot.id,
          title: slot.title,
          typeId: type.id,
          view: slot.view,
          filter: slot.filter,
          pageSize: slot.pageSize,
          showPreview: slot.showPreview,
          previewOnly: slot.previewOnly,
          ...(slot.cardLink && { cardLink: slot.cardLink }),
          columns: columns.slice(0, 32),
          description: slot.description,
          emptyText: slot.emptyText,
          itemLabel: slot.itemLabel,
        });
      }
    }
    placements.set(
      slot.id,
      resolved.map((w) => w.id),
    );
    widgets.push(...resolved);
  }
  const placedIds = (ids: string[]) => ids.flatMap((id) => placements.get(id) ?? []);
  return {
    width: preset.width,
    ...(preset.showStrategy !== undefined ? {showStrategy:preset.showStrategy} : {}),
    widgets,
    sections: preset.sections.map((s) =>
      s.kind === "widgets"
        ? { ...s, widgetIds: placedIds(s.widgetIds) }
        : { ...s, tabs: s.tabs.map((t) => ({ ...t, widgetIds: placedIds(t.widgetIds) })) },
    ),
  };
}

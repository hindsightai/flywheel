import type { DashboardDefinition, DashboardMetricRef, ProgressMeasure } from "@hindsight-os/shared";

export function matchesSeries(measure: ProgressMeasure, ref: DashboardMetricRef) {
  return ref.kind === "kpi" ? measure.metric?.kpiId === ref.id : measure.measureId === ref.id;
}

/** The first displayed trend or reading is the function's dashboard primary series. */
export function primarySeries(definition?: DashboardDefinition) {
  for (const section of definition?.sections ?? []) {
    const ids =
      section.kind === "widgets" ? section.widgetIds : (section.tabs.find((tab) => tab.id === section.defaultTab)?.widgetIds ?? []);
    for (const id of ids) {
      const widget = definition?.widgets.find((widget) => widget.id === id);
      if (widget?.kind === "trend") return widget.series[0];
      if (widget?.kind === "latest" && !widget.workProductId) return widget.series;
    }
  }
}

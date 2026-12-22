import { expect, it } from "vitest";
import { DashboardDefinition } from "../../src/api/function-dashboard";

const metric = { kind: "kpi", id: "71c72bf0-6974-4220-8451-8d81c2556457" };
const widget = {
  id: "trend",
  title: "Resolution time",
  kind: "trend",
  series: [metric],
  chart: "bar",
  periodDays: 30,
  periodOptions: [7, 30],
};
const section = { id: "metrics", kind: "widgets", widgetIds: ["trend"] };
const definition = { width: "reading", widgets: [widget], sections: [section] };

it("parses a custom function's ordered presentation", () => {
  expect(DashboardDefinition.parse(definition)).toEqual(definition);
});
it.each([
  { widgets: [widget, widget] },
  { widgets: [{ ...widget, kind: "iframe" }] },
  { widgets: [{ ...widget, rawData: [] }] },
  { widgets: [{ ...widget, periodDays: 60 }] },
  { sections: [{ ...section, widgetIds: ["unknown"] }] },
  {
    sections: [
      {
        id: "metrics",
        kind: "tabs",
        title: "Results",
        defaultTab: "missing",
        tabs: [{ id: "items", label: "Items", layout: "stack", widgetIds: ["trend"] }],
      },
    ],
  },
])("rejects invalid presentation %j", (changes) => {
  expect(DashboardDefinition.safeParse({ ...definition, ...changes }).success).toBe(false);
});

it("lets a custom function apply the catalog presentation to its own installed declarations", async () => {
  const { resolveDashboardPreset, RUN_A_YOUTUBE_CHANNEL } = await import("../../src");
  const available = {
    metrics: [
      {
        ref: { kind: "measure" as const, id: "00000000-0000-4000-8000-000000000001" },
        key: "channel-daily-views",
        name: "Daily views",
        unit: "count",
        subject: "function" as const,
        timezone: "UTC",
        periodDays: 1,
        primary: true,
        currency: null,
        typeKey: null,
        calculation: "latest",
      },
    ],
    types: [{ id: "00000000-0000-4000-8000-000000000002", key: "short-video", label: "Video", isDeliverable: true, fields: ["region"] }],
  };
  const custom = DashboardDefinition.parse(resolveDashboardPreset(available, RUN_A_YOUTUBE_CHANNEL.dashboard));
  expect(custom.widgets[0]).toMatchObject({ kind: "trend", series: [available.metrics[0]!.ref] });
  expect(custom.widgets.slice(1)).toMatchObject([{ typeId: available.types[0]!.id }, { typeId: available.types[0]!.id }]);
  expect(custom.widgets.find(widget => widget.id === "gallery")).toMatchObject({view:"cards",previewOnly:true});
  expect(custom.sections[0]).toMatchObject({ kind: "tabs", defaultTab: "overview" });
  const missing = DashboardDefinition.parse(resolveDashboardPreset({ ...available, metrics: [] }, RUN_A_YOUTUBE_CHANNEL.dashboard));
  expect(missing.widgets).toEqual(custom.widgets.slice(1));
});

it("keeps completed internal work discoverable in the common inventory", async () => {
  const { resolveDashboardPreset } = await import("../../src");
  const types = [{ id: metric.id, key: "case", label: "Case", isDeliverable: false, fields: [] }];
  const layout = resolveDashboardPreset({ types, metrics: [] });
  expect(layout.widgets[0]).toMatchObject({ kind: "inventory", filter: "all" });
});

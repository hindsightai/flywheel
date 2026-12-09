import { expect, it } from "vitest";
import { DashboardDefinition } from "../../src/api/function-dashboard";

const metric = { kind: "kpi", id: "71c72bf0-6974-4220-8451-8d81c2556457" };
const widget = { id: "trend", title: "Resolution time", kind: "trend", series: [metric], chart: "bar", periodDays: 30, periodOptions: [7, 30] };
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
  { sections: [{ id: "metrics", kind: "tabs", title: "Results", defaultTab: "missing", tabs: [{id:"items", label:"Items", layout:"stack", widgetIds:["trend"]}] }] },
])("rejects invalid presentation %j", (changes) => {
  expect(DashboardDefinition.safeParse({ ...definition, ...changes }).success).toBe(false);
});

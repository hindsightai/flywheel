import { z } from "zod";
import { Id } from "../domain/slug";

const localId = z.string().min(1).max(96);
const title = z.string().trim().min(1).max(240);
const days = z.number().int().min(1).max(366);
export const DashboardMetricRef = z.strictObject({ kind: z.enum(["measure", "kpi"]), id: Id });
export type DashboardMetricRef = z.infer<typeof DashboardMetricRef>;

const widgetBase = { id: localId, title };
export const DashboardWidget = z.discriminatedUnion("kind", [
  z.strictObject({
    ...widgetBase,
    kind: z.literal("trend"),
    series: z.array(DashboardMetricRef).min(1).max(8),
    chart: z.enum(["line", "bar"]),
    periodDays: days,
    periodOptions: z.array(days).min(1).max(12),
  }),
  z.strictObject({ ...widgetBase, kind: z.literal("latest"), series: DashboardMetricRef, workProductId: Id.optional(), omitUnreadPublishedCount: z.boolean().optional() }),
  z.strictObject({
    ...widgetBase,
    kind: z.literal("inventory"),
    typeId: Id,
    filter: z.enum(["open", "published", "all"]),
    view: z.enum(["table", "cards"]),
    pageSize: z.number().int().min(1).max(100),
    showPreview: z.boolean().optional(),
    previewOnly: z.boolean().optional(),
    cardLink: z.enum(["work_details", "published_work"]).optional(),
    description: title.optional(),
    emptyText: title.optional(),
    itemLabel: title.optional(),
    columns: z
      .array(
        z.discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("field"), key: title }),
          z.strictObject({ kind: z.literal("metric"), series: DashboardMetricRef }),
        ]),
      )
      .max(32),
  }),
]);
export type DashboardWidget = z.infer<typeof DashboardWidget>;

const widgetIds = z.array(localId).max(100);
export const DashboardSection = z.discriminatedUnion("kind", [
  z.strictObject({ id: localId, kind: z.literal("widgets"), title: title.optional(), widgetIds }),
  z.strictObject({
    id: localId,
    kind: z.literal("tabs"),
    title,
    defaultTab: localId,
    tabs: z
      .array(
        z.strictObject({
          id: localId,
          label: title,
          layout: z.enum(["stack", "primary-aside"]),
          asideTitle: title.optional(),
          widgetIds,
        }),
      )
      .min(1)
      .max(16),
  }),
]);
export type DashboardSection = z.infer<typeof DashboardSection>;
export const DashboardDefinition = z
  .strictObject({
    width: z.enum(["wide", "reading"]),
    showStrategy: z.boolean().optional(),
    widgets: z.array(DashboardWidget).max(100),
    sections: z.array(DashboardSection).max(32),
  })
  .superRefine((v, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const unique = (values: string[], category: string) => {
      if (new Set(values).size !== values.length) fail(`Duplicate ${category}.`);
    };
    unique(
      v.widgets.map((w) => w.id),
      "widget ID",
    );
    unique(
      v.sections.map((s) => s.id),
      "section ID",
    );
    const placed: string[] = [];
    for (const section of v.sections) {
      if (section.kind === "widgets") placed.push(...section.widgetIds);
      else {
        unique(
          section.tabs.map((t) => t.id),
          "tab ID",
        );
        if (!section.tabs.some((t) => t.id === section.defaultTab)) fail(`Choose a default tab in ${section.id}.`);
        for (const tab of section.tabs) placed.push(...tab.widgetIds);
      }
    }
    unique(placed, "widget placement");
    for (const id of placed) if (!v.widgets.some((w) => w.id === id)) fail(`Unknown widget ${id}.`);
    for (const w of v.widgets) {
      if (!placed.includes(w.id)) fail(`Place widget ${w.id} in a section.`);
      if (w.kind === "trend") {
        if (!w.periodOptions.includes(w.periodDays)) fail(`Include the default period in ${w.id}'s period options.`);
        unique(
          w.series.map((s) => s.kind + s.id),
          "trend series",
        );
      }
    }
  });
export type DashboardDefinition = z.infer<typeof DashboardDefinition>;
export const DashboardAvailable = z.object({
  metrics: z.array(
    z.object({
      ref: DashboardMetricRef,
      key: z.string(),
      name: z.string(),
      unit: z.string(),
      currency: z.string().nullable(),
      periodDays: z.number(),
      timezone: z.string(),
      subject: z.enum(["function", "work_product"]),
      typeKey: z.string().nullable(),
      calculation: z.string(),
      primary: z.boolean(),
    }),
  ),
  types: z.array(z.object({ id: Id, key: z.string(), label: z.string(), isDeliverable: z.boolean(), fields: z.array(z.string()) })),
});
export type DashboardAvailable = z.infer<typeof DashboardAvailable>;
export const DashboardIssue = z.object({ widgetId: localId, column: z.number().int().nonnegative().optional(), message: z.string() });
export type DashboardIssue = z.infer<typeof DashboardIssue>;
export const DashboardLayout = z.object({
  revision: z.number().int().nonnegative(),
  definition: DashboardDefinition,
  available: DashboardAvailable,
  issues: z.array(DashboardIssue),
});
export type DashboardLayout = z.infer<typeof DashboardLayout>;
export const ReplaceDashboardLayout = z.strictObject({
  expectedRevision: z.number().int().nonnegative(),
  definition: DashboardDefinition,
  reason: z.string().trim().min(1).max(600),
});

/** A catalog entry names installed declarations by key. Repeatable slots expand against the function's own inventory. */
export const DashboardPreset = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("common"), order: z.enum(["analytics-first", "work-first"]) }),
  z.strictObject({
    kind: z.literal("sections"),
    width: z.enum(["wide", "reading"]),
    showStrategy: z.boolean().optional(),
    sections: z.array(DashboardSection),
    widgets: z.array(
      z.discriminatedUnion("kind", [
        z.strictObject({
          kind: z.literal("trend"),
          ...widgetBase,
          metricKey: title,
          chart: z.enum(["bar", "line"]),
          periodDays: days,
          periodOptions: z.array(days),
        }),
        z.strictObject({ kind: z.literal("latest"), id: localId, metricKeys: z.union([z.array(title), z.literal("supporting")]) }),
        z.strictObject({
          kind: z.literal("inventory"),
          ...widgetBase,
          typeKey: title,
          view: z.enum(["cards", "table"]),
          filter: z.enum(["open", "published", "all"]),
          pageSize: z.number().int().min(1).max(100),
          showPreview: z.boolean().optional(),
          previewOnly: z.boolean().optional(),
          cardLink: z.enum(["work_details", "published_work"]).optional(),
          fields: z.array(title).optional(),
          metrics: z.union([z.array(title), z.literal("latest-per-item")]).optional(),
          description: title.optional(),
          itemLabel: title.optional(),
          emptyText: title.optional(),
        }),
      ]),
    ),
  }),
]);
export type DashboardPreset = z.infer<typeof DashboardPreset>;

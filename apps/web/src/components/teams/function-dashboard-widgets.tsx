"use client";

import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { BusinessFunction, DashboardLayout, DashboardWidget, FunctionProgress } from "@hindsight-os/shared";
import { Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@hindsight-os/ui";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { progressQuery } from "@/lib/api/business-functions";
import { matchesSeries } from "@/lib/dashboard-series";
import { formatCalendarMonthDay as day, formatMeasureValue } from "@/lib/format";
import { measureItems, type MeasureItem } from "./team-progress";
import { DashboardInventory } from "./dashboard-inventory";
import { SeriesPlot, TrendChart, seriesColors } from "./dashboard-trend";

type Props = { fn: BusinessFunction; layout: DashboardLayout; teamSlug: string };
type MetricWidget = Exclude<DashboardWidget, { kind: "inventory" }>;
type Trend = Extract<MetricWidget, { kind: "trend" }>;

function fromDay(to: string, days: number) {
  return new Date(Date.parse(to + "T00:00:00Z") - (days - 1) * 86400000).toISOString().slice(0, 10);
}

function multipleReadings(items: MeasureItem[], days: number) {
  const series = items.map((item) => new Map(item.measure.points.slice(-days).map((point) => [point.day, point.value])));
  const dates = [...new Set(series.flatMap((values) => [...values.keys()]))].sort().reverse();
  return dates.map((date) => ({ date, values: series.map((s) => s.get(date)) }));
}

function MultiTrend({
  widget,
  items,
  days,
  onDays,
}: {
  widget: Trend;
  items: MeasureItem[];
  days: number;
  onDays: (days: number) => void;
}) {
  const t = useTranslations("progress");
  return (
    <article className="min-w-0 p-5 sm:p-7">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">{widget.title}</h3>
        <select
          aria-label={t("chartPeriod")}
          value={days}
          onChange={(e) => onDays(Number(e.target.value))}
          className="rounded-md border border-border bg-card px-2 py-1.5 text-xs"
        >
          {widget.periodOptions.map((n) => (
            <option key={n} value={n}>
              {t("lastDays", { days: n })}
            </option>
          ))}
        </select>
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 text-sm">
        {items.map((item, index) => (
          <li key={item.measure.key}>
            <span aria-hidden className="mr-1 inline-block size-2 rounded-full" style={{ backgroundColor: seriesColors[index] }} />
            {item.measure.name} ·{" "}
            {item.latest ? formatMeasureValue(item.latest.value, item.measure.unit, item.measure.metric?.currency) : t("noReading")}
          </li>
        ))}
      </ul>
      <SeriesPlot items={items} days={days} chart={widget.chart} />
      <details className="text-xs">
        <summary className="cursor-pointer text-primary">{t("dailyReadings")}</summary>
        <table className="mt-2">
          <thead>
            <tr>
              <th>{t("day")}</th>
              {items.map((item) => (
                <th key={item.measure.key}>{item.measure.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {multipleReadings(items, days).map((row) => (
              <tr key={row.date}>
                <th>{day(row.date)}</th>
                {row.values.map((v, i) => (
                  <td key={i} className="px-2 text-right tabular-nums">
                    {v == null ? t("noReading") : formatMeasureValue(v, items[i]!.measure.unit, items[i]!.measure.metric?.currency)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </article>
  );
}

function Reading({ item, title }: { item: MeasureItem; title: string }) {
  const t = useTranslations("progress");
  return (
    <div className="py-3">
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-sm">{title}</dt>
        <dd className="text-lg font-semibold tabular-nums">
          {item.latest ? formatMeasureValue(item.latest.value, item.measure.unit, item.measure.metric?.currency) : "—"}
        </dd>
      </div>
      <dd className="text-xs text-muted-foreground">
        {item.latest && day(item.latest.day)} {item.measure.metric?.reason ?? (!item.latest ? t("noReading") : "")}
      </dd>
    </div>
  );
}

function resolvedItems(fn: BusinessFunction, report: FunctionProgress, widget: MetricWidget) {
  const refs = widget.kind === "trend" ? widget.series : [widget.series];
  return refs.flatMap((ref) => {
    const measure = report.measures.find((measure) => matchesSeries(measure, ref));
    if (!measure) return [];
    const [item] = measureItems([fn], [{ measures: [measure] }], null, () => "higher");
    if (!item) return [];
    const goal = report.goals.find(
      (goal) => goal.status === "active" && (measure.metric ? goal.metricKpiId === measure.metric.kpiId : goal.measureKey === measure.key),
    );
    item.goal = goal ? { target: goal.target, endOn: goal.endOn } : null;
    return [item];
  });
}

function Metric({ fn, widget, aside }: { fn: BusinessFunction; widget: MetricWidget; aside: boolean }) {
  const company = useCompany();
  const t = useTranslations("progress");
  const [days, setDays] = useState(widget.kind === "trend" ? widget.periodDays : 30);
  const subject = widget.kind === "latest" && widget.workProductId ? { workProductId: widget.workProductId } : undefined;
  const base = useQuery(progressQuery(company.id, fn.id, subject));
  const measures =
    widget.kind === "trend" ? widget.series.flatMap((ref) => base.data?.measures.filter((m) => matchesSeries(m, ref)) ?? []) : [];
  const to = measures.find((m) => m.metric)?.metric?.period.to ?? base.data?.to;
  const from = to ? fromDay(to, days) : undefined;
  const extended = Boolean(
    widget.kind === "trend" &&
      from &&
      to &&
      base.data &&
      ((days > 30 && from < base.data.from) ||
        measures.some((measure) => measure.metric && (from < measure.metric.period.from || to > measure.metric.period.to))),
  );
  const query = progressQuery(company.id, fn.id, from && to ? { from, to } : undefined);
  const range = useQuery({ ...query, enabled: extended });
  const result = extended ? range : base;
  if (result.isError) return <ErrorState error={result.error} onRetry={result.refetch} />;
  if (!result.data) return <Skeleton aria-busy="true" className="h-24" />;
  const items = resolvedItems(fn, result.data, widget);
  if (!items[0])
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {widget.title} · {t("unavailable")}
      </p>
    );
  if (widget.kind === "latest") {
    if (widget.omitUnreadPublishedCount && items[0].measure.countsAllPublished && !items[0].measure.metric && !items[0].latest) {
      const shown = measureItems([fn], [result.data], null, () => "higher");
      if (!shown.some((item) => matchesSeries(item.measure, widget.series))) return null;
    }
    const reading = <Reading item={items[0]} title={widget.title} />;
    return aside ? reading : <dl className="px-5 sm:px-7">{reading}</dl>;
  }
  return widget.series.length > 1 ? (
    <MultiTrend widget={widget} items={items} days={days} onDays={setDays} />
  ) : (
    <TrendChart item={items[0]} widget={widget} days={days} onDays={setDays} />
  );
}

const tabStyle =
  "rounded-none border-b-2 border-transparent px-1 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none";
const panelStyle = "mt-4 overflow-hidden rounded-xl border border-border bg-card";

export function FunctionDashboardWidgets(props: Props) {
  const { definition, issues } = props.layout;
  const t = useTranslations("progress");
  const widgetById = new Map(definition.widgets.map((widget) => [widget.id, widget]));
  function renderWidget(id: string, aside = false) {
    const widget = widgetById.get(id);
    if (!widget) return null;
    const errors = issues.filter((issue) => issue.widgetId === id);
    const element =
      widget.kind === "inventory" ? (
        <DashboardInventory {...props} widget={widget} />
      ) : (
        <Metric fn={props.fn} widget={widget} aside={aside} />
      );
    return (
      <Fragment key={id}>
        {element}
        {errors.map((issue, index) => (
          <p key={index} className="p-2 text-xs text-warning-text">
            {issue.message}
          </p>
        ))}
      </Fragment>
    );
  }
  return (
    <>
      {definition.sections.map((section, index) => {
        if (section.kind === "widgets") {
          const widgets = section.widgetIds.map((id) => {
            const widget = widgetById.get(id);
            if (widget?.kind === "inventory" && widget.view === "cards") return renderWidget(id);
            return (
              <div key={id} className="overflow-hidden rounded-xl border border-border bg-card">
                {renderWidget(id)}
              </div>
            );
          });
          if (!section.title && index > 0) return <Fragment key={section.id}>{widgets}</Fragment>;
          return (
            <section
              id={index === 0 ? "progress" : undefined}
              data-testid={index === 0 ? "team-progress" : undefined}
              key={section.id}
              className="flex min-w-0 flex-col gap-3"
            >
              {section.title && <h2 className="text-2xl font-semibold tracking-tight">{section.title}</h2>}
              {widgets}
            </section>
          );
        }
        return (
          <section
            id={index === 0 ? "progress" : undefined}
            aria-labelledby={section.id + "-title"}
            className="flex scroll-mt-4 flex-col gap-3"
            data-testid="team-progress"
            key={section.id}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id={section.id + "-title"} className="text-2xl font-semibold tracking-tight">
                {section.title}
              </h2>
            </div>
            <Tabs key={section.defaultTab} defaultValue={section.defaultTab} className="min-w-0">
              <TabsList
                aria-label={section.title}
                className="h-auto w-full justify-start gap-6 rounded-none border-b border-border bg-transparent p-0"
              >
                {section.tabs.map((tab) => (
                  <TabsTrigger key={tab.id} value={tab.id} className={tabStyle}>
                    {tab.label}
                  </TabsTrigger>
                ))}
              </TabsList>
              {section.tabs.map((tab) => (
                <TabsContent key={tab.id} value={tab.id} className={panelStyle}>
                  {tab.layout === "primary-aside" && tab.widgetIds[0] ? (
                    <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(13rem,1fr)]">
                      {renderWidget(tab.widgetIds[0])}
                      <aside className="border-t border-border bg-muted/25 p-5 sm:p-7 md:border-l md:border-t-0">
                        <h3 className="mb-2 text-lg font-semibold">{tab.asideTitle ?? t("latestReadings")}</h3>
                        <dl className="divide-y divide-border">{tab.widgetIds.slice(1).map((id) => renderWidget(id, true))}</dl>
                      </aside>
                    </div>
                  ) : (
                    tab.widgetIds.map((id) => renderWidget(id))
                  )}
                </TabsContent>
              ))}
            </Tabs>
          </section>
        );
      })}
    </>
  );
}

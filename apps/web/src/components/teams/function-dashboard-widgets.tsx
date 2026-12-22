"use client";

import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { BusinessFunction, DashboardLayout, DashboardWidget, FunctionProgress } from "@hindsightai/shared";
import { Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@hindsightai/ui";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { progressQuery } from "@/lib/api/business-functions";
import { matchesSeries } from "@/lib/dashboard-series";
import { formatCalendarMonthDay as day, formatMeasureValue } from "@/lib/format";
import { measureItems, type MeasureItem } from "./team-progress";
import { DashboardInventory } from "./dashboard-inventory";
import { SeriesPlot, TrendChart, seriesColors } from "./dashboard-trend";

type Props = { fn: BusinessFunction; layout: DashboardLayout; teamSlug: string; teamWorking?: boolean; hasActiveWork?: boolean };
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

function Period({widget, days, onDays}: {widget: Trend; days: number; onDays: (days: number) => void}) {
  const t = useTranslations("progress");
  return (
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
  );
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
        <Period widget={widget} days={days} onDays={onDays} />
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

function ReadingDate({ item }: { item: MeasureItem }) {
  if (!item.latest) return null;
  const zone = item.measure.metric?.timezone;
  return <time dateTime={item.latest.day}>{day(item.latest.day)}{zone && ` · ${zone.replaceAll("_", " ")}`}</time>;
}

function Reading({ item, title, sharedDate }: { item: MeasureItem; title: string; sharedDate?: boolean }) {
  const t = useTranslations("progress");
  const note = item.measure.metric?.reason ?? (!item.latest ? t("noReading") : "");
  return (
    <div className="py-3">
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-sm">{title}</dt>
        <dd className="text-lg font-semibold tabular-nums">
          {item.latest ? formatMeasureValue(item.latest.value, item.measure.unit, item.measure.metric?.currency) : "—"}
        </dd>
      </div>
      {(!sharedDate || note) && <dd className="text-xs text-muted-foreground">
        {!sharedDate && <ReadingDate item={item} />} {note}
      </dd>}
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

function Metric({ fn, widget, aside, defaultLayout, teamWorking }: { teamWorking: boolean; defaultLayout: boolean; fn: BusinessFunction; widget: MetricWidget; aside: boolean }) {
  const company = useCompany();
  const t = useTranslations("progress");
  const [selectedDays, setDays] = useState<number>();
  const days = selectedDays ?? (widget.kind === "trend" ? widget.periodDays : 30);
  const subject = widget.kind === "latest" && widget.workProductId ? { workProductId: widget.workProductId } : undefined;
  // A run may record several readings before its completion event invalidates progress.
  // Only the default trend refreshes the shared report, and only during active work.
  const base = useQuery({
    ...progressQuery(company.id, fn.id, subject),
    refetchInterval: teamWorking && defaultLayout && widget.kind === "trend" ? 10_000 : false,
  });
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
  // A zero is an observation. Synthetic days before the first publication are not.
  const { measure, goal } = items[0];
  const observed = measure.points.filter(point => point.value !== null && point.readings > 0);
  const simple = defaultLayout && widget.series.length === 1 && !goal && measure.target == null;
  const olderHistory = measure.countsAllPublished && measure.lastReadAt && !observed.length;
  if (simple && !olderHistory && observed.length < 2 && days === widget.periodDays) {
    const reading = items[0];
    // Keep other observations visible when the first primary reading arrives.
    const recent = measureItems([fn], [result.data], null, () => "higher")
      .filter(item => item.measure.key !== measure.key && item.latest &&
        item.measure.points.some(point => point.readings > 0 && point.value !== null))
      .sort((a, b) => b.latest!.day.localeCompare(a.latest!.day))
      .slice(0, 3);
    const waiting = teamWorking && !measure.lastReadAt && !measure.metric?.reason;
    const sharedDate = !!reading.latest && recent.every(item =>
      item.latest?.day === reading.latest?.day && item.measure.metric?.timezone === measure.metric?.timezone);
    return (
      <div className="px-5 sm:px-7">
        <div className="flex flex-wrap items-baseline justify-between gap-2 py-4">
          <h3 className="text-balance break-words text-lg font-semibold">{widget.title}</h3>
          {reading.latest ? (
            <span className="text-3xl font-semibold tracking-tight tabular-nums">
              {formatMeasureValue(reading.latest.value, measure.unit, measure.metric?.currency)}
            </span>
          ) : <span className="text-sm text-muted-foreground">{waiting ? t("awaitingReading") : measure.metric?.reason || t("noReading")}</span>}
        </div>
        {reading.latest && <p className="-mt-2 pb-4 text-xs text-muted-foreground">
          <ReadingDate item={reading} /> {measure.metric?.reason}
        </p>}
        {recent.length > 0 && (
          <dl className="divide-y divide-border border-t border-border">
            {recent.map(item => <Reading key={item.measure.key} item={item} title={item.measure.name} sharedDate={sharedDate} />)}
          </dl>
        )}
      </div>
    );
  }
  // Isolated observations have no line segments. Show the actual values side by side.
  const visible = observed.filter(point => !from || point.day >= from);
  if (simple && widget.chart === "line" && visible.length >= 2 && visible.length <= 4 &&
      !measure.metric?.reason && visible.every((point, i) => !i || visible[i - 1]!.day < fromDay(point.day, 2))) {
    const dates = visible.map(point => point.day);
    const aligned = [measure, ...result.data.measures.filter(other =>
      other.key !== measure.key && !other.metric?.reason && other.metric?.timezone === measure.metric?.timezone &&
      dates.every(date => other.points.some(p => p.day === date && p.value !== null && p.readings > 0))
    ).slice(0, 3)];
    return (
      <section className="p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-semibold">{t("recordedResults")}</h3>
          <Period widget={widget} days={days} onDays={setDays} />
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm tabular-nums" aria-label={t("recordedResults")}>
            <thead className="text-xs text-muted-foreground"><tr>
              <th scope="col" className="pb-2 text-left font-normal">{measure.metric?.timezone?.replaceAll("_", " ")}</th>
              {dates.map(date => <th key={date} scope="col" className="whitespace-nowrap pb-2 pl-4 text-right font-normal"><time dateTime={date}>{day(date)}</time></th>)}
            </tr></thead>
            <tbody>{aligned.map((row, i) => (
              <tr key={row.measureId} className="border-t border-border">
                <th scope="row" className="py-3 text-left font-medium">{i ? row.name : widget.title}</th>
                {dates.map(date => <td key={date} className="py-3 pl-4 text-right text-muted-foreground last:font-semibold last:text-foreground">
                  {formatMeasureValue(row.points.find(p => p.day === date)!.value!, row.unit, row.metric?.currency)}
                </td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>
    );
  }
  // Never zoom a period chosen by the owner. Keep unobserved days inside the window.
  const first = observed[0];
  const fitted = simple && selectedDays === undefined && first && observed.length > 1 && to
    ? Math.min(days, ...widget.periodOptions.filter(period => fromDay(to, period) <= first.day))
    : days;
  return widget.series.length > 1 ? (
    <MultiTrend widget={widget} items={items} days={days} onDays={setDays} />
  ) : (
    <TrendChart item={items[0]} widget={widget} days={fitted} onDays={setDays} />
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
        <Metric teamWorking={!!props.teamWorking} fn={props.fn} widget={widget} aside={aside} defaultLayout={props.layout.revision === 0 && definition.width === "reading" && !aside} />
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
          const activeFirst = props.hasActiveWork && props.layout.revision === 0 && definition.width === "reading" &&
            definition.sections.length === 1 && section.widgetIds.every(id => {
              const widget = widgetById.get(id);
              return widget?.kind === "trend" || (widget?.kind === "inventory" && widget.view === "table");
            });
          const ids = activeFirst ? [...section.widgetIds].sort((a, b) =>
            Number(widgetById.get(b)?.kind === "inventory") - Number(widgetById.get(a)?.kind === "inventory")) : section.widgetIds;
          const widgets = ids.map((id) => {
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
              {section.title ? <h2 className="text-2xl font-semibold tracking-tight">{section.title}</h2> : <h2 className="sr-only">{props.fn.name}</h2>}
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

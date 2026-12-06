"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { WorkProductListItem } from "@hindsight-os/shared";
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "@hindsight-os/ui";
import { useCompany } from "@/components/company-context";
import { progressQuery } from "@/lib/api/business-functions";
import { formatCalendarMonthDay as day, formatMeasureValue } from "@/lib/format";
import { isPublishedWork } from "@/lib/team-work";
import type { MeasureItem } from "./team-progress";

const tabStyle = "rounded-none border-b-2 border-transparent px-1 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none";
const panelStyle = "mt-4 overflow-hidden rounded-xl border border-border bg-card";
const pageSize = 10;

function DailyViews({ item }: { item: MeasureItem }) {
  const t = useTranslations("progress");
  const [windowDays, setWindowDays] = useState(30);
  const points = item.measure.points.slice(-windowDays);
  const observations = points.filter(p => p.value !== null);
  const latest = observations.at(-1);
  const previous = observations.at(-2);
  const delta = latest?.value != null && previous?.value != null ? latest.value - previous.value : null;
  const target = item.goal?.target ?? item.measure.target;
  const peak = Math.max(1, target ?? 0, ...observations.map(p => p.value!));
  const magnitude = 10 ** Math.floor(Math.log10(peak));
  const max = Math.max(2, Math.ceil(peak / magnitude) * magnitude);
  return <article className="min-w-0 p-5 sm:p-7">
    <div className="flex items-start justify-between gap-3">
      <h3 className="text-lg font-semibold">{t("dailyViews")}</h3>
      <select aria-label={t("chartPeriod")} value={windowDays} onChange={e => setWindowDays(Number(e.target.value))}
        className="rounded-md border border-border bg-card px-2 py-1.5 text-xs">
        {[7, 30].map(n => <option key={n} value={n}>{t("lastDays", { days: n })}</option>)}
      </select>
    </div>
    <p className="mt-4 text-4xl font-semibold tracking-tight tabular-nums">{latest ? formatMeasureValue(latest.value!, "count") : "—"}</p>
    <p className="mt-1 text-xs text-muted-foreground">{latest ? day(latest.day) : t("noReading")}
      {previous && delta !== null && <> · {t(delta < 0 ? "downSince" : delta > 0 ? "upSince" : "sameSince", { change: formatMeasureValue(Math.abs(delta), "count"), date: day(previous.day) })}</>}
    </p>
    {observations.length > 0 && <figure aria-label={t("dailyViews")} className="my-5">
      <div className="relative ml-12 h-40 border-b border-border">
        {[0, max / 2, max].map(v => <div key={v} style={{ bottom: `${100*v/max}%` }} className="absolute inset-x-0 border-t border-border">
          <span className="absolute right-full mr-2 -translate-y-1/2 text-[11px] text-muted-foreground">{v.toLocaleString()}</span>
        </div>)}
        <div className="absolute inset-0 flex items-end">
          {points.map(p => <div key={p.day} className="flex h-full flex-1 items-end justify-center" title={`${day(p.day)} · ${p.value ?? t("noReading")}`}>
            {p.value !== null && <div className={p.day === latest?.day ? "w-2/3 rounded-t-sm bg-primary" : "w-2/3 rounded-t-sm bg-primary/60"}
              style={{ height: `${100*p.value/max}%`, minHeight: p.value > 0 ? 1 : 0 }} />}
          </div>)}
        </div>
        {target !== null && <div className="absolute inset-x-0 border-t border-dashed border-foreground/60" style={{ bottom: `${100*target/max}%` }} />}
      </div>
      <figcaption className="ml-12 mt-1 flex justify-between text-[11px] text-muted-foreground">{[points[0], points[Math.floor(points.length/2)], points.at(-1)].map((p,i) => <span key={i}>{p && day(p.day)}</span>)}</figcaption>
    </figure>}
    {target !== null && <p className="text-xs">{t("channelTarget", { value: formatMeasureValue(target,"count") })}</p>}
    {latest && latest.day !== points.at(-1)?.day && <p className="text-xs text-muted-foreground">{t("noReadingSince", { date: day(latest.day) })}</p>}
    {item.measure.metric?.reason && <p className="text-xs text-muted-foreground">{item.measure.metric.reason}</p>}
    <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
      <details><summary className="cursor-pointer text-primary">{t("dailyReadings")}</summary>
        <table className="mt-2 tabular-nums"><tbody>{[...points].reverse().map(p => <tr key={p.day}><th className="pr-6 text-left font-normal">{day(p.day)}</th><td className="text-right">{p.value == null ? t("noReading") : formatMeasureValue(p.value,"count")}</td></tr>)}</tbody></table>
      </details>{item.measure.metric?.timezone && <span>{item.measure.metric.timezone.replaceAll("_"," ")}</span>}
    </div>
  </article>;
}

function VideoRow({ work, columns }: { work: WorkProductListItem; columns: MeasureItem[] }) {
  const t = useTranslations("progress");
  const company = useCompany();
  const result = useQuery(progressQuery(company.id, work.function.id, { workProductId: work.id }));
  return <tr className="border-t border-border"><th scope="row" className="py-3 pr-4 text-left font-medium">{work.title}</th>
    {result.isError ? <td colSpan={Math.max(1,columns.length)} className="text-right"><button className="text-primary underline" onClick={() => void result.refetch()}>{t("retryReadings")}</button></td>
      : columns.map(col => {
        const m = result.data?.measures.find(m => m.key === col.measure.key);
        const h = m?.metric?.headline;
        return <td key={col.measure.key} className="px-2 text-right tabular-nums" title={m?.metric?.reason ?? (h ? day(h.day) : undefined)}>
          {result.isPending ? "…" : m && h ? formatMeasureValue(h.value,m.unit,m.metric?.currency) : "—"}
        </td>;
      })}</tr>;
}

export function ChannelPerformance({ daily, items, workProducts }: {daily: MeasureItem; items: MeasureItem[]; workProducts: readonly WorkProductListItem[]}) {
  const t = useTranslations("progress");
  const [page,setPage] = useState(0);
  const columns = items.filter(i => i.measure.metric?.subject === "work_product" && i.measure.metric.calculation === "latest");
  const supporting = items.filter(i => i !== daily && !columns.includes(i));
  const videos = workProducts.filter(w => w.function.id === daily.fn.id && isPublishedWork(w)).sort((a,b) => b.sentOutAt!.localeCompare(a.sentOutAt!));
  const current = Math.min(page, Math.max(0, Math.ceil(videos.length/pageSize)-1));
  return <Tabs defaultValue="overview" className="min-w-0">
    <TabsList aria-label={t("channelTitle")} className="h-auto w-full justify-start gap-6 rounded-none border-b border-border bg-transparent p-0">
      <TabsTrigger value="overview" className={tabStyle}>{t("channelOverview")}</TabsTrigger>
      <TabsTrigger value="videos" className={tabStyle}>{t("publishedVideos")}</TabsTrigger>
    </TabsList>
    <TabsContent value="overview" className={panelStyle}>
      <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(13rem,1fr)]">
        <DailyViews item={daily} />
        <aside className="border-t border-border bg-muted/25 p-5 sm:p-7 md:border-l md:border-t-0"><h3 className="mb-2 text-lg font-semibold">{t("latestReadings")}</h3>
          <dl className="divide-y divide-border">{supporting.map(i => <div key={i.measure.key} className="py-3">
            <div className="flex items-baseline justify-between gap-3"><dt className="text-sm">{i.measure.name}</dt><dd className="text-lg font-semibold tabular-nums">{i.latest ? formatMeasureValue(i.latest.value,i.measure.unit,i.measure.metric?.currency) : "—"}</dd></div>
            <dd className="text-xs text-muted-foreground">{i.latest && day(i.latest.day)} {i.measure.metric?.reason ?? (!i.latest ? t("noReading") : "")}</dd>
          </div>)}</dl>
        </aside>
      </div>
    </TabsContent>
    <TabsContent value="videos" className={panelStyle}><div className="p-5 sm:p-7"><h3 className="text-lg font-semibold">{t("publishedVideos")}</h3>
      {videos.length ? <><p className="mt-1 text-xs text-muted-foreground">{t("latestPerVideo")}</p>
        <div className="mt-4 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-xs text-muted-foreground"><th className="min-w-48 pb-2 text-left">{t("video")}</th>{columns.map(i => <th key={i.measure.key} className="px-2 pb-2 text-right">{i.measure.name}</th>)}</tr></thead>
        <tbody>{videos.slice(current*pageSize,(current+1)*pageSize).map(w => <VideoRow key={w.id} work={w} columns={columns} />)}</tbody></table></div>
        {videos.length > pageSize && <div className="mt-4 flex justify-end gap-2"><Button size="sm" variant="outline" disabled={current===0} onClick={()=>setPage(current-1)}>{t("previousVideos")}</Button><Button size="sm" variant="outline" disabled={(current+1)*pageSize>=videos.length} onClick={()=>setPage(current+1)}>{t("nextVideos")}</Button></div>}
      </> : <p className="mt-3 text-sm text-muted-foreground">{t("noPublishedVideos")}</p>}
    </div></TabsContent>
  </Tabs>;
}

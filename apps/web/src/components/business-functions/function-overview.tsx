"use client";

import { useTranslations } from "next-intl";
import { betterOf, type BusinessFunction, type FunctionProgress } from "@hindsight-os/shared";
import { Skeleton } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";
import { measureItems, MeasureView } from "@/components/teams/team-progress";
import { DecisionsFromResults } from "@/components/teams/decisions-from-results";
import { HypothesesList, isTesting } from "@/components/teams/hypotheses-list";
import { matchesSeries, primarySeries } from "@/lib/dashboard-series";
import { useDashboardLayout, useProgress } from "@/lib/api/business-functions";
import { useExperiments } from "@/lib/api/experiments";
import { useSolution } from "@/lib/api/solutions";
import { formatCalendarDay, formatDateTime, formatMeasureValue } from "@/lib/format";
import { ExperimentsList } from "./experiments-list";
import { PlanBlock } from "./plan";

function FunctionAnalytics({ fn, progress, teamPath }: { fn: BusinessFunction; progress: FunctionProgress; teamPath: string | null }) {
  const t = useTranslations("functionOverview");
  const solution = useSolution(fn.solutionKey || null);
  const items = measureItems([fn], [progress], null, (_, key) => betterOf(solution.data, key));
  const layout = useDashboardLayout(useCompany().id, fn.id);
  const primary = primarySeries(layout.data?.definition);
  const primaryKey = progress.northStar?.measureKeys[0];
  const item = (primary && items.find(i => matchesSeries(i.measure, primary)))
    || items.find(i => i.measure.key === primaryKey) || items.find(i => i.latest) || items[0];
  const chart = useTranslations("progress");
  const measure = item?.measure;
  const latest = item?.latest;
  const previous = latest && measure?.points.findLast(point => point.value !== null && point.day < latest.day);
  const delta = latest && previous?.value != null ? latest.value - previous.value : null;
  return (
    <section id="function-analytics" data-testid="function-analytics" className="grid items-center gap-4 rounded-xl border border-border bg-card p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)]">
      <div className="min-w-0">
        <h3 className="font-semibold">{measure?.name ?? t("analytics")}</h3>
        {latest && measure ? <>
          <p className="text-4xl font-semibold tracking-tight tabular-nums">{formatMeasureValue(latest.value, measure.unit, measure.metric?.currency)}</p>
          <p className="text-xs text-muted-foreground">{formatCalendarDay(latest.day)}{delta !== null && previous && <> · {chart(delta < 0 ? "downSince" : delta > 0 ? "upSince" : "sameSince", { change: formatMeasureValue(Math.abs(delta), measure.unit, measure.metric?.currency), date: formatCalendarDay(previous.day) })}</>}{measure.from && ` · ${measure.from}`}</p>
        </> : <p className="mt-2 text-sm text-muted-foreground">{measure?.metric?.reason ?? t("noReadings")}</p>}
        {latest && measure?.metric?.reason && <p className="mt-2 text-xs text-muted-foreground">{measure.metric.reason}</p>}
        {teamPath && <Link href={`${teamPath}?function=${fn.id}#progress`} className="mt-3 inline-block text-sm text-primary hover:underline">{t("openAnalytics")}</Link>}
      </div>
      {item && item.measure.points.filter(point => point.value !== null).length >= 2 && <div className="min-w-0"><MeasureView item={item} /></div>}
    </section>
  );
}

function LeadAssessment({ review }: { review: FunctionProgress["latestStrategyReview"] }) {
  const t = useTranslations("functionOverview");
  const company = useCompany();
  const note = review?.assessment;
  return <section data-testid="lead-assessment" className="min-w-0 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-xl font-semibold tracking-tight">{t("assessment")}</h3>
      {note && <span className="flex items-center gap-2 text-xs text-muted-foreground"><AgentAvatar id={note.author.id} name={note.author.name} size={22} />{note.author.name} · {formatDateTime(note.at)}</span>}
    </div>
    {note ? <>
      {note.excerpt && <Markdown className="max-w-prose text-sm has-[+details[open]]:hidden" slug={company.slug} topHeading={4}>{note.excerpt}</Markdown>}
      {note.body && <details>
        <summary className="w-fit cursor-pointer rounded-sm py-1 text-sm font-medium text-primary hover:underline">{t("expandReview")}</summary>
        <Markdown className="mt-2 max-w-prose text-sm" slug={company.slug} topHeading={4}>{note.body}</Markdown>
      </details>}
    </> : <p className="text-sm text-muted-foreground">{review ? t("reviewWithoutNote") : t("noReview")}</p>}
    {review && <Link className="text-sm text-primary hover:underline" href={`/c/${company.slug}/tasks/${review.identifier}`}>{t("readReview")}</Link>}
  </section>;
}

export function FunctionOverview({ fn, teamPath }: { fn: BusinessFunction; teamPath: string | null }) {
  const company = useCompany();
  const t = useTranslations("functionOverview");
  const progress = useProgress(company.id, fn.id);
  const tests = useExperiments(company.id, fn.id, fn.traits.hasArms);
  const data = progress.data;
  const changes = data?.changes.slice(-3).reverse() ?? [];
  const active = data?.hypotheses.filter(row => isTesting(row, data)) ?? [];
  const other = data?.hypotheses.filter(row => !isTesting(row, data)) ?? [];
  return <>
    {data ? <FunctionAnalytics fn={fn} progress={data} teamPath={teamPath} /> : progress.error ? <ErrorState error={progress.error} onRetry={() => void progress.refetch()} /> : <Skeleton className="h-32 rounded-xl" />}
    <PlanBlock fn={fn} />
    {data && <>
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <LeadAssessment review={data.latestStrategyReview} />
        <section className="space-y-3">
          <h3 className="text-xl font-semibold tracking-tight">{t("theories")}</h3>
          {active.length > 0 && <HypothesesList hypotheses={active} progress={data} experiments={tests.data?.items} compactIdeas />}
          {active.length === 0 && data.runningHypothesisTests && (!fn.traits.hasArms || tests.data !== undefined) && !tests.data?.items.some(item => item.status === "running") &&
            <p className="text-sm text-muted-foreground">{t("noTest")}</p>}
          <ExperimentsList fn={fn} omitLinked />
          {other.length > 0 && <HypothesesList hypotheses={other} progress={data} experiments={tests.data?.items} compactIdeas />}
        </section>
      </div>
      <section className="min-w-0 space-y-3 border-t border-border pt-4">
        <h3 className="text-xl font-semibold tracking-tight">{t("adjustments")}</h3>
        {changes.length > 0 && <ul className="divide-y divide-border border-y border-border">{changes.map((change, i) =>
          <li key={`${change.at}-${i}`} className="py-3 text-sm">
            <p className="text-xs text-muted-foreground">{formatDateTime(change.at)}</p>
            <p className="font-medium">{t(`change.${change.kind}`)}{change.title && ` · ${change.title}`}</p>
            {change.reason && <details>
              <summary className="w-fit cursor-pointer py-1 text-sm text-primary">{t("reason")}</summary>
              <Markdown className="mt-1 max-w-prose" slug={company.slug} topHeading={4}>{change.reason}</Markdown>
            </details>}
          </li>)}</ul>}
        <DecisionsFromResults functions={[fn]} />
      </section>
    </>}
  </>;
}

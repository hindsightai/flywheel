"use client";

import { useTranslations } from "next-intl";
import type { OverviewSeries } from "@hindsight-os/shared";
import { Sparkbar } from "@hindsight-os/ui";
import { useOverviewSeries } from "@/lib/api/overview";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";

const axis = (date: string) => {
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)}`;
};

/** At most a fortnight, and never more days than the company has been alive. One day minimum: a chart needs a bar. */
export function windowDays(createdAt: string, now: Date = new Date()): number {
  const days = Math.ceil((now.getTime() - new Date(createdAt).getTime()) / 86_400_000);
  return Math.max(1, Math.min(14, Number.isFinite(days) ? days : 14));
}

/**
 * Three charts of what the company has been doing, over as much of its life as there is.
 *
 * They were fixed at fourteen days. A company here is often two hours old, so all three drew one bar hard
 * against the right edge and thirteen days of white space, under a line that said "Last 14 days". The window is
 * now the company's own age, and the line says so when that is all of it. With fewer than three days, one line
 * of totals takes the place of the charts.
 */
export function OverviewCharts({ companyId, createdAt }: { companyId: string; createdAt: string }) {
  const t = useTranslations("overview.charts");
  const tr = useTranslations("runs.status");
  const ts = useTranslations("tasks.status");
  const asked = windowDays(createdAt);
  const series = useOverviewSeries(companyId, asked);
  if (series.isPending) {
    return (
      <div className="grid gap-4 md:grid-cols-3">
        <CardSkeleton className="h-[200px]" />
        <CardSkeleton className="h-[200px]" />
        <CardSkeleton className="h-[200px]" />
      </div>
    );
  }
  if (series.error) return <ErrorState error={series.error} onRetry={() => void series.refetch()} />;
  const days: OverviewSeries["days"] = series.data.days;
  // P25: two days make two bars, and a bar chart of two bars says nothing a sentence does not.
  if (days.length < 3) return <OverviewTotals days={days} />;
  // "Last 14 days" is a lie on a company that has not lived one; say what the window really is.
  const young = asked < 14;
  const subtitle = young ? t("sinceStart") : t("lastDays", { count: days.length });
  // The middle chart counts what was created, so it says so in its own words.
  const tasksSubtitle = young ? t("tasksSinceStart") : t("tasksHint", { count: days.length });
  return (
    <div className="grid gap-4 md:grid-cols-3" data-testid="overview-charts">
      <Sparkbar
        title={t("runs")}
        subtitle={subtitle}
        empty={t("noRuns")}
        series={[
          { key: "completed", label: tr("completed"), className: "text-status-run-completed", color: "var(--status-run-completed)" },
          { key: "failed", label: tr("failed"), className: "text-status-run-failed", color: "var(--status-run-failed)" },
          { key: "cancelled", label: tr("cancelled"), className: "text-status-run-cancelled", color: "var(--status-run-cancelled)" },
        ]}
        buckets={days.map((day) => ({ label: axis(day.date), values: day.runs }))}
      />
      <Sparkbar
        title={t("tasks")}
        subtitle={tasksSubtitle}
        empty={t("noTasks")}
        series={[
          { key: "done", label: ts("done"), className: "text-status-done", color: "var(--status-done)" },
          { key: "in_review", label: ts("in_review"), className: "text-status-in-review", color: "var(--status-in-review)" },
          { key: "in_progress", label: ts("in_progress"), className: "text-status-in-progress", color: "var(--status-in-progress)" },
          { key: "blocked", label: ts("blocked"), className: "text-status-blocked", color: "var(--status-blocked)" },
          { key: "todo", label: ts("todo"), className: "text-status-todo", color: "var(--status-todo)" },
          { key: "backlog", label: ts("backlog"), className: "text-status-backlog", color: "var(--status-backlog)" },
        ]}
        buckets={days.map((day) => ({ label: axis(day.date), values: { ...day.tasks, backlog: day.tasks.backlog + day.tasks.triage + day.tasks.cancelled } }))}
      />
      <Sparkbar
        title={t("successRate")}
        subtitle={subtitle}
        empty={t("noRuns")}
        max={1}
        gap={t("noFinishedRuns")}
        series={[{ key: "rate", label: t("successRate"), className: "text-status-done", color: "var(--status-done)" }]}
        buckets={days.map((day) => ({ label: axis(day.date), values: { rate: day.successRate } }))}
      />
    </div>
  );
}

/** The totals of a young organization's days, in one line. The success rate counts finished runs, as the chart does. */
function OverviewTotals({ days }: { days: OverviewSeries["days"] }) {
  const t = useTranslations("overview.charts");
  const sum = (pick: (day: OverviewSeries["days"][number]) => number) => days.reduce((total, day) => total + pick(day), 0);
  const runs = sum((day) => day.runs.completed + day.runs.failed + day.runs.cancelled);
  const tasks = sum((day) => Object.values(day.tasks).reduce((total, n) => total + n, 0));
  const completed = sum((day) => day.runs.completed);
  const finished = completed + sum((day) => day.runs.failed);
  return (
    <p data-testid="overview-totals" className="rounded-lg border border-border bg-card px-4 py-3 text-[13px] text-foreground">
      {t("totals", { runs, tasks })}
      {finished > 0 ? ` ${t("totalsRate", { rate: `${Math.round((completed / finished) * 100)}%` })}` : null}
    </p>
  );
}

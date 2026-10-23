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

/** P9 W3: three fourteen-day charts — runs by outcome, tasks created by where they are now, the success rate. */
export function OverviewCharts({ companyId }: { companyId: string }) {
  const t = useTranslations("overview.charts");
  const tr = useTranslations("runs.status");
  const ts = useTranslations("tasks.status");
  const series = useOverviewSeries(companyId);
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
  const subtitle = t("lastDays", { count: days.length });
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
        subtitle={t("tasksHint")}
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
        series={[{ key: "rate", label: t("successRate"), className: "text-status-done", color: "var(--status-done)" }]}
        buckets={days.map((day) => ({ label: axis(day.date), values: { rate: day.successRate ?? 0 } }))}
      />
    </div>
  );
}

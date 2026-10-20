"use client";

import { Activity, AlertTriangle, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { StatTile } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useActivity } from "@/lib/api/activity";
import { formatMoney } from "@/lib/format";
import { ActivityLine, useProjectKeys } from "@/components/activity-line";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { RunList } from "@/components/runs/run-list";

/** The company Activity hub: today's tiles, the 20 newest runs, and the activity feed. Cost breakdowns are P3. */
export function ActivityPage() {
  const company = useCompany();
  const t = useTranslations("activity");
  const hub = useActivity(company.id);
  const projectKeys = useProjectKeys(company.id);
  if (hub.isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} description={t("subtitle")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (hub.error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} description={t("subtitle")} />
        <ErrorState error={hub.error} onRetry={() => void hub.refetch()} />
      </PageContainer>
    );
  }
  const data = hub.data;
  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="grid gap-4 md:grid-cols-3">
        <StatTile label={t("runsToday")} value={data.today.runs} icon={<Play />} />
        <StatTile label={t("failedToday")} value={data.today.failed} icon={<AlertTriangle />} iconBadgeClassName="bg-danger/10 text-danger" />
        {/* The tile answers "how much"; the Costs page answers "on what", which is the next thing anyone asks. */}
        <Link href={`/c/${company.slug}/costs`} className="rounded-[16px] transition-opacity hover:opacity-90">
          <StatTile label={t("spentToday")} value={formatMoney(data.today.costCents)} icon={<Activity />} iconBadgeClassName="bg-info/10 text-info" />
        </Link>
      </div>
      <section className="flex flex-col gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("runs")}</h2>
        {data.runs.length === 0 ? <EmptyState icon={Play} title={t("noRuns")} description={t("noRunsHint")} /> : <RunList runs={data.runs} slug={company.slug} hasMore={false} loadMore={() => {}} loading={false} />}
      </section>
      <section className="flex flex-col gap-3">
        <h2 id="activity-feed" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
          {t("feed")}
        </h2>
        <ul aria-labelledby="activity-feed" className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
          {data.feed.map(({ activity, task }) => (
            <li key={activity.id} className="flex items-start gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
              <Link href={`/c/${company.slug}/tasks/${task.identifier}`} className="shrink-0 font-mono text-[12px] text-muted-foreground hover:underline">
                {task.identifier}
              </Link>
              <div className="min-w-0 flex-1">
                <ActivityLine activity={activity} companyId={company.id} projectKeys={projectKeys} />
              </div>
            </li>
          ))}
        </ul>
      </section>
    </PageContainer>
  );
}

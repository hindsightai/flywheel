"use client";

import { useState } from "react";
import { Activity, Bot, Inbox, ListChecks, Plus, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, StatTile } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { openTaskCount, useOverview } from "@/lib/api/overview";
import { useLiveRuns } from "@/lib/api/runs";
import { ActivityLine, useProjectKeys } from "@/components/activity-line";
import { HireAgentDialog } from "@/components/agents/hire-agent-dialog";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { RunCard } from "@/components/runs/run-card";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";

/** Roadmap P0 overview over GET .../overview: three live tiles, the live runs (P2), the 20 most recent activity rows, and an empty state that hires and creates in place. */
export function OverviewPage() {
  const company = useCompany();
  const t = useTranslations("overview");
  const tr = useTranslations("runs");
  const overview = useOverview(company.id);
  const live = useLiveRuns(company.id);
  const projectKeys = useProjectKeys(company.id);
  const agents = useAgents(company.id);
  const [hireOpen, setHireOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);

  if (overview.isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} description={t("subtitle")} />
        <div className="grid gap-4 md:grid-cols-3">
          <CardSkeleton className="h-[86px]" />
          <CardSkeleton className="h-[86px]" />
          <CardSkeleton className="h-[86px]" />
        </div>
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (overview.error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} description={t("subtitle")} />
        <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      </PageContainer>
    );
  }
  const data = overview.data;
  const liveItems = live.data?.items ?? [];
  const tasksHref = `/c/${company.slug}/tasks`;

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="grid gap-4 md:grid-cols-3">
        <StatTile label={t("activeAgents")} value={data.agentsByStatus.active} icon={<Bot />} />
        <StatTile label={t("openTasks")} value={openTaskCount(data.tasksByStatus)} icon={<ListChecks />} iconBadgeClassName="bg-info/10 text-info" />
        <StatTile label={t("awaitingYou")} value={data.awaitingYou} icon={<Inbox />} iconBadgeClassName="bg-warning/10 text-warning" />
      </div>
      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <h2 id="overview-live" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
            {tr("liveRuns")}
          </h2>
          <Link href={`/c/${company.slug}/activity`} className="text-[12px] text-primary hover:underline">
            {tr("viewAll")}
          </Link>
        </div>
        {live.isPending ? (
          <CardSkeleton className="h-[86px]" />
        ) : live.error ? (
          <ErrorState error={live.error} onRetry={() => void live.refetch()} />
        ) : liveItems.length === 0 ? (
          <EmptyState icon={Bot} title={tr("noLiveRuns")} description={tr("noLiveRunsHint")} />
        ) : (
          <ul aria-labelledby="overview-live" className="grid gap-2 md:grid-cols-2">
            {liveItems.slice(0, 6).map((item) => (
              <li key={item.run.id}>
                <RunCard item={item} slug={company.slug} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 id="overview-activity" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
          {t("activity")}
        </h2>
        {data.recentActivity.length === 0 ? (
          <EmptyState
            icon={Activity}
            title={t("noActivity")}
            description={t("noActivityHint")}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="gradient" onClick={() => setHireOpen(true)}>
                  <UserPlus />
                  {t("hireAgent")}
                </Button>
                <Button variant="outline" onClick={() => setTaskOpen(true)}>
                  <Plus />
                  {t("createTask")}
                </Button>
              </div>
            }
          />
        ) : (
          <ul aria-labelledby="overview-activity" className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
            {data.recentActivity.map(({ activity, task }) => (
              <li key={activity.id} className="flex items-start gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
                <Link href={`${tasksHref}/${task.identifier}`} className="shrink-0 font-mono text-[12px] text-muted-foreground hover:underline">
                  {task.identifier}
                </Link>
                <div className="min-w-0 flex-1">
                  <ActivityLine activity={activity} companyId={company.id} projectKeys={projectKeys} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <HireAgentDialog open={hireOpen} onOpenChange={setHireOpen} companyId={company.id} candidates={agents.data ?? []} />
      <NewTaskDialog open={taskOpen} onOpenChange={setTaskOpen} companyId={company.id} />
    </PageContainer>
  );
}

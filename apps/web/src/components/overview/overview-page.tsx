"use client";

import { useState } from "react";
import { Activity, Bot, Coins, Gavel, ListChecks, Plus, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Overview } from "@hindsight-os/shared";
import { Button, Identity, RelativeTime, SectionLabel, StatTile } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useOverview } from "@/lib/api/overview";
import { formatMoney } from "@/lib/format";
import { ActivityLine, useProjectKeys } from "@/components/activity-line";
import { useActorLabel } from "@/components/actor-chip";
import { HireAgentDialog } from "@/components/agents/hire-agent-dialog";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { WaysToDoBetter } from "@/components/improvements/ways-to-do-better";
import { AgentStrip } from "@/components/overview/agent-strip";
import { OverviewCharts } from "@/components/overview/overview-charts";
import { RecentTasks } from "@/components/overview/recent-tasks";
import { CardSkeleton } from "@/components/page-skeleton";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";

/**
 * P9 W3, top to bottom: the company moving (the latest runs), four tiles each with the line under it that says
 * what the number is made of, three fourteen-day charts, then the activity feed beside the tasks that moved last.
 */
export function OverviewPage() {
  const company = useCompany();
  const t = useTranslations("overview");
  const overview = useOverview(company.id);
  const projectKeys = useProjectKeys(company.id);
  const agents = useAgents(company.id);
  const actorLabel = useActorLabel(company.id);
  const [hireOpen, setHireOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);

  if (overview.isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <div className="grid gap-4 md:grid-cols-4">
          <CardSkeleton className="h-[86px]" />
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
        <PageHeader title={t("title")} />
        <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      </PageContainer>
    );
  }
  const data = overview.data;
  const tasksHref = `/c/${company.slug}/tasks`;
  const enabled = data.agentsByStatus.active + data.agentsByStatus.paused;

  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <AgentStrip runs={data.recentRuns} more={data.moreRuns} slug={company.slug} companyId={company.id} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatTile label={t("agentsEnabled")} value={enabled} sub={t("agentsSub", { running: data.running, paused: data.agentsByStatus.paused, errors: data.errored })} icon={<Bot />} />
        {/*
         * Work in hand, not work in one status.
         *
         * The tile counted `in_progress` alone and read "Tasks in progress 0" while four agent cards directly
         * above it said "Finished now" and "Finished 2m ago". Work sitting in review is work, and on a company
         * here most of it is: the board read In progress 0, In review 1 when the whole company was moving.
         */}
        <StatTile
          label={t("tasksInProgress")}
          value={data.tasksByStatus.in_progress + data.tasksByStatus.in_review + data.tasksByStatus.blocked}
          sub={t("tasksSub", { inProgress: data.tasksByStatus.in_progress, review: data.tasksByStatus.in_review, blocked: data.tasksByStatus.blocked })}
          icon={<ListChecks />}
          iconBadgeClassName="bg-info/10 text-info-text"
        />
        {/*
          A number that leaves things out says how many. "Month spend $70.16 of $2,500.00" counted 26 Claude runs
          and silently left out 153 Codex ones, so the tile read as a full account of a month it had not seen.

          A zero says why it is zero. The operator pays one subscription price, so a run on it adds nothing to the
          figure, and "$0.00" beside 565 runs reads as a broken tile. The sub-line names the plan and the count.
          The unpriced warning still comes first, because a figure that leaves runs out is the more urgent fact.
        */}
        <StatTile
          label={t("monthSpend")}
          value={formatMoney(data.spendMonthCents)}
          sub={data.unpricedRunsMonth > 0 ? t("unpricedRuns", { count: data.unpricedRunsMonth }) : data.includedRunsMonth > 0 ? t("includedRuns", { count: data.includedRunsMonth }) : data.budgetMonthCents === null ? t("unlimited") : t("ofBudget", { budget: formatMoney(data.budgetMonthCents) })}
          icon={<Coins />}
          iconBadgeClassName={data.unpricedRunsMonth > 0 ? "bg-warning/10 text-warning-text" : "bg-success/10 text-success-text"}
        />
        <StatTile label={t("pendingApprovals")} value={data.pendingApprovals} sub={t("approvalsSub")} icon={<Gavel />} iconBadgeClassName="bg-warning/10 text-warning-text" />
      </div>
      {/* Part 1: the ways to do better of every function. They never count in Waiting on you. */}
      <WaysToDoBetter />
      <OverviewCharts companyId={company.id} createdAt={company.createdAt} />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="flex flex-col gap-3" aria-labelledby="overview-activity">
          <SectionLabel id="overview-activity" action={<Link href={`/c/${company.slug}/audit`} className="text-muted-foreground hover:text-foreground hover:underline">{t("allActivity")}</Link>}>
            {t("activity")}
          </SectionLabel>
          {data.recentActivity.length === 0 ? (
            <EmptyState
              icon={Activity}
              title={t("noActivity")}
              description={t("noActivityHint")}
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button onClick={() => setHireOpen(true)}>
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
            <ul aria-labelledby="overview-activity" className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
              {foldActivity(data.recentActivity).slice(0, 10).map(({ item: { activity, task }, count }) => {
                const actorName = actorLabel(activity.actor);
                if (count > 1) {
                  return (
                    <li key={activity.id} className="flex items-start gap-3 border-b border-border/40 px-3 py-2.5 last:border-b-0">
                      {activity.actor?.kind === "agent" && actorName ? <Identity id={activity.actor.id} name={actorName} size="xs" className="mt-0.5" /> : <span className="mt-0.5 size-5 shrink-0" aria-hidden />}
                      <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">
                        <span className="font-medium text-foreground">{actorName}</span> · {t(activity.kind === "commented" ? "folded.comments" : "folded.updates", { count })}{" "}
                        <Link href={`${tasksHref}/${task.identifier}`} className="font-mono text-[12px] hover:underline">
                          {task.identifier}
                        </Link>
                      </p>
                      <RelativeTime at={activity.createdAt} className="shrink-0 text-[11px] text-muted-foreground" />
                    </li>
                  );
                }
                return (
                  <li key={activity.id} className="flex items-start gap-3 border-b border-border/40 px-3 py-2.5 last:border-b-0">
                    {activity.actor?.kind === "agent" && actorName ? <Identity id={activity.actor.id} name={actorName} size="xs" className="mt-0.5" /> : <span className="mt-0.5 size-5 shrink-0" aria-hidden />}
                    <div className="min-w-0 flex-1 text-[13px]">
                      <ActivityLine activity={activity} companyId={company.id} projectKeys={projectKeys} time="none" />
                    </div>
                    <Link href={`${tasksHref}/${task.identifier}`} className="shrink-0 font-mono text-[11px] text-muted-foreground hover:underline">
                      {task.identifier}
                    </Link>
                    <RelativeTime at={activity.createdAt} className="shrink-0 text-[11px] text-muted-foreground" />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <RecentTasks companyId={company.id} slug={company.slug} />
      </div>
      <HireAgentDialog open={hireOpen} onOpenChange={setHireOpen} companyId={company.id} candidates={agents.data ?? []} />
      <NewTaskDialog open={taskOpen} onOpenChange={setTaskOpen} companyId={company.id} />
    </PageContainer>
  );
}

type FeedItem = Overview["recentActivity"][number];

/**
 * P26: consecutive rows by one actor, of one kind, on one task fold into one row with a count.
 *
 * Ten rows of "Writer commented" on one task said one thing ten times. The newest row of a run stands for it.
 */
export function foldActivity(items: readonly FeedItem[]): { item: FeedItem; count: number }[] {
  const out: { item: FeedItem; count: number }[] = [];
  for (const item of items) {
    const last = out[out.length - 1];
    const same =
      last !== undefined &&
      last.item.task.id === item.task.id &&
      last.item.activity.kind === item.activity.kind &&
      last.item.activity.actor?.kind === item.activity.actor?.kind &&
      last.item.activity.actor?.id === item.activity.actor?.id;
    if (same) last.count += 1;
    else out.push({ item, count: 1 });
  }
  return out;
}

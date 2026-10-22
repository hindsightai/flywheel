"use client";

import { Activity, AlertTriangle, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { cn, StatTile } from "@hindsight-os/ui";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { useActivity } from "@/lib/api/activity";
import { formatMoney } from "@/lib/format";
import { ActivityLine, useProjectKeys } from "@/components/activity-line";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { AgentActionsTab, TimelineTab } from "@/components/activity/activity-hub";
import { RunList } from "@/components/runs/run-list";

/**
 * The activity hub: four tabs over one subject.
 *
 * Costs and budgets keep their own pages and their own URLs — they were built first and people link to
 * them — and the hub links to them rather than embedding them, so there is one place each lives. What is
 * new here is the timeline and the agent-action audit, which had nowhere to be.
 *
 * The tab is in the URL for the same reason the inbox's is: "look at the audit tab" has to be a sentence
 * somebody can act on.
 */
export function ActivityPage() {
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations("activity");
  const requested = search?.get("tab") ?? null;
  const tab = requested === "timeline" || requested === "audit" ? requested : "runs";
  return (
    <>
      <nav aria-label={t("tabs")} className="mx-auto flex w-full max-w-[1024px] items-center gap-1 border-b border-border px-6 pt-6 xl:max-w-[1280px] 2xl:max-w-[1440px]">
        {(["runs", "timeline", "audit"] as const).map((candidate) => (
          <button
            key={candidate}
            type="button"
            aria-current={candidate === tab ? "page" : undefined}
            onClick={() => router.replace(`${pathname}${candidate === "runs" ? "" : `?tab=${candidate}`}`)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-[13px] transition-colors",
              candidate === tab ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`tab.${candidate}`)}
          </button>
        ))}
      </nav>
      {tab === "runs" ? <RunsTab /> : null}
      {tab === "timeline" ? (
        <PageContainer>
          <PageHeader title={t("timelineTitle")} description={t("timelineSubtitle")} />
          <TimelineTab />
        </PageContainer>
      ) : null}
      {tab === "audit" ? (
        <PageContainer>
          <PageHeader title={t("auditTitle")} description={t("auditSubtitle")} />
          <AgentActionsTab />
        </PageContainer>
      ) : null}
    </>
  );
}

/** Today's tiles, the 20 newest runs, and the activity feed: the hub as it was before the tabs. */
function RunsTab() {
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

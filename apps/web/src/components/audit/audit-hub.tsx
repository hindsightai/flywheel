"use client";

import { useState } from "react";
import { Activity, AlertTriangle, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { RunStatus, type RunStatus as RunStatusValue } from "@hindsight-os/shared";
import { cn, RelativeTime, SectionLabel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, StatTile, Toolbar } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { useActivity } from "@/lib/api/activity";
import { useAgents } from "@/lib/api/agents";
import { useRuns } from "@/lib/api/runs";
import { formatMoney } from "@/lib/format";
import { ActivityLine, useProjectKeys } from "@/components/activity-line";
import { useActorLabel } from "@/components/actor-chip";
import { AgentActionsTab, EventFeed } from "@/components/activity/activity-hub";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { BudgetSection } from "@/components/budgets/budget-section";
import { useCompany } from "@/components/company-context";
import { CostsPage } from "@/components/costs/costs-page";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { LearningsPage } from "@/components/learnings/learnings-page";
import { CardSkeleton, TableSkeleton } from "@/components/page-skeleton";
import { RunList } from "@/components/runs/run-list";
import { StatusPage } from "@/components/status/status-page";
import { MemoryChecks } from "@/components/audit/memory-checks";
import { WorkTimeline } from "@/components/audit/work-timeline";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";

const TABS = ["activity", "runs", "costs", "budgets", "timeline", "actions", "learnings", "watch", "system"] as const;
type Tab = (typeof TABS)[number];
const ANY = "any";

/**
 * P9 W7: everything that happened, in one place with nine tabs. Plan Task G1 adds System, the memory checks. Activity is today's tiles, the latest runs, the
 * feed, the note box and the events of the organization; Timeline is each agent's runs over days; Runs is the full list with filters; Costs, Budgets, Timeline, Agent actions, Learnings and Watch are the
 * pages that used to be their own addresses (they still are: each redirects here). The tab is the address.
 */
export function AuditHub() {
  const company = useCompany();
  const t = useTranslations("audit.hub");
  const search = useSearchParams();
  const pathname = usePathname();
  const requested = search?.get("tab") ?? null;
  const tab: Tab = TABS.includes(requested as Tab) ? (requested as Tab) : "activity";
  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <nav aria-label={t("tabs")} className="-mt-2 flex items-center gap-1 overflow-x-auto border-b border-border">
        {TABS.map((candidate) => (
          <Link
            key={candidate}
            href={`${pathname}${candidate === "activity" ? "" : `?tab=${candidate}`}`}
            aria-current={candidate === tab ? "page" : undefined}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-3 py-2 text-[13px] transition-colors",
              candidate === tab ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`tab.${candidate}`)}
          </Link>
        ))}
      </nav>
      <div data-tab={tab}>
        {tab === "activity" ? <ActivityTab /> : null}
        {tab === "runs" ? <RunsTab /> : null}
        {tab === "costs" ? <CostsPage embedded /> : null}
        {tab === "budgets" ? <BudgetSection companyId={company.id} scopeKind="company" scopeId={company.id} /> : null}
        {tab === "timeline" ? <WorkTimeline /> : null}
        {tab === "actions" ? <AgentActionsTab /> : null}
        {tab === "learnings" ? <LearningsPage embedded /> : null}
        {tab === "watch" ? <StatusPage embedded /> : null}
        {tab === "system" ? <MemoryChecks /> : null}
      </div>
    </PageContainer>
  );
}

/** Today's tiles, the 20 newest runs, the activity feed, and the note box with the events of the organization. */
function ActivityTab() {
  const company = useCompany();
  const t = useTranslations("activity");
  const hub = useActivity(company.id);
  const projectKeys = useProjectKeys(company.id);
  const agents = useAgents(company.id);
  const actorLabel = useActorLabel(company.id);
  if (hub.isPending) return <CardSkeleton />;
  if (hub.error) return <ErrorState error={hub.error} onRetry={() => void hub.refetch()} />;
  const data = hub.data;
  const names = new Map((agents.data ?? []).map((agent) => [agent.id, agent.name]));
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 md:grid-cols-3">
        <StatTile label={t("runsToday")} value={data.today.runs} icon={<Play />} />
        <StatTile label={t("failedToday")} value={data.today.failed} icon={<AlertTriangle />} iconBadgeClassName="bg-danger/10 text-danger-text" />
        {/* The tile answers "how much"; the Costs tab answers "on what", which is the next thing anyone asks. */}
        <Link href={`/c/${company.slug}/audit?tab=costs`} className="rounded-lg transition-opacity hover:opacity-90">
          <StatTile label={t("spentToday")} value={formatMoney(data.today.costCents)} icon={<Activity />} iconBadgeClassName="bg-info/10 text-info-text" />
        </Link>
      </div>
      <section className="flex flex-col gap-3">
        <SectionLabel action={<Link href={`/c/${company.slug}/audit?tab=runs`} className="text-muted-foreground hover:text-foreground hover:underline">{t("allRuns")}</Link>}>{t("runs")}</SectionLabel>
        {data.runs.length === 0 ? <EmptyState icon={Play} title={t("noRuns")} description={t("noRunsHint")} /> : <RunList runs={data.runs} slug={company.slug} hasMore={false} loadMore={() => {}} loading={false} agentNames={names} />}
      </section>
      <section className="flex flex-col gap-3">
        <SectionLabel id="activity-feed">{t("feed")}</SectionLabel>
        <ul aria-labelledby="activity-feed" className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
          {data.feed.map(({ activity, task }) => {
            const actorName = actorLabel(activity.actor);
            return (
              <li key={activity.id} className="flex items-start gap-3 border-b border-border/40 px-3 py-2.5 last:border-b-0">
                {activity.actor?.kind === "agent" && actorName ? <AgentAvatar id={activity.actor.id} name={actorName} size="xs" className="mt-0.5" /> : <span className="mt-0.5 size-5 shrink-0" aria-hidden />}
                <div className="min-w-0 flex-1 text-[13px]">
                  <ActivityLine activity={activity} companyId={company.id} projectKeys={projectKeys} time="none" />
                </div>
                <Link href={`/c/${company.slug}/tasks/${task.identifier}`} className="shrink-0 font-mono text-[11px] text-muted-foreground hover:underline">
                  {task.identifier}
                </Link>
                <RelativeTime at={activity.createdAt} className="shrink-0 text-[11px] text-muted-foreground" />
              </li>
            );
          })}
        </ul>
      </section>
      <section className="flex flex-col gap-3">
        <SectionLabel>{t("events")}</SectionLabel>
        <EventFeed />
      </section>
    </div>
  );
}

/** Every run in the company, newest first, filtered by agent and status. */
function RunsTab() {
  const company = useCompany();
  const t = useTranslations("audit.hub");
  const tr = useTranslations("runs.status");
  const [agentId, setAgentId] = useState<string | null>(null);
  const [status, setStatus] = useState<RunStatusValue | null>(null);
  const agents = useAgents(company.id);
  const runs = useRuns(company.id, { ...(agentId ? { agentId } : {}), ...(status ? { status: [status] } : {}) });
  const names = new Map((agents.data ?? []).map((agent) => [agent.id, agent.name]));
  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <Select value={agentId ?? ANY} onValueChange={(value) => setAgentId(value === ANY ? null : value)}>
          <SelectTrigger aria-label={t("filterAgent")} className="h-8 w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t("anyAgent")}</SelectItem>
            {(agents.data ?? []).map((agent) => (
              <SelectItem key={agent.id} value={agent.id}>
                {agent.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status ?? ANY} onValueChange={(value) => setStatus(value === ANY ? null : (RunStatus.parse(value) as RunStatusValue))}>
          <SelectTrigger aria-label={t("filterStatus")} className="h-8 w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t("anyStatus")}</SelectItem>
            {RunStatus.options.map((option) => (
              <SelectItem key={option} value={option}>
                {tr(option)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Toolbar>
      {runs.isPending ? (
        <TableSkeleton rows={4} />
      ) : runs.error ? (
        <ErrorState error={runs.error} onRetry={() => void runs.refetch()} />
      ) : runs.data.items.length === 0 ? (
        <EmptyState icon={Play} title={t("noRuns")} description={t("noRunsHint")} />
      ) : (
        <RunList runs={runs.data.items} slug={company.slug} hasMore={false} loadMore={() => {}} loading={false} agentNames={names} />
      )}
    </div>
  );
}

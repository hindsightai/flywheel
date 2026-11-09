"use client";

import { useState } from "react";
import { Bot, List, Network, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import type { Agent } from "@hindsight-os/shared";
import { Button, cn, Toolbar } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useOrgChart } from "@/lib/api/org-chart";
import { useTeams } from "@/lib/api/teams";
import { useWorkingAgents } from "@/lib/api/runs";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton, TableSkeleton } from "@/components/page-skeleton";
import { AgentRows } from "@/components/agents/agent-rows";
import { HireAgentDialog } from "@/components/agents/hire-agent-dialog";
import { OrgChartTree } from "@/components/org/org-chart-tree";

type Filter = "all" | "active" | "paused" | "error";
const FILTERS: readonly Filter[] = ["all", "active", "paused", "error"];

export function matchesFilter(agent: Agent, filter: Filter): boolean {
  switch (filter) {
    case "active":
      return agent.status === "active";
    case "paused":
      return agent.status === "paused";
    case "error":
      return agent.runtime.lastError !== null || agent.runtime.blockedReason !== null;
    default:
      return agent.status !== "retired";
  }
}

/**
 * P9 W5: the roster. Four filters as the address, a list or the org chart, the count, and the one primary. Retired
 * agents are off every filter but can still be reached from the chart and the palette.
 */
export function AgentsPage() {
  const company = useCompany();
  const t = useTranslations("agents");
  const search = useSearchParams();
  const pathname = usePathname();
  const requested = search?.get("status") ?? null;
  const filter: Filter = FILTERS.includes(requested as Filter) ? (requested as Filter) : "all";
  const view = search?.get("view") === "chart" ? "chart" : "list";
  const agents = useAgents(company.id);
  const chart = useOrgChart(company.id, { enabled: view === "chart" });
  const working = useWorkingAgents(company.id, { enabled: view === "chart" });
  const [hireOpen, setHireOpen] = useState(false);
  // Each team hires on its own Agents page. Here the organization reads every team's agents; an organization with no
  // team yet still hires here, because it has nowhere else to.
  const teams = useTeams(company.id);
  const hiresHere = (teams.data?.items.length ?? 0) === 0;
  const href = (next: { status?: Filter; view?: "list" | "chart" }) => {
    const params = new URLSearchParams();
    const status = next.status ?? filter;
    const v = next.view ?? view;
    if (status !== "all") params.set("status", status);
    if (v === "chart") params.set("view", "chart");
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };
  const shown = (agents.data ?? []).filter((agent) => matchesFilter(agent, filter));

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        actions={
          hiresHere ? (
            <Button onClick={() => setHireOpen(true)}>
              <UserPlus />
              {t("hire")}
            </Button>
          ) : undefined
        }
      />
      {hiresHere ? null : <p className="-mt-2 text-[13px] text-muted-foreground">{t("hireOnTeam")}</p>}
      <div className="-mt-2 flex flex-wrap items-center gap-3 border-b border-border">
        <nav aria-label={t("filters.label")} className="flex items-center gap-1">
          {FILTERS.map((option) => (
            <Link
              key={option}
              href={href({ status: option })}
              aria-current={option === filter ? "page" : undefined}
              className={cn("-mb-px border-b-2 px-3 py-2 text-[13px] transition-colors", option === filter ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
            >
              {t(`filters.${option}`)}
            </Link>
          ))}
        </nav>
        <span className="text-[12px] text-muted-foreground">{agents.data ? t("count", { count: shown.length }) : null}</span>
        <Toolbar.Spacer />
        <Toolbar.Segment aria-label={t("view")} className="mb-2">
          <Toolbar.Button aria-label={t("viewList")} aria-pressed={view === "list"} active={view === "list"} hint={t("viewList")} asChild>
            <Link href={href({ view: "list" })}>
              <List />
            </Link>
          </Toolbar.Button>
          <Toolbar.Button aria-label={t("viewChart")} aria-pressed={view === "chart"} active={view === "chart"} hint={t("viewChart")} asChild>
            <Link href={href({ view: "chart" })}>
              <Network />
            </Link>
          </Toolbar.Button>
        </Toolbar.Segment>
      </div>
      {view === "chart" ? (
        chart.isPending ? (
          <CardSkeleton className="h-64" />
        ) : chart.error ? (
          <ErrorState error={chart.error} onRetry={() => void chart.refetch()} />
        ) : chart.data.roots.length === 0 ? (
          <EmptyState icon={Network} title={t("empty")} description={t("emptyHint")} />
        ) : (
          <OrgChartTree roots={chart.data.roots} slug={company.slug} working={working} />
        )
      ) : agents.isPending ? (
        <TableSkeleton rows={3} />
      ) : agents.error ? (
        <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />
      ) : agents.data.length === 0 ? (
        <EmptyState icon={Bot} title={t("empty")} description={t("emptyHint")} />
      ) : shown.length === 0 ? (
        <EmptyState icon={Bot} title={t("filters.none")} description={t("filters.noneHint")} />
      ) : (
        <AgentRows agents={shown} slug={company.slug} companyId={company.id} />
      )}
      {hiresHere ? <HireAgentDialog open={hireOpen} onOpenChange={setHireOpen} companyId={company.id} candidates={agents.data ?? []} /> : null}
    </PageContainer>
  );
}

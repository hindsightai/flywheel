"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Play } from "lucide-react";
import { Avatar, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Tabs, TabsContent, TabsList, TabsTrigger } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgent, useAgentRuns, useAgents, usePatchAgent } from "@/lib/api/agents";
import { PageContainer } from "@/components/app-shell";
import { AgentRoleBadge } from "@/components/agent-role-badge";
import { AgentStatusBadge } from "@/components/agent-status-badge";
import { BlockedReasonLine } from "@/components/blocked-reason";
import { useCompany } from "@/components/company-context";
import { ContextPane, ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ManagerSelect } from "@/components/manager-select";
import { PageSkeleton, TableSkeleton } from "@/components/page-skeleton";
import { RunList } from "@/components/runs/run-list";
import { TaskListView } from "@/components/task-list-view";
import { AgentControls } from "@/components/agents/agent-controls";
import { ApiKeysRow } from "@/components/agents/api-key-reveal";
import { CharterEditor } from "@/components/agents/charter-editor";
import { HarnessSection } from "@/components/agents/harness-section";
import { RetireAgentButton } from "@/components/agents/retire-agent-button";
import { ToolsTab } from "@/components/agents/tools-tab";
import { TrustSection } from "@/components/agents/trust-section";
import { WhereItRuns } from "@/components/agents/where-it-runs";
import { BudgetSection } from "@/components/budgets/budget-section";

/** Check-in intervals offered, in minutes; 0 is off (the agent runs only on demand). */
const CHECK_IN_MINUTES = [0, 15, 30, 60, 240, 1440] as const;

/** The API accepts any interval; an interval the picker does not offer snaps to the nearest one it does, so the trigger always reads. */
export function nearestCheckInMinutes(intervalSec: number): number {
  const minutes = Math.max(0, Math.round(intervalSec / 60));
  return CHECK_IN_MINUTES.reduce<number>((best, option) => (Math.abs(option - minutes) < Math.abs(best - minutes) ? option : best), CHECK_IN_MINUTES[0]);
}

/**
 * Spec §8 agent page: profile header with the runtime controls and the agent's reason sentence, charter and harness, tasks,
 * runs, and documents tabs, context pane with manager, reports, check-ins, and API keys. The agent's memory scope is
 * server-side plumbing and is not shown.
 */
export function AgentPage({ agentId }: { agentId: string }) {
  const company = useCompany();
  const t = useTranslations("agents.page");
  const agent = useAgent(company.id, agentId);
  const agents = useAgents(company.id);
  const patch = usePatchAgent(company.id, agentId);

  if (agent.isPending) return <PageSkeleton />;
  if (agent.error) {
    return (
      <PageContainer>
        <ErrorState error={agent.error} onRetry={() => void agent.refetch()} />
      </PageContainer>
    );
  }

  const current = agent.data;
  if (!current) return <PageSkeleton />;
  const all = agents.data ?? [];
  const manager = all.find((candidate) => candidate.id === current.reportsToAgentId) ?? null;
  const reports = all.filter((candidate) => candidate.reportsToAgentId === current.id && candidate.status !== "retired");

  return (
    <PageContainer>
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={current.name} size="lg" />
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{current.name}</h1>
              <AgentRoleBadge role={current.role} />
              <AgentStatusBadge status={current.status} />
            </div>
            <p className="text-[13px] leading-[19px] text-muted-foreground">{current.title}</p>
            <BlockedReasonLine reason={current.runtime.blockedReason} />
          </div>
        </div>
        <span className="flex items-center gap-2">
          <AgentControls agent={current} />
          {/* The dialog names where reports go, so the trigger waits until the agents list says who the manager is. */}
          <RetireAgentButton agent={current} managerName={agents.isPending ? undefined : (manager?.name ?? null)} />
        </span>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <Tabs defaultValue="charter">
            <TabsList>
              <TabsTrigger value="charter">{t("charter")}</TabsTrigger>
              <TabsTrigger value="tasks">{t("tasks")}</TabsTrigger>
              <TabsTrigger value="runs">{t("runs")}</TabsTrigger>
              <TabsTrigger value="documents">{t("documents")}</TabsTrigger>
              <TabsTrigger value="trust">{t("trust")}</TabsTrigger>
              <TabsTrigger value="tools">{t("toolsTab")}</TabsTrigger>
              <TabsTrigger value="budget">{t("budget")}</TabsTrigger>
            </TabsList>
            <TabsContent value="charter" className="flex flex-col gap-6">
              {/* Keyed on the id, not updatedAt: a manager change must not discard an unsaved charter draft (nor a harness one). */}
              <CharterEditor key={current.id} agent={current} />
              <HarnessSection key={`harness-${current.id}`} agent={current} />
              {/* Directly under the harness picker, because "where does it run?" is the next question. */}
              <WhereItRuns agent={current} />
            </TabsContent>
            <TabsContent value="tasks">
              <TaskListView
                companyId={company.id}
                slug={company.slug}
                filters={{ assignee: { kind: "agent", id: current.id } }}
                empty={{ title: t("tasksEmpty"), description: t("tasksEmptyHint", { name: current.name }) }}
              />
            </TabsContent>
            <TabsContent value="runs">
              <AgentRunsTab companyId={company.id} agentId={current.id} slug={company.slug} name={current.name} />
            </TabsContent>
            <TabsContent value="documents">
              <DocumentsPanel ownerKind="agent" ownerId={current.id} />
            </TabsContent>
            {/* These three mount only once selected, so an agent page costs no trust, tool or budget query until it is asked for. */}
            <TabsContent value="trust">
              <TrustSection companyId={company.id} agentId={current.id} />
            </TabsContent>
            <TabsContent value="tools">
              <ToolsTab companyId={company.id} agentId={current.id} />
            </TabsContent>
            <TabsContent value="budget">
              <BudgetSection companyId={company.id} scopeKind="agent" scopeId={current.id} />
            </TabsContent>
          </Tabs>
        </div>

        <ContextPane label={t("properties")}>
          <ContextPaneSection title={t("properties")}>
            <PropertyRow label={t("role")}>
              <AgentRoleBadge role={current.role} />
            </PropertyRow>
            <PropertyRow label={t("title")}>{current.title}</PropertyRow>
            <PropertyRow label={t("status")}>
              <AgentStatusBadge status={current.status} />
            </PropertyRow>
            <PropertyRow label={t("manager")}>
              <ManagerSelect
                value={current.reportsToAgentId}
                candidates={all}
                excludeId={current.id}
                disabled={current.status === "retired" || patch.isPending}
                onChange={(managerId) => patch.mutate({ reportsToAgentId: managerId }, { onSuccess: () => toast.success(t("managerUpdated")) })}
              />
            </PropertyRow>
            <PropertyRow label={t("checkIns")}>
              <Select
                value={String(nearestCheckInMinutes(current.heartbeat.intervalSec))}
                disabled={current.status === "retired" || patch.isPending}
                onValueChange={(minutes) => patch.mutate({ heartbeat: { intervalSec: Number(minutes) * 60 } }, { onSuccess: () => toast.success(t("checkInsUpdated")) })}
              >
                <SelectTrigger aria-label={t("checkIns")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CHECK_IN_MINUTES.map((minutes) => (
                    <SelectItem key={minutes} value={String(minutes)}>
                      {t(`checkInterval.${minutes}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </PropertyRow>
            <PropertyRow label={t("apiKeys")}>
              <ApiKeysRow agent={current} />
            </PropertyRow>
            <PropertyRow label={t("reports")}>
              {reports.length === 0 ? (
                <span className="text-muted-foreground">{t("noReports")}</span>
              ) : (
                <ul className="flex flex-col gap-1">
                  {reports.map((report) => (
                    <li key={report.id}>
                      <Link href={`/c/${company.slug}/agents/${report.id}`} className="font-medium text-primary hover:underline">
                        {report.name}
                      </Link>
                      <span className="text-muted-foreground"> · {report.title}</span>
                    </li>
                  ))}
                </ul>
              )}
            </PropertyRow>
          </ContextPaneSection>
        </ContextPane>
      </div>
    </PageContainer>
  );
}

/** The agent's runs, newest first, with loading, error, and empty states; rows open the run page. */
function AgentRunsTab({ companyId, agentId, slug, name }: { companyId: string; agentId: string; slug: string; name: string }) {
  const t = useTranslations("agents.page");
  const runs = useAgentRuns(companyId, agentId);
  if (runs.isPending) return <TableSkeleton rows={3} />;
  if (runs.error) return <ErrorState error={runs.error} onRetry={() => void runs.refetch()} />;
  const items = runs.data.pages.flatMap((page) => page.items);
  if (items.length === 0) return <EmptyState icon={Play} title={t("runsEmpty")} description={t("runsEmptyHint", { name })} />;
  return <RunList runs={items} slug={slug} hasMore={runs.hasNextPage} loadMore={() => void runs.fetchNextPage()} loading={runs.isFetchingNextPage} />;
}

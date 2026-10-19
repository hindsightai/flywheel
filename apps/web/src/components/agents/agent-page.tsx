"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Avatar, Tabs, TabsContent, TabsList, TabsTrigger } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgent, useAgents, usePatchAgent } from "@/lib/api/agents";
import { PageContainer } from "@/components/app-shell";
import { AgentRoleBadge } from "@/components/agent-role-badge";
import { AgentStatusBadge } from "@/components/agent-status-badge";
import { useCompany } from "@/components/company-context";
import { ContextPane, ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { ErrorState } from "@/components/error-state";
import { ManagerSelect } from "@/components/manager-select";
import { PageSkeleton } from "@/components/page-skeleton";
import { TaskListView } from "@/components/task-list-view";
import { CharterEditor } from "@/components/agents/charter-editor";
import { RetireAgentButton } from "@/components/agents/retire-agent-button";

/** Spec §8 agent page: profile header, charter editor, tasks and documents tabs, context pane with manager and reports. The agent's memory scope is server-side plumbing and is not shown. */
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
          </div>
        </div>
        {/* The dialog names where reports go, so the trigger waits until the agents list says who the manager is. */}
        <RetireAgentButton agent={current} managerName={agents.isPending ? undefined : (manager?.name ?? null)} />
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <Tabs defaultValue="charter">
            <TabsList>
              <TabsTrigger value="charter">{t("charter")}</TabsTrigger>
              <TabsTrigger value="tasks">{t("tasks")}</TabsTrigger>
              <TabsTrigger value="documents">{t("documents")}</TabsTrigger>
            </TabsList>
            <TabsContent value="charter">
              {/* Keyed on the id, not updatedAt: a manager change must not discard an unsaved charter draft. */}
              <CharterEditor key={current.id} agent={current} />
            </TabsContent>
            <TabsContent value="tasks">
              <TaskListView
                companyId={company.id}
                slug={company.slug}
                filters={{ assignee: { kind: "agent", id: current.id } }}
                empty={{ title: t("tasksEmpty"), description: t("tasksEmptyHint", { name: current.name }) }}
              />
            </TabsContent>
            <TabsContent value="documents">
              <DocumentsPanel ownerKind="agent" ownerId={current.id} />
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

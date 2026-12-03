"use client";

import { useState } from "react";
import { Bot, UserPlus, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { leadFirst, type Agent, type Team } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { usePatchTeam, useTeams } from "@/lib/api/teams";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { teamHref } from "@/components/nav-items";
import { TableSkeleton } from "@/components/page-skeleton";
import { AgentRows } from "@/components/agents/agent-rows";
import { HireAgentDialog } from "@/components/agents/hire-agent-dialog";

/**
 * One team's agents, and where the person changes them: hire into the team, choose the lead, take an agent out.
 *
 * The rail's "All agents" opened the organization's list inside the organization's settings, so the team's count
 * led to a page about every team. The organization keeps a list to read; the team is where the people are managed.
 */
export function TeamAgentsPage({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("teamAgents");
  const tn = useTranslations("nav");
  const teams = useTeams(company.id);
  const agents = useAgents(company.id);
  const [hireOpen, setHireOpen] = useState(false);
  const team = teams.data?.items.find((candidate) => candidate.slug === teamSlug);

  if (teams.isPending || agents.isPending) {
    return (
      <PageContainer>
        <PageHeader title={tn("agents")} />
        <TableSkeleton rows={4} />
      </PageContainer>
    );
  }
  const failed = teams.error ?? agents.error;
  if (failed) {
    return (
      <PageContainer>
        <PageHeader title={tn("agents")} />
        <ErrorState error={failed} onRetry={() => void (teams.error ? teams.refetch() : agents.refetch())} />
      </PageContainer>
    );
  }
  if (!team) {
    return (
      <PageContainer>
        <PageHeader title={tn("agents")} />
        <EmptyState icon={Workflow} title={t("noTeam")} description={t("noTeamDetail")} />
      </PageContainer>
    );
  }

  const members = leadFirst(
    (agents.data ?? []).filter((agent) => team.agentIds.includes(agent.id) && agent.status !== "retired"),
    team.leadAgentId,
    (agent) => agent.id,
  );

  return (
    <PageContainer>
      <PageHeader
        title={team.name}
        titleHref={teamHref(company.slug, team.slug)}
        crumbs={[{ label: tn("agents") }]}
        titleIsHeading={false}
        actions={
          <Button onClick={() => setHireOpen(true)}>
            <UserPlus />
            {t("hire")}
          </Button>
        }
      />
      <div className="flex flex-col gap-1">
        <h1 className="text-[20px] font-semibold tracking-tight text-foreground">{t("heading", { team: team.name })}</h1>
        <p className="text-[13px] text-muted-foreground">{t("subheading", { count: members.length })}</p>
      </div>
      {members.length === 0 ? (
        <EmptyState icon={Bot} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <AgentRows agents={members} slug={company.slug} companyId={company.id} grouped={false} actions={(agent) => <MemberActions team={team} agent={agent} />} />
      )}
      <HireAgentDialog open={hireOpen} onOpenChange={setHireOpen} companyId={company.id} candidates={agents.data ?? []} team={team} />
    </PageContainer>
  );
}

/** Make an agent the lead, or take it out of the team. Taking it out asks once, on the row, before it happens. */
function MemberActions({ team, agent }: { team: Team; agent: Agent }) {
  const company = useCompany();
  const t = useTranslations("teamAgents");
  const patch = usePatchTeam(company.id);
  const [confirming, setConfirming] = useState(false);
  const isLead = team.leadAgentId === agent.id;

  if (confirming) {
    return (
      <span className="flex items-center gap-1" role="group" aria-label={t("removeAsk", { name: agent.name })}>
        <span className="hidden text-[12px] text-muted-foreground sm:inline">{t("removeAsk", { name: agent.name })}</span>
        <Button
          size="sm"
          variant="outline"
          disabled={patch.isPending}
          onClick={() =>
            patch.mutate(
              { teamId: team.id, patch: { agentIds: team.agentIds.filter((id) => id !== agent.id), ...(isLead ? { leadAgentId: null } : {}) } },
              { onSuccess: () => toast.success(t("removed", { name: agent.name, team: team.name })) },
            )
          }
        >
          {t("removeConfirm")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
          {t("cancel")}
        </Button>
      </span>
    );
  }
  return (
    <>
      {isLead ? null : (
        <Button
          size="sm"
          variant="ghost"
          disabled={patch.isPending}
          onClick={() => patch.mutate({ teamId: team.id, patch: { leadAgentId: agent.id } }, { onSuccess: () => toast.success(t("leadSet", { name: agent.name, team: team.name })) })}
        >
          {t("makeLead")}
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} aria-label={t("removeLabel", { name: agent.name })}>
        {t("remove")}
      </Button>
    </>
  );
}

"use client";

import { BookOpen, Coins, Cpu, FileText, GraduationCap, KeyRound, LayoutDashboard, ListChecks, Play, ShieldCheck, Wrench } from "lucide-react";
import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { SubNav } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { agentsHref, teamHref } from "@/components/nav-items";
import { useAgent, useAgentRuns, useAgents } from "@/lib/api/agents";
import { useTeams } from "@/lib/api/teams";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { PageSkeleton, TableSkeleton } from "@/components/page-skeleton";
import { RunList } from "@/components/runs/run-list";
import { TaskListView } from "@/components/task-list-view";
import { AgentHero } from "@/components/agents/agent-hero";
import { AgentNow } from "@/components/agents/agent-now";
import { AgentOverview } from "@/components/agents/agent-overview";
import { ApiKeysRow } from "@/components/agents/api-key-reveal";
import { CharterEditor } from "@/components/agents/charter-editor";
import { AgentSkills } from "@/components/agents/agent-skills";
import { HarnessSection } from "@/components/agents/harness-section";
import { ToolsTab } from "@/components/agents/tools-tab";
import { TrustSection } from "@/components/agents/trust-section";
import { WhereItRuns } from "@/components/agents/where-it-runs";
import { BudgetSection } from "@/components/budgets/budget-section";
import { DailyLimits } from "@/components/agents/daily-limits";
import type { AgentSection } from "@/components/agents/agent-sections";

const GROUPS: { key: string; items: { section: AgentSection; icon: typeof LayoutDashboard }[] }[] = [
  { key: "agent", items: [{ section: "overview", icon: LayoutDashboard }, { section: "charter", icon: BookOpen }, { section: "skills", icon: GraduationCap }] },
  { key: "runtime", items: [{ section: "harness", icon: Cpu }, { section: "tools", icon: Wrench }, { section: "trust", icon: ShieldCheck }, { section: "keys", icon: KeyRound }] },
  { key: "history", items: [{ section: "tasks", icon: ListChecks }, { section: "runs", icon: Play }, { section: "documents", icon: FileText }, { section: "budget", icon: Coins }] },
];

/**
 * P9 W5: the agent page is a hero over a left sub-nav. With `teamSlug`, the page sits inside that team. Each section is an address; the overview opens on the latest
 * run and the identity and runtime cards; the rest are the sections the tabs used to hold.
 */
export function AgentPage({ agentId, section = "overview", teamSlug }: { agentId: string; section?: AgentSection | undefined; teamSlug?: string | undefined }) {
  const company = useCompany();
  const t = useTranslations("agents.page");
  const tn = useTranslations("nav");
  const ts = useTranslations("agents.sections");
  const agent = useAgent(company.id, agentId);
  const agents = useAgents(company.id);
  const teams = useTeams(company.id);
  const router = useRouter();
  // An agent has one page. A team holds it, so its page is inside that team; the organization address forwards there.
  const homeTeam = teams.data?.items.find((team) => team.agentIds.includes(agentId)) ?? null;
  const forward = !teamSlug && homeTeam ? `${agentsHref(company.slug, homeTeam.slug)}/${agentId}/${section}` : null;
  useEffect(() => {
    if (forward) router.replace(forward);
  }, [forward, router]);

  if (agent.isPending || forward) return <PageSkeleton />;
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
  // Opened from a team, the sections, the runs and the other agents stay inside the team, so the rail keeps the team open.
  const agentsRoot = agentsHref(company.slug, teamSlug);
  const team = teamSlug ? (teams.data?.items.find((candidate) => candidate.slug === teamSlug) ?? null) : null;
  const base = `${agentsRoot}/${current.id}`;

  const groups = GROUPS.map((group) => ({
    key: group.key,
    label: ts(`groups.${group.key}`),
    items: group.items.map(({ section: key, icon: Icon }) => ({ key, href: `${base}/${key}`, label: ts(key), icon: <Icon />, active: key === section })),
  }));

  const body = (() => {
    switch (section) {
      case "charter":
        // Keyed on the id, not updatedAt: a manager change must not discard an unsaved charter draft (nor a harness one).
        return <CharterEditor key={current.id} agent={current} />;
      case "skills":
        return <AgentSkills companyId={company.id} slug={company.slug} agent={current} />;
      case "harness":
        return (
          <div className="flex flex-col gap-6">
            <HarnessSection key={`harness-${current.id}`} agent={current} />
            {/* Directly under the harness picker, because "where does it run?" is the next question. */}
            <WhereItRuns agent={current} />
          </div>
        );
      case "tools":
        return <ToolsTab companyId={company.id} agentId={current.id} agentName={current.name} agentHref={base} teamId={team?.id} />;
      case "trust":
        return <TrustSection companyId={company.id} agentId={current.id} />;
      case "keys":
        return (
          <div className="rounded-lg border border-border bg-card p-4">
            <ApiKeysRow agent={current} />
          </div>
        );
      case "tasks":
        return <TaskListView companyId={company.id} slug={company.slug} filters={{ assignee: { kind: "agent", id: current.id } }} empty={{ title: t("tasksEmpty"), description: t("tasksEmptyHint", { name: current.name }) }} />;
      case "runs":
        return <AgentRunsSection companyId={company.id} agentId={current.id} slug={company.slug} agentsRoot={agentsRoot} name={current.name} />;
      case "documents":
        return <DocumentsPanel ownerKind="agent" ownerId={current.id} />;
      case "budget":
        return (
          <div className="flex flex-col gap-4">
            <BudgetSection companyId={company.id} scopeKind="agent" scopeId={current.id} />
            {/* The caps that stop this agent on its own clock, beside the budget that stops it on money. */}
            <DailyLimits companyId={company.id} agent={current} />
          </div>
        );
      default:
        return <AgentOverview agent={current} agents={all} agentsRoot={agentsRoot} />;
    }
  })();

  return (
    <PageContainer>
      {/* Inside a team, the title is no link: the organization's agents list would leave the team. */}
      {/* One grammar on every page: the team, then the list, then the agent, then the section. Every part links. */}
      {team ? (
        <PageHeader
          title={team.name}
          titleHref={teamHref(company.slug, team.slug)}
          crumbs={[{ label: tn("agents"), href: agentsRoot }, { label: current.name, ...(section !== "overview" ? { href: base } : {}) }, ...(section !== "overview" ? [{ label: ts(section) }] : [])]}
          titleIsHeading={false}
        />
      ) : (
        <PageHeader title={tn("agents")} titleHref={agentsRoot} crumbs={[{ label: current.name, ...(section !== "overview" ? { href: base } : {}) }, ...(section !== "overview" ? [{ label: ts(section) }] : [])]} titleIsHeading={false} />
      )}
      {/* The dialog names where reports go, so the hero waits until the agents list says who the manager is. */}
      <AgentHero agent={current} managerName={agents.isPending ? undefined : (manager?.name ?? null)} />
      {/* Task 4: the first thing under the name is what the agent works on now, on every section. */}
      <div className={section === "overview" ? undefined : "order-last md:order-none"}>
        <AgentNow agent={current} slug={company.slug} agentsRoot={agentsRoot} />
      </div>
      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        <select aria-label={ts("select")} value={section} onChange={(event) => router.push(`${base}/${event.target.value}`)} className="min-h-11 w-full rounded-md border border-border bg-card px-3 text-sm font-medium md:hidden">
          {groups.map((group) => <optgroup key={group.key} label={group.label}>{group.items.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</optgroup>)}
        </select>
        <SubNav data-testid="agent-nav" linkComponent={Link} groups={groups} className="hidden md:flex md:w-[200px]" />
        <div className="min-w-0 flex-1" data-section={section}>
          {body}
        </div>
      </div>
    </PageContainer>
  );
}

/** The agent's runs, newest first, with loading, error, and empty states; rows open the run page. */
function AgentRunsSection({ companyId, agentId, slug, agentsRoot, name }: { companyId: string; agentId: string; slug: string; agentsRoot: string; name: string }) {
  const t = useTranslations("agents.page");
  const runs = useAgentRuns(companyId, agentId);
  if (runs.isPending) return <TableSkeleton rows={3} />;
  if (runs.error) return <ErrorState error={runs.error} onRetry={() => void runs.refetch()} />;
  const items = runs.data.pages.flatMap((page) => page.items);
  if (items.length === 0) return <EmptyState icon={Play} title={t("runsEmpty")} description={t("runsEmptyHint", { name })} />;
  return <RunList runs={items} slug={slug} agentsRoot={agentsRoot} hasMore={runs.hasNextPage} loadMore={() => void runs.fetchNextPage()} loading={runs.isFetchingNextPage} />;
}

"use client";

import { Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { SectionLabel } from "@hindsight-os/ui";
import type { Agent } from "@hindsight-os/shared";
import { useAgents } from "@/lib/api/agents";
import { useRoutines } from "@/lib/api/routines";
import { lateRoutinesOf } from "@/lib/late-routines";
import { useTeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { teamHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { DeleteSection } from "@/components/removal/delete-section";
import { TeamDelivery } from "@/components/teams/team-delivery";
import { TeamName } from "@/components/teams/team-name";
import { TeamPlans } from "@/components/teams/team-plans";
import { TeamRules } from "@/components/teams/team-rules";
import { TeamFunctions, TeamLead, TeamMembers, TeamRoutines, TeamSpend, TeamTools } from "@/components/teams/team-settings-sections";

/** The sections, in page order. The section menu reads this list, so the menu and the page cannot disagree. */
const SECTIONS = ["general", "members", "functions", "rules", "plan", "routines", "tools", "spend", "delete"] as const;

/**
 * One team's settings: the place a person configures the team.
 *
 * It held the name, then the rules, the plans and the routines of the whole organization. A person looking for who
 * is on the team, who leads it and what it costs found none of it. Now it leads with the team itself: its name and
 * lead, its agents, its functions; then its rules, plans and routines, which are the team's only; then its tools,
 * its spend and the delete. Other pages link here with `#plan` and `#rules`.
 */
export function TeamSettings({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const tn = useTranslations("nav");
  const { work, isPending, error, refetch } = useTeamWork(company.id);
  const routines = useRoutines(company.id);
  const agents = useAgents(company.id);
  const team = work.find((candidate) => candidate.team.slug === teamSlug);

  if (isPending) {
    return (
      <PageContainer>
        <PageHeader title={tn("settings")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (error) {
    return (
      <PageContainer>
        <PageHeader title={tn("settings")} />
        <ErrorState error={error} onRetry={refetch} />
      </PageContainer>
    );
  }
  if (!team) {
    return (
      <PageContainer>
        <PageHeader title={tn("settings")} />
        <EmptyState icon={Workflow} title={t("noTeam")} description={t("noTeamDetail")} />
      </PageContainer>
    );
  }

  const byId = new Map((agents.data ?? []).map((agent) => [agent.id, agent]));
  const members = team.team.agentIds.map((id) => byId.get(id)).filter((agent): agent is Agent => agent !== undefined && agent.status !== "retired");
  // The team's routines are the routines of its functions. The list used to hold every routine in the organization.
  const functionIds = new Set(team.functions.map((fn) => fn.id));
  const teamRoutines = (routines.data?.items ?? []).filter((routine) => routine.businessFunctionId !== null && functionIds.has(routine.businessFunctionId));
  const late = lateRoutinesOf(teamRoutines, team.functions);

  return (
    <PageContainer>
      <PageHeader title={team.team.name} titleHref={teamHref(company.slug, team.team.slug)} crumbs={[{ label: tn("settings") }]} titleIsHeading={false} />
      <h1 className="text-[20px] font-semibold tracking-tight text-foreground">{t("heading", { team: team.team.name })}</h1>

      <div className="flex flex-col gap-8 md:flex-row md:items-start">
        <nav aria-label={t("sectionsLabel")} className="flex flex-wrap gap-1 md:sticky md:top-0 md:w-44 md:shrink-0 md:flex-col">
          {SECTIONS.map((section) => (
            <a key={section} href={`#${section}`} className="rounded-md px-2.5 py-1.5 text-[13px] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground">
              {t(`sections.${section}`)}
            </a>
          ))}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-10">
          <section id="general" className="flex scroll-mt-4 flex-col gap-4">
            <SectionLabel>{t("sections.general")}</SectionLabel>
            {/* UX fixes, Task 5: the team keeps its function's name until the person renames it here. */}
            <TeamName key={team.team.id} team={team.team} />
            <TeamLead team={team.team} members={members} />
          </section>

          <TeamMembers team={team.team} members={members} />

          <TeamFunctions functions={team.functions} />

          {/* UX spec section 5.9 block 1. The function page and the waiting card link here with `#rules`. */}
          <TeamRules functions={team.functions} />

          {/* UX spec section 5.9 block 2: the summary of each plan and a link to it. The plan page holds the plan. */}
          <TeamPlans functions={team.functions} />

          <TeamRoutines routines={teamRoutines} late={late.length} />

          <section id="tools" className="flex scroll-mt-4 flex-col gap-4">
            <SectionLabel>{t("sections.tools")}</SectionLabel>
            <TeamTools />
            <TeamDelivery functions={team.functions} leadAgentId={team.team.leadAgentId} />
          </section>

          <TeamSpend team={team.team} members={members} />

          {/* The delete plan of 2026-11-02, Task 7: the delete sits at the foot. After it, the page goes to Home. */}
          <div id="delete" className="scroll-mt-4">
            <DeleteSection kind="team" id={team.team.id} name={team.team.name} next={`/c/${company.slug}/overview`} />
          </div>
        </div>
      </div>
    </PageContainer>
  );
}

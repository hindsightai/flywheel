"use client";

import { useEffect, useRef } from "react";
import { BookOpen, Clock, Coins, Layers, ListChecks, MessageSquareQuote, ScrollText, Settings2, Trash2, Wrench, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { SubNav } from "@hindsight-os/ui";
import type { Agent } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";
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
import { TeamInstructions } from "@/components/teams/team-instructions";
import { SetupChanges } from "@/components/teams/setup-changes";
import { TeamName } from "@/components/teams/team-name";
import { TeamPlans } from "@/components/teams/team-plans";
import { TeamRules, useWaitingRuleCount } from "@/components/teams/team-rules";
import { LearnedFromYou } from "@/components/teams/learned-from-you";
import { TeamFunctions, TeamLead, TeamRoutines, TeamSkills, TeamSpend, TeamTools } from "@/components/teams/team-settings-sections";
import { TEAM_SETTINGS_PAGES, type TeamSettingsPage } from "@/components/teams/team-settings-pages";

const ICONS: Record<TeamSettingsPage, typeof Settings2> = {
  general: Settings2,
  functions: Layers,
  instructions: MessageSquareQuote,
  rules: ListChecks,
  plans: ScrollText,
  routines: Clock,
  skills: BookOpen,
  tools: Wrench,
  spend: Coins,
  delete: Trash2,
};

/**
 * One team's settings, one page per part: a left menu that marks the page the person is on, and that page.
 *
 * The parts were one long page with a menu that scrolled to each, so the menu never said where the person was and
 * the rules filled the middle of it. Now each part is its own address. Other pages link to `settings/rules`.
 */
export function TeamSettings({ teamSlug, section }: { teamSlug: string; section: TeamSettingsPage }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const tn = useTranslations("nav");
  const { work, isPending, error, refetch } = useTeamWork(company.id);
  const team = work.find((candidate) => candidate.team.slug === teamSlug);
  const waiting = useWaitingRuleCount(team?.functions ?? []);
  const menu = useRef<HTMLDivElement>(null);
  // On a phone the menu is a row that scrolls sideways. It scrolls the current page into view.
  useEffect(() => {
    menu.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [section, team]);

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

  const base = teamHref(company.slug, team.team.slug, "settings");
  const groups = [
    {
      key: "team",
      items: TEAM_SETTINGS_PAGES.map((page) => {
        const Icon = ICONS[page];
        return {
          key: page,
          href: `${base}/${page}`,
          label: t(`sections.${page}`),
          icon: <Icon />,
          active: page === section,
          // The rules that wait on the person, so a proposal or an offer is seen from every settings page.
          ...(page === "rules" && waiting > 0
            ? {
                trailing: <span className="rounded-full bg-warning/15 px-1.5 text-[12px] font-medium tabular-nums text-warning-text">{waiting}</span>,
              }
            : {}),
        };
      }),
    },
  ];

  return (
    <PageContainer>
      <PageHeader title={team.team.name} titleHref={teamHref(company.slug, team.team.slug)} crumbs={[{ label: tn("settings"), href: `${base}/general` }, { label: t(`sections.${section}`) }]} />
      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        {/* Below 768px the menu is one row that scrolls sideways, so the page starts on the first screen. */}
        <div ref={menu} className="contents">
          <SubNav
            aria-label={t("sectionsLabel")}
            linkComponent={Link}
            groups={groups}
            className="w-full md:w-[200px] md:shrink-0 [&_li]:shrink-0 [&_ul]:-mx-1 [&_ul]:flex-row [&_ul]:overflow-x-auto [&_ul]:px-1 md:[&_ul]:mx-0 md:[&_ul]:flex-col md:[&_ul]:overflow-visible md:[&_ul]:px-0"
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <SettingsBody section={section} team={team} />
        </div>
      </div>
    </PageContainer>
  );
}

function SettingsBody({ section, team }: { section: TeamSettingsPage; team: NonNullable<ReturnType<typeof useTeamWork>["work"][number]> }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const routines = useRoutines(company.id);
  const agents = useAgents(company.id);
  const byId = new Map((agents.data ?? []).map((agent) => [agent.id, agent]));
  const members = team.team.agentIds.map((id) => byId.get(id)).filter((agent): agent is Agent => agent !== undefined && agent.status !== "retired");

  switch (section) {
    case "general":
      return (
        <section className="flex flex-col gap-4">
          {/* UX fixes, Task 5: the team keeps its function's name until the person renames it here. */}
          <TeamName key={team.team.id} team={team.team} />
          <TeamLead team={team.team} members={members} />
          <p className="text-[13px] text-muted-foreground">
            {t("agentsElsewhere")}{" "}
            <Link href={teamHref(company.slug, team.team.slug, "agents")} className="text-primary hover:underline">
              {t("openAgents")}
            </Link>
          </p>
        </section>
      );
    case "functions":
      return <TeamFunctions functions={team.functions} members={members} leadAgentId={team.team.leadAgentId} />;
    case "instructions":
      // One page for what the person said about how the team works: the rules learned from the person's notes,
      // the team instructions (plan Task B4), and the setup changes the lead made after a note (plan Task C5). The
      // learned rules and the setup changes show nothing until there is one.
      return (
        <div className="flex flex-col gap-8">
          <LearnedFromYou teamId={team.team.id} functions={team.functions} />
          <TeamInstructions teamId={team.team.id} />
          <SetupChanges teamId={team.team.id} />
        </div>
      );
    case "rules":
      return <TeamRules functions={team.functions} />;
    case "plans":
      return <TeamPlans functions={team.functions} />;
    case "routines": {
      // The team's routines are the routines of its functions.
      const functionIds = new Set(team.functions.map((fn) => fn.id));
      const teamRoutines = (routines.data?.items ?? []).filter((routine) => routine.businessFunctionId !== null && functionIds.has(routine.businessFunctionId));
      return <TeamRoutines routines={teamRoutines} late={lateRoutinesOf(teamRoutines, team.functions).length} />;
    }
    case "skills":
      return <TeamSkills team={team.team} />;
    case "tools":
      return (
        <section className="flex flex-col gap-4">
          <TeamTools team={team.team} functions={team.functions} />
          <TeamDelivery functions={team.functions} leadAgentId={team.team.leadAgentId} />
        </section>
      );
    case "spend":
      return <TeamSpend team={team.team} members={members} />;
    case "delete":
      // The delete plan of 2026-11-02, Task 7. After it, the page goes to Home.
      return <DeleteSection kind="team" id={team.team.id} name={team.team.name} next={`/c/${company.slug}/overview`} />;
  }
}

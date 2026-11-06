"use client";

import { Clock, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useRoutines } from "@/lib/api/routines";
import { lateRoutinesOf } from "@/lib/late-routines";
import { useTeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useAgentLabel } from "@/components/actor-chip";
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

/**
 * One team's settings: its rules, the plan of each business function and its routines, in the order of UX spec
 * section 5.9.
 *
 * The Team settings button of the team dashboard opens this page. The dashboard keeps the work
 * and the progress. Other pages link here with `#plan` and `#rules`. The plan itself is on its own page.
 */
export function TeamSettings({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("teams");
  const tn = useTranslations("nav");
  const { work, isPending, error, refetch } = useTeamWork(company.id);
  const routines = useRoutines(company.id);
  // The page header names the team, so an agent here is its name alone.
  const agentLabel = useAgentLabel(company.id);
  const team = work.find((candidate) => candidate.team.slug === teamSlug);

  if (isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState error={error} onRetry={refetch} />
      </PageContainer>
    );
  }
  if (!team) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <EmptyState icon={Workflow} title={t("noTeam")} description={t("noTeamDetail")} />
      </PageContainer>
    );
  }

  const teamRoutines = routines.data?.items ?? [];
  const late = lateRoutinesOf(teamRoutines, team.functions);

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name, href: teamHref(company.slug, team.team.slug) }, { label: tn("settings") }]} />

      {/* UX fixes, Task 5: the team keeps its function's name until the person renames it here. */}
      <TeamName key={team.team.id} team={team.team} />

      {/* UX spec section 5.9 block 1. The function page and the waiting card link here with `#rules`. */}
      <TeamRules functions={team.functions} />

      {/* UX spec section 5.9 block 2: the summary of each plan and a link to it. The plan page holds the plan. */}
      <TeamPlans functions={team.functions} />

      <TeamDelivery functions={team.functions} leadAgentId={team.team.leadAgentId} />

      <section className="flex flex-col gap-3">
        <SectionLabel count={teamRoutines.length}>{t("routines")}</SectionLabel>
        {late.length > 0 ? (
          <Link href={`/c/${company.slug}/routines`} className="text-[13px] text-warning-text hover:underline">
            {t("routinesMissed", { count: late.length })}
          </Link>
        ) : null}
        {teamRoutines.length === 0 ? (
          <EmptyState icon={Clock} title={t("noRoutines")} description={t("noRoutinesDetail")} />
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {teamRoutines.map((routine) => (
              <li key={routine.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-[13px] text-foreground">{routine.name}</div>
                  <div className="truncate text-[12px] text-muted-foreground">{(routine.agentId ? agentLabel({ id: routine.agentId, name: routine.agentName }) : null) ?? t("nobodyOwns")}</div>
                </div>
                <div className="shrink-0 text-[12px] text-muted-foreground">{routine.enabled ? t("routineActive") : t("routinePaused")}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* The delete plan of 2026-11-02, Task 7: the delete sits at the foot. After it, the page goes to Home. */}
      <DeleteSection kind="team" id={team.team.id} name={team.team.name} next={`/c/${company.slug}/overview`} />
    </PageContainer>
  );
}

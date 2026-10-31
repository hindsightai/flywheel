"use client";

import { CircleAlert, Clock, Send, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BusinessFunction, Case } from "@hindsight-os/shared";
import { Button, RelativeTime, SectionLabel, StatTile } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useMe } from "@/lib/api/me";
import { useRoutines } from "@/lib/api/routines";
import { useArtifacts } from "@/lib/api/artifacts";
import { lateRoutinesOf } from "@/lib/late-routines";
import { isReviewable, teamHandOvers, useTeamWork, type TeamWork } from "@/lib/team-work";
import { byWaitingTime, listsAsRows, waitingOn, waitingSince, waitsOutside } from "@/lib/traits";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useAgentLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { teamHref } from "@/components/nav-items";
import { artifactHref } from "@/components/tasks/artifact-entry";
import { CardSkeleton } from "@/components/page-skeleton";
import { DeliverableCard } from "@/components/teams/deliverable-card";
import { useDeliverableMedia } from "@/components/teams/deliverable-media";
import { FunctionCard } from "@/components/teams/function-card";
import { SetupProgress } from "@/components/teams/setup-progress";
import { TeamMission } from "@/components/teams/team-mission";
import { TeamRules } from "@/components/teams/team-rules";
import { askLabel, WaitingCard, waitingHref } from "@/components/teams/waiting-card";
import { WaitingQuestionCard } from "@/components/teams/waiting-question-card";
import { stoppedAgents, whyNothingRuns, WhyNothingRunsBar } from "@/components/teams/why-nothing-runs";
import { WorkTable } from "@/components/teams/work-table";

const WAITING_ON_THE_DASHBOARD = 4;
const PUBLISHED_ON_THE_DASHBOARD = 5;
const HANDED_ON_THE_DASHBOARD = 5;

/**
 * One team, top to bottom, as UX spec section 5.2 orders it.
 *
 * Three counts, a cause bar when something is wrong, what waits on the person, one card per business
 * function, the published work, then the routines. The function cards are the heart of the screen: four of
 * them side by side, each with different numbers and a different approver, is what makes the model legible.
 */
export function TeamDashboard({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("teams");
  // The queue's own words, so one row asks for the same thing here as it does on the queue screen.
  const tw = useTranslations("waiting");
  const { work, types, isPending, error, refetch } = useTeamWork(company.id);
  const me = useMe();
  const agents = useAgents(company.id);
  // The page header names the team, so an agent here is its name alone.
  const agentLabel = useAgentLabel(company.id);
  const routines = useRoutines(company.id);
  const media = useDeliverableMedia(company.id);
  const handed = useArtifacts(company.id, {});
  const team = work.find((candidate) => candidate.team.slug === teamSlug);

  if (isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <div className="grid gap-4 md:grid-cols-3">
          <CardSkeleton className="h-[86px]" />
          <CardSkeleton className="h-[86px]" />
          <CardSkeleton className="h-[86px]" />
        </div>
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

  const approver = me.data?.user?.displayName ?? t("you");
  const functionOf = (id: string | null) => team.functions.find((fn) => fn.id === id) ?? null;
  const waitingItems = team.waiting.flatMap((group) => group.items.map((item) => ({ item, functionName: group.businessFunctionName, fn: functionOf(group.businessFunctionId) })));
  // A function that waits on somebody outside is read longest wait first.
  const ordered = waitingItems.some((row) => waitsOutside(row.fn)) ? byWaitingTime(waitingItems, (row) => row.item.case) : waitingItems;
  // The questions the team's agents ask come first. They take their places out of the four, and the work items fill what is left.
  const questions = team.waiting.flatMap((group) => group.questions.map((question) => ({ question, functionName: group.businessFunctionName })));
  const questionsShown = questions.slice(0, WAITING_ON_THE_DASHBOARD);
  const waitingShown = ordered.slice(0, Math.max(0, WAITING_ON_THE_DASHBOARD - questionsShown.length));
  const waitingAsRows = waitingShown.some((row) => listsAsRows(row.fn));
  const questionCards = questionsShown.map((row) => <WaitingQuestionCard key={row.question.id} slug={company.slug} question={row.question} functionName={row.functionName} />);
  const publishedShown = team.published.slice(0, PUBLISHED_ON_THE_DASHBOARD);
  const handedOver = teamHandOvers(team, handed.data?.items ?? []);
  const teamRoutines = routines.data?.items ?? [];
  const late = lateRoutinesOf(teamRoutines, team.functions);
  const stopped = stoppedAgents(team, agents.data ?? []);
  const why = whyNothingRuns(company.slug, team, agents.data ?? [], routines.data?.items);
  const typeLabel = (item: Case) => (item.deliverableTypeId ? types.get(item.deliverableTypeId)?.label : null) ?? t("untyped");

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />

      <header>
        <h2 className="text-[20px] font-semibold text-foreground">{team.team.name}</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{t("teamLine", { functions: team.functions.length, agents: team.team.agentIds.length })}</p>
      </header>

      {/* Setup, one panel per function that has not started. The counts are that function's own work items. */}
      {team.functions
        .filter((fn) => fn.status === "setting_up")
        .map((fn) => (
          <SetupProgress key={fn.id} fn={fn} items={team.items.filter((item) => item.businessFunctionId === fn.id)} />
        ))}

      {/* Three counts of work items. Spec section 6.2 rule 3: no figure here is a platform's number, so nothing is added across platforms. */}
      <div className="grid gap-4 md:grid-cols-3">
        <StatTile label={t("publishedThisWeek")} value={team.publishedThisWeek.length} sub={t("publishedSub", { total: team.published.length })} icon={<Send />} />
        <StatTile label={t("waitingOnAPerson")} value={team.waitingCount} sub={t("waitingSub", { approver })} icon={<Clock />} iconBadgeClassName="bg-warning/10 text-warning" />
        <StatTile label={t("functionsRunning")} value={`${team.runningCount} of ${team.functions.length}`} sub={stopped.length > 0 ? t("functionsStopped", { count: stopped.length }) : t("functionsSub", { paused: team.pausedFunctions.length })} icon={<Workflow />} />
      </div>

      {/* One reason, and one fix. The bar for work that waits on a person is drawn only when nothing else stops the team. */}
      {why ? <WhyNothingRunsBar why={why} /> : <CauseBar slug={company.slug} team={team} />}

      <section className="flex flex-col gap-3">
        <SectionLabel
          count={team.waitingCount}
          action={
            team.waitingCount > WAITING_ON_THE_DASHBOARD ? (
              <Link href={teamHref(company.slug, team.team.slug, "waiting")} className="text-primary hover:underline">
                {t("seeAll")}
              </Link>
            ) : null
          }
        >
          {t("waitingForYou")}
        </SectionLabel>
        {team.approvedNotPublished.length > 0 ? (
          <Link href={teamHref(company.slug, team.team.slug, "board")} className="text-[13px] text-primary hover:underline">
            {t("approvedNotPublished", { count: team.approvedNotPublished.length })}
          </Link>
        ) : null}
        {waitingItems.length === 0 && questions.length === 0 ? (
          <EmptyState icon={Clock} title={t("nothingWaiting")} description={t("nothingWaitingDetail")} />
        ) : null}
        {/*
          P2: one grid for what waits, questions first, so a lone question does not hold a row to itself. A
          function with many alike work items lists them as a table, and its questions keep a grid above it.
        */}
        {questionsShown.length === 0 && waitingShown.length === 0 ? null : waitingAsRows ? (
          <>
            {questionsShown.length > 0 ? (
              <div data-testid="waiting-grid" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {questionCards}
              </div>
            ) : null}
            <WorkTable
              atLabel={t("waitingSince")}
              rows={waitingShown.map((row) => ({
                item: row.item.case,
                href: waitingHref(company.slug, row.item, isReviewable(row.item.case, types, row.fn)),
                functionName: row.functionName,
                state: askLabel(row.item, tw),
                waitingOn: waitsOutside(row.fn) ? waitingOn(row.item.case) : null,
                at: waitingSince(row.item.case),
              }))}
            />
          </>
        ) : (
          <div data-testid="waiting-grid" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {questionCards}
            {waitingShown.map((row) => (
              <WaitingCard
                key={row.item.case.id}
                slug={company.slug}
                item={row.item}
                functionName={row.functionName}
                artifact={media.of(row.item.case)}
                reviewable={isReviewable(row.item.case, types, row.fn)}
                waitingOn={waitsOutside(row.fn) ? waitingOn(row.item.case) : null}
              />
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <SectionLabel count={team.functions.length}>{t("businessFunctions")}</SectionLabel>
        {team.functions.length === 0 ? (
          <EmptyState icon={Workflow} title={t("noFunctions")} description={t("noFunctionsDetail")} />
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {team.functions.map((fn: BusinessFunction) => (
              <FunctionCard
                key={fn.id}
                slug={company.slug}
                fn={fn}
                published={team.published.filter((item: Case) => item.businessFunctionId === fn.id).length}
                waitingCount={team.waiting.filter((group) => group.businessFunctionId === fn.id).reduce((total, group) => total + group.items.length + group.questions.length + group.rules.length, 0)}
                approver={approver}
              />
            ))}
          </div>
        )}
      </section>

      {/* Absent, not empty: a team whose functions review no output was never going to fill a gallery. */}
      {team.showsGallery ? (
        <section className="flex flex-col gap-3">
          <SectionLabel
            count={team.published.length}
            action={
              <Link href={teamHref(company.slug, team.team.slug, "published")} className="text-primary hover:underline">
                {t("seeAll")}
              </Link>
            }
          >
            {t("publishedWork")}
          </SectionLabel>
          {team.published.length === 0 ? (
            <EmptyState icon={Send} title={t("nothingPublished")} description={t("nothingPublishedDetail")} />
          ) : publishedShown.some((item: Case) => listsAsRows(functionOf(item.businessFunctionId))) ? (
            <WorkTable
              atLabel={t("publishedColumn")}
              rows={publishedShown.map((item: Case) => ({
                item,
                href: `/c/${company.slug}/cases/${item.id}`,
                functionName: functionOf(item.businessFunctionId)?.name ?? null,
                state: typeLabel(item),
                waitingOn: null,
                at: item.resolvedAt ?? item.updatedAt,
              }))}
            />
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
                {publishedShown.map((item: Case) => (
                  <DeliverableCard key={item.id} slug={company.slug} item={item} fn={functionOf(item.businessFunctionId)} artifact={media.of(item)} />
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">{t("galleryNote")}</p>
            </>
          )}
        </section>
      ) : null}

      {handedOver.length > 0 ? (
        <section className="flex flex-col gap-3">
          <SectionLabel count={handedOver.length}>{t("handedOver")}</SectionLabel>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {handedOver.slice(0, HANDED_ON_THE_DASHBOARD).map((artifact) => (
              <li key={artifact.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <Link href={artifactHref(company.slug, artifact)} className="block truncate text-[13px] text-foreground hover:underline">
                    {artifact.title}
                  </Link>
                  {artifact.producedByAgentName ? <div className="truncate text-[12px] text-muted-foreground">{artifact.producedByAgentName}</div> : null}
                </div>
                <RelativeTime at={artifact.createdAt} className="shrink-0 text-[12px] text-muted-foreground" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <SectionLabel count={teamRoutines.length}>{t("routines")}</SectionLabel>
        {late.length > 0 ? (
          <Link href={`/c/${company.slug}/routines`} className="text-[13px] text-warning hover:underline">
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

      {/* UX spec section 5.9 block 1. The function page links here with `#rules`. */}
      <TeamRules functions={team.functions} />

      {/* UX spec section 5.9 block 2. */}
      <TeamMission functions={team.functions} />
    </PageContainer>
  );
}

/**
 * The cause bar: work the team cannot finish without a person, and the link to the queue.
 *
 * It names one cause. A bar that lists three things is a bar nobody reads. What stops the team outright is
 * `WhyNothingRunsBar`, drawn in its place.
 */
function CauseBar({ slug, team }: { slug: string; team: TeamWork }) {
  const t = useTranslations("teams");
  if (team.waitingCount === 0) return null;
  return (
    <div data-testid="cause-bar" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/20 bg-warning/10 p-3">
      <div className="flex min-w-0 items-start gap-2">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-foreground">{t("causeWaiting", { count: team.waitingCount })}</p>
          <p className="text-[12px] text-muted-foreground">{t("causeWaitingDetail")}</p>
        </div>
      </div>
      <Button asChild size="sm">
        <Link href={teamHref(slug, team.team.slug, "waiting")}>{t("openQueue")}</Link>
      </Button>
    </div>
  );
}

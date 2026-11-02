"use client";

import { CircleAlert, Clock, Send, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BusinessFunction, Routine, Task } from "@hindsight-os/shared";
import {
  Button,
  cn,
  RelativeTime,
  SectionLabel,
  StatTile,
} from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useMe } from "@/lib/api/me";
import { useRoutines } from "@/lib/api/routines";
import { useLiveRuns } from "@/lib/api/runs";
import { lateRoutinesOf } from "@/lib/late-routines";
import { useArtifacts } from "@/lib/api/artifacts";
import { teamHandOvers, useTeamWork, type TeamWork } from "@/lib/team-work";
import { listsAsRows } from "@/lib/traits";
import { PageContainer, PageHeader } from "@/components/app-shell";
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
import { TeamProgress } from "@/components/teams/team-progress";
import { WaitingCard, WaitingRuleCard } from "@/components/teams/waiting-card";
import {
  stoppedAgents,
  whyNothingRuns,
  WhyNothingRunsBar,
} from "@/components/teams/why-nothing-runs";
import { WorkTable } from "@/components/teams/work-table";

const WAITING_ON_THE_DASHBOARD = 4;
const PUBLISHED_ON_THE_DASHBOARD = 5;
const HANDED_ON_THE_DASHBOARD = 5;

/**
 * One team, top to bottom, as UX spec section 5.2 orders it.
 *
 * Three counts, each with one sentence, a cause bar when something is wrong, what waits on the person, one card
 * per business function, the published work, the routines, then whether the team gets better. Task 9: what the
 * team learned and the list of plan revisions are not on the dashboard. The mission and the rules are on the
 * team's settings page (`TeamSettings`). The function cards are the heart of the screen: four of them side by
 * side, each with different numbers and a different approver, is what makes the model legible.
 */
export function TeamDashboard({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("teams");
  const { work, types, isPending, error, refetch } = useTeamWork(company.id);
  const me = useMe();
  const agents = useAgents(company.id);
  const routines = useRoutines(company.id);
  const live = useLiveRuns(company.id);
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
        <EmptyState
          icon={Workflow}
          title={t("noTeam")}
          description={t("noTeamDetail")}
        />
      </PageContainer>
    );
  }

  const approver = me.data?.user?.displayName ?? t("you");
  const functionOf = (id: string | null) =>
    team.functions.find((fn) => fn.id === id) ?? null;
  // What waits on you, oldest first across every function. The rules an agent proposed count, because the tile
  // above adds them. Four of them, and the rest behind "See all". Task 9: the first one is marked as the oldest.
  const requests = team.waiting
    .flatMap((group) => [
      ...group.questions.map((request) => ({
        kind: "request" as const,
        id: request.id,
        since: request.since,
        request,
        functionName: group.businessFunctionName,
      })),
      ...group.rules.map((rule) => ({
        kind: "rule" as const,
        id: rule.id,
        since: rule.since,
        rule,
        functionName: group.businessFunctionName,
      })),
    ])
    .sort((a, b) => a.since.localeCompare(b.since));
  const toApprove = requests.filter(
    (row) => row.kind === "request" && row.request.verb === "approve",
  ).length;
  const teamRoutines = routinesOfTeam(routines.data?.items ?? [], team);
  const requestsShown = requests.slice(0, WAITING_ON_THE_DASHBOARD);
  const publishedShown = team.published.slice(0, PUBLISHED_ON_THE_DASHBOARD);
  // The dashboard never repeats itself: a document of a published task already shows under Published work.
  const publishedIds = new Set(team.published.map((item: Task) => item.id));
  const handedOver = teamHandOvers(team, handed.data?.items ?? []).filter(
    (artifact) => artifact.taskId === null || !publishedIds.has(artifact.taskId),
  );
  const stopped = stoppedAgents(team, agents.data ?? []);
  const liveAgentIds = live.data
    ? new Set(live.data.items.map((item) => item.agent.id))
    : undefined;
  const why = whyNothingRuns(
    company.slug,
    team,
    agents.data ?? [],
    routines.data?.items,
    liveAgentIds,
  );
  const typeLabel = (item: Task) =>
    (item.deliverableTypeId
      ? types.get(item.deliverableTypeId)?.label
      : null) ?? t("untyped");

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />

      <header>
        <h2 className="text-[20px] font-semibold text-foreground">
          {team.team.name}
        </h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {t("teamLine", {
            functions: team.functions.length,
            agents: team.team.agentIds.length,
          })}
        </p>
      </header>

      {/* Setup, one panel per function that has not started. The counts are that function's own tasks. */}
      {team.functions
        .filter((fn) => fn.status === "setting_up")
        .map((fn) => (
          <SetupProgress
            key={fn.id}
            fn={fn}
            items={team.items.filter(
              (item) => item.businessFunctionId === fn.id,
            )}
            context={{
              waiting: team.waitingTaskIds,
              changing: team.changingTaskIds,
            }}
          />
        ))}

      {/* Three counts of tasks. Spec section 6.2 rule 3: no figure here is a platform's number, so nothing is added across platforms. */}
      <div className="grid gap-4 md:grid-cols-3">
        <StatTile
          label={t("publishedThisWeek")}
          value={team.publishedThisWeek.length}
          sub={t("publishedSub", { total: team.published.length })}
          icon={<Send />}
        />
        <StatTile
          label={t("waitingOnAPerson")}
          value={team.waitingCount}
          sub={
            requests[0]
              ? t("waitingSub", {
                  approve: toApprove,
                  answer: requests.length - toApprove,
                  age: ageText(t, requests[0].since),
                })
              : t("waitingNone")
          }
          icon={<Clock />}
          iconBadgeClassName="bg-warning/10 text-warning"
        />
        <StatTile
          label={t("functionsRunning")}
          value={`${team.runningCount} of ${team.functions.length}`}
          sub={
            stopped.length > 0
              ? t("functionsStopped", { count: stopped.length })
              : team.pausedFunctions.length > 0
                ? t("functionsPaused", { count: team.pausedFunctions.length })
                : team.runningCount < team.functions.length
                  ? t("functionsNotYet", {
                      count: team.functions.length - team.runningCount,
                    })
                  : t("functionsSub")
          }
          icon={<Workflow />}
        />
      </div>

      {/* One reason, and one fix. The bar for work that waits on a person is drawn only when nothing else stops the team. */}
      {why ? (
        <WhyNothingRunsBar why={why} />
      ) : (
        <CauseBar slug={company.slug} team={team} />
      )}

      {/* Task 9: no block when nothing waits. The tile above says so. */}
      {requestsShown.length === 0 ? null : (
        <section className="flex flex-col gap-3">
          <SectionLabel
            count={team.waitingCount}
            action={
              team.waitingCount > WAITING_ON_THE_DASHBOARD ? (
                <Link
                  href={teamHref(company.slug, team.team.slug, "waiting")}
                  className="text-primary hover:underline"
                >
                  {t("seeAll")}
                </Link>
              ) : null
            }
          >
            {t("waitingForYou")}
          </SectionLabel>
          <div
            data-testid="waiting-grid"
            className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
          >
            {requestsShown.map((row, index) =>
              row.kind === "request" ? (
                <WaitingCard
                  key={`request-${row.id}`}
                  slug={company.slug}
                  request={row.request}
                  functionName={row.functionName}
                  short
                  oldest={index === 0 && requests.length > 1}
                />
              ) : (
                <WaitingRuleCard
                  key={`rule-${row.id}`}
                  slug={company.slug}
                  rule={row.rule}
                  functionName={row.functionName}
                  short
                  oldest={index === 0 && requests.length > 1}
                />
              ),
            )}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <SectionLabel count={team.functions.length}>
          {t("businessFunctions")}
        </SectionLabel>
        {team.functions.length === 0 ? (
          <EmptyState
            icon={Workflow}
            title={t("noFunctions")}
            description={t("noFunctionsDetail")}
          />
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {team.functions.map((fn: BusinessFunction) => (
              <FunctionCard
                key={fn.id}
                slug={company.slug}
                fn={fn}
                published={
                  team.published.filter(
                    (item: Task) => item.businessFunctionId === fn.id,
                  ).length
                }
                waitingCount={team.waiting
                  .filter((group) => group.businessFunctionId === fn.id)
                  .reduce(
                    (total, group) =>
                      total + group.questions.length + group.rules.length,
                    0,
                  )}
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
              <Link
                href={teamHref(company.slug, team.team.slug, "published")}
                className="text-primary hover:underline"
              >
                {t("seeAll")}
              </Link>
            }
          >
            {t("publishedWork")}
          </SectionLabel>
          {team.published.length === 0 ? (
            <EmptyState
              icon={Send}
              title={t("nothingPublished")}
              description={t("nothingPublishedDetail")}
            />
          ) : publishedShown.some((item: Task) =>
              listsAsRows(functionOf(item.businessFunctionId)),
            ) ? (
            <WorkTable
              atLabel={t("publishedColumn")}
              rows={publishedShown.map((item: Task) => ({
                item,
                href: `/c/${company.slug}/tasks/${item.identifier}`,
                functionName: functionOf(item.businessFunctionId)?.name ?? null,
                state: typeLabel(item),
                waitingOn: null,
                at: item.completedAt ?? item.updatedAt,
              }))}
            />
          ) : (
            // Task 9: no note about platforms. It explains the data model.
            <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
              {publishedShown.map((item: Task) => (
                <DeliverableCard
                  key={item.id}
                  slug={company.slug}
                  item={item}
                  fn={functionOf(item.businessFunctionId)}
                  artifact={media.of(item)}
                />
              ))}
            </div>
          )}
        </section>
      ) : null}

      {handedOver.length > 0 ? (
        <section className="flex flex-col gap-3">
          <SectionLabel count={handedOver.length}>
            {t("handedOver")}
          </SectionLabel>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {handedOver.slice(0, HANDED_ON_THE_DASHBOARD).map((artifact) => (
              <li
                key={artifact.id}
                className="flex items-center justify-between gap-3 px-4 py-2.5"
              >
                <div className="min-w-0">
                  <Link
                    href={artifactHref(company.slug, artifact)}
                    className="block truncate text-[13px] text-foreground hover:underline"
                  >
                    {artifact.title}
                  </Link>
                  {artifact.producedByAgentName ? (
                    <div className="truncate text-[12px] text-muted-foreground">
                      {artifact.producedByAgentName}
                    </div>
                  ) : null}
                </div>
                <RelativeTime
                  at={artifact.createdAt}
                  className="shrink-0 text-[12px] text-muted-foreground"
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* UX spec section 5.2 block 6. */}
      <TeamRoutines
        slug={company.slug}
        routines={teamRoutines}
        late={lateRoutinesOf(teamRoutines, team.functions).length}
      />

      {/* UX spec section 5.9 block 3. */}
      <TeamProgress functions={team.functions} />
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
    <div
      data-testid="cause-bar"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/20 bg-warning/10 p-3"
    >
      <div className="flex min-w-0 items-start gap-2">
        <CircleAlert
          className="mt-0.5 size-4 shrink-0 text-warning"
          aria-hidden
        />
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-foreground">
            {t("causeWaiting", { count: team.waitingCount })}
          </p>
          <p className="text-[12px] text-muted-foreground">
            {t("causeWaitingDetail")}
          </p>
        </div>
      </div>
      <Button asChild size="sm">
        <Link href={teamHref(slug, team.team.slug, "waiting")}>
          {t("openQueue")}
        </Link>
      </Button>
    </div>
  );
}

/** How long a request has waited, in its largest whole unit: "9 days", "3 hours" or "12 minutes". */
function ageText(
  t: ReturnType<typeof useTranslations<"teams">>,
  since: string,
): string {
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - new Date(since).getTime()) / 60_000),
  );
  if (minutes >= 24 * 60)
    return t("ageDays", { count: Math.floor(minutes / (24 * 60)) });
  if (minutes >= 60) return t("ageHours", { count: Math.floor(minutes / 60) });
  return t("ageMinutes", { count: minutes });
}

/** The routines of the team: those of its functions, and those its own agents own outside a function. */
function routinesOfTeam(
  routines: readonly Routine[],
  team: TeamWork,
): Routine[] {
  const functionIds = new Set(team.functions.map((fn) => fn.id));
  const agentIds = new Set(team.team.agentIds);
  return routines.filter((routine) =>
    routine.businessFunctionId === null
      ? routine.agentId !== null && agentIds.has(routine.agentId)
      : functionIds.has(routine.businessFunctionId),
  );
}

/**
 * UX spec section 5.2 block 6: the team's routines, as the mock draws them.
 *
 * One row per routine: its name, what it is for, and how its last run went. The routines page holds the switch
 * and Run now. A team with no routine draws no block.
 */
function TeamRoutines({
  slug,
  routines,
  late,
}: {
  slug: string;
  routines: readonly Routine[];
  late: number;
}) {
  const t = useTranslations("teams");
  const tr = useTranslations("routines");
  if (routines.length === 0) return null;
  return (
    <section data-testid="team-routines" className="flex flex-col gap-3">
      <SectionLabel
        count={routines.length}
        action={
          late > 0 ? (
            <Link
              href={`/c/${slug}/routines`}
              className="text-warning hover:underline"
            >
              {t("routinesMissed", { count: late })}
            </Link>
          ) : null
        }
      >
        {t("routines")}
      </SectionLabel>
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {routines.map((routine) => (
          <li
            key={routine.id}
            className="flex items-center justify-between gap-3 px-4 py-2.5"
          >
            <div className="min-w-0">
              <Link
                href={`/c/${slug}/routines/${routine.id}`}
                className={cn(
                  "block truncate text-[13px] font-medium text-foreground hover:underline",
                  !routine.enabled && "text-muted-foreground",
                )}
              >
                {routine.name}
              </Link>
              {routine.description ? (
                <div className="truncate text-[12px] text-muted-foreground">
                  {routine.description}
                </div>
              ) : null}
            </div>
            <div className="shrink-0 text-right text-[12px] text-muted-foreground">
              <div className={cn(routine.late && "font-medium text-warning")}>
                {routine.late
                  ? tr("late")
                  : routine.enabled
                    ? t("routineActive")
                    : t("routinePaused")}
              </div>
              <div>
                {routine.lastRun ? (
                  <>
                    {tr(`outcome.${routine.lastRun.outcome}`)} ·{" "}
                    <RelativeTime at={routine.lastRun.createdAt} />
                  </>
                ) : (
                  tr("neverRan")
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

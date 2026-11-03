"use client";

import { ArrowRight, Check, Clock, FilePlus, Loader, Send, Settings, Sparkles, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent, BusinessFunction, Routine, Task, WaitingQuestion, WaitingRule } from "@hindsight-os/shared";
import {
  Button,
  cn,
  RelativeTime,
  SectionLabel,
} from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useMe } from "@/lib/api/me";
import { useRoutines } from "@/lib/api/routines";
import { useLiveRuns } from "@/lib/api/runs";
import { lateRoutinesOf } from "@/lib/late-routines";
import { useArtifacts } from "@/lib/api/artifacts";
import { isDeliverable, teamHandOvers, useTeamWork, type TeamWork } from "@/lib/team-work";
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
import { waitingHref } from "@/components/teams/waiting-card";
import {
  stoppedAgents,
  whyNothingRuns,
  WhyNothingRunsBar,
} from "@/components/teams/why-nothing-runs";
import { WorkTable } from "@/components/teams/work-table";

const PUBLISHED_ON_THE_DASHBOARD = 3;
const ACTIVITY_ON_THE_DASHBOARD = 5;
const HANDED_ON_THE_DASHBOARD = 5;

/**
 * One team, top to bottom, as UX spec section 5.2 orders it.
 *
 * The guide of 2026-11-02 sets the layout: three counts, each with one sentence; the one thing to do next, or the
 * cause when something is wrong; one card per business function beside what the team did last; the published
 * work; the routines; then whether the team gets better, only when there is a line to draw. Task 9: what the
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
    liveAgentIds,
  );
  const typeLabel = (item: Task) =>
    (item.deliverableTypeId
      ? types.get(item.deliverableTypeId)?.label
      : null) ?? t("untyped");

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        crumbs={[{ label: team.team.name }]}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href={teamHref(company.slug, team.team.slug, "settings")}>
              <Settings className="size-4" aria-hidden />
              {t("settingsButton")}
            </Link>
          </Button>
        }
      />

      <header>
        <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
          <span
            className={cn(
              "inline-block size-1.5 rounded-full",
              why ? "bg-danger" : team.runningCount > 0 ? "bg-success" : "bg-muted-foreground",
            )}
            aria-hidden
          />
          {t("teamLine", {
            functions: team.functions.length,
            agents: team.team.agentIds.length,
          })}
        </div>
        <h2 className="mt-2 text-[28px] font-semibold leading-tight tracking-[-0.02em] text-foreground">
          {team.team.name}
        </h2>
        <TeamAgents slug={company.slug} team={team} agents={agents.data ?? []} working={liveAgentIds} />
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
        <CountTile
          label={t("publishedThisWeek")}
          value={team.publishedThisWeek.length}
          sub={t("publishedSub", { total: team.published.length })}
          icon={<Send />}
        />
        <CountTile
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
          iconClassName="bg-warning/10 text-warning"
        />
        <CountTile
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

      {/* One cause when something stops the team. Otherwise the one thing to do next, which is the request that waited longest.
          A team that finished its work draws no bar: nothing is wrong, and nothing waits on the person. */}
      {why ? (
        <WhyNothingRunsBar why={why} />
      ) : requests[0] ? (
        <NextAction
          slug={company.slug}
          teamSlug={team.team.slug}
          row={requests[0]}
          more={team.waitingCount - 1}
        />
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className="flex min-w-0 flex-col gap-3">
          {team.functions.length > 1 ? (
            <SectionLabel count={team.functions.length}>
              {t("businessFunctions")}
            </SectionLabel>
          ) : null}
          {team.functions.length === 0 ? (
            <EmptyState
              icon={Workflow}
              title={t("noFunctions")}
              description={t("noFunctionsDetail")}
            />
          ) : (
            team.functions.map((fn: BusinessFunction) => (
              <FunctionCard
                key={fn.id}
                slug={company.slug}
                fn={fn}
                published={
                  team.published.filter(
                    (item: Task) => item.businessFunctionId === fn.id,
                  ).length
                }
                filed={
                  team.items.filter(
                    (item: Task) =>
                      item.businessFunctionId === fn.id &&
                      item.status !== "cancelled" &&
                      isDeliverable(item, types),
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
            ))
          )}
        </section>
        <RecentActivity
          slug={company.slug}
          teamSlug={team.team.slug}
          team={team}
          isPublished={(item) => publishedIds.has(item.id)}
          agents={agents.data ?? []}
        />
      </div>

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
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {publishedShown.map((item: Task, index) => (
                <DeliverableCard
                  key={item.id}
                  slug={company.slug}
                  item={item}
                  fn={functionOf(item.businessFunctionId)}
                  artifact={media.of(item)}
                  agentName={agentNameOf(agents.data ?? [], item)}
                  typeLabel={typeLabel(item)}
                  index={index}
                  wide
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

/** One count, as the guide draws it: the icon, the name, the number, and one sentence that says what it means. */
function CountTile({
  label,
  value,
  sub,
  icon,
  iconClassName,
}: {
  label: string;
  value: number | string;
  sub: string;
  icon: React.ReactNode;
  iconClassName?: string;
}) {
  return (
    <div className="flex items-start gap-4 rounded-xl border border-border bg-card p-5">
      <span
        className={cn(
          "flex size-11 shrink-0 items-center justify-center rounded-[12px] [&_svg]:size-[18px]",
          iconClassName ?? "bg-primary/10 text-primary",
        )}
      >
        {icon}
      </span>
      <div className="min-w-0">
        <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
          {label}
        </div>
        <div className="mt-1 text-[28px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-foreground">
          {value}
        </div>
        <div className="mt-2 text-[12px] text-muted-foreground">{sub}</div>
      </div>
    </div>
  );
}

type WaitingRow =
  | { kind: "request"; id: string; since: string; request: WaitingQuestion; functionName: string | null }
  | { kind: "rule"; id: string; since: string; rule: WaitingRule; functionName: string | null };

/**
 * The one thing to do next: the request that waited longest. The queue holds the rest.
 *
 * It replaces the grid of requests. Four cards side by side asked the person to choose. This names one.
 */
function NextAction({
  slug,
  teamSlug,
  row,
  more,
}: {
  slug: string;
  teamSlug: string;
  row: WaitingRow;
  more: number;
}) {
  const t = useTranslations("teams");
  const age = ageText(t, row.since);
  const title = row.kind === "request" ? row.request.taskTitle : row.rule.text;
  const sub =
    row.kind === "rule"
      ? row.rule.agentName
        ? t("nextRuleSub", { agent: row.rule.agentName, age })
        : t("nextRuleSubNoAgent", { age })
      : row.functionName
        ? t("nextSub", { fn: row.functionName, age })
        : t("nextSubNoFunction", { age });
  const href =
    row.kind === "request"
      ? waitingHref(slug, row.request)
      : row.rule.teamSlug
        ? `/c/${slug}/teams/${row.rule.teamSlug}/settings#rules`
        : `/c/${slug}/teams`;
  const action =
    row.kind === "rule"
      ? t("nextDecide")
      : row.request.verb === "approve"
        ? t("nextReview")
        : t("nextAnswer");
  return (
    <div
      data-testid="next-action"
      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-primary/20 bg-primary/5 p-4"
    >
      <div className="flex min-w-0 items-center gap-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-primary text-primary-foreground [&_svg]:size-[18px]">
          <Sparkles aria-hidden />
        </span>
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-primary">
            {t("nextAction")}
          </div>
          <p className="mt-0.5 truncate text-[15px] font-medium text-foreground">
            {title}
          </p>
          <p className="text-[12px] text-muted-foreground">{sub}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-4">
        {more > 0 ? (
          <Link
            href={teamHref(slug, teamSlug, "waiting")}
            className="text-[12px] text-primary hover:underline"
          >
            {t("nextMore", { count: more })}
          </Link>
        ) : null}
        <Button asChild>
          <Link href={href}>
            {action}
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      </div>
    </div>
  );
}

/** The name of the agent a task is assigned to. Null for a task no agent holds. */
function agentNameOf(agents: readonly Agent[], item: Task): string | null {
  if (item.assignee?.kind !== "agent") return null;
  return agents.find((candidate) => candidate.id === item.assignee!.id)?.name ?? null;
}

/**
 * What the team did last: one row per task, at its latest step, newest first.
 *
 * A done task says Published or Finished at its finish time. A task an agent works says In progress at its last
 * change. Any other open task says Filed at the time it was made. A cancelled task is left out.
 */
function RecentActivity({
  slug,
  teamSlug,
  team,
  isPublished,
  agents,
}: {
  slug: string;
  teamSlug: string;
  team: TeamWork;
  isPublished: (item: Task) => boolean;
  agents: readonly Agent[];
}) {
  const t = useTranslations("teams");
  const rows = team.items
    .filter((item) => item.status !== "cancelled")
    .map((item) => {
      if (item.status === "done")
        return isPublished(item)
          ? { item, kind: "published" as const, at: item.completedAt ?? item.updatedAt }
          : { item, kind: "finished" as const, at: item.completedAt ?? item.updatedAt };
      if (item.status === "in_progress" || item.status === "in_review")
        return { item, kind: "working" as const, at: item.updatedAt };
      return { item, kind: "filed" as const, at: item.createdAt };
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, ACTIVITY_ON_THE_DASHBOARD);
  const label = {
    published: t("activityPublished"),
    finished: t("activityFinished"),
    working: t("activityWorking"),
    filed: t("activityFiled"),
  };
  const icon = {
    published: <Send aria-hidden />,
    finished: <Check aria-hidden />,
    working: <Loader aria-hidden />,
    filed: <FilePlus aria-hidden />,
  };
  const tone = {
    published: "bg-primary/10 text-primary",
    finished: "bg-success/10 text-success",
    working: "bg-warning/10 text-warning",
    filed: "bg-muted text-muted-foreground",
  };
  return (
    <section
      data-testid="recent-activity"
      className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-5"
    >
      <h3 className="text-[15px] font-semibold text-foreground">
        {t("recentActivity")}
      </h3>
      {rows.length === 0 ? null : (
        <ol className="flex flex-col gap-4">
          {rows.map((row) => {
            const agent = agentNameOf(agents, row.item);
            return (
              <li key={row.item.id} className="flex items-start gap-3">
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-[14px]",
                    tone[row.kind],
                  )}
                >
                  {icon[row.kind]}
                </span>
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/c/${slug}/tasks/${row.item.identifier}`}
                    className="block truncate text-[13px] font-medium text-foreground hover:underline"
                  >
                    {row.item.title}
                  </Link>
                  <div className="truncate text-[12px] text-muted-foreground">
                    {agent ? `${label[row.kind]} · ${agent}` : label[row.kind]}
                  </div>
                </div>
                <RelativeTime
                  at={row.at}
                  className="shrink-0 text-[11px] text-muted-foreground"
                />
              </li>
            );
          })}
        </ol>
      )}
      <Link
        href={teamHref(slug, teamSlug, "board")}
        className="mt-auto text-[12px] font-medium text-primary hover:underline"
      >
        {t("openBoard")}
      </Link>
    </section>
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

/**
 * The team's agents, one link each, under the team's name. A dot shows beside an agent while it has a running
 * run. A retired agent does no work, so it gets no link. The agent opens inside the team.
 */
function TeamAgents({ slug, team, agents, working }: { slug: string; team: TeamWork; agents: readonly Agent[]; working: ReadonlySet<string> | undefined }) {
  const t = useTranslations("teams");
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const members = team.team.agentIds.map((id) => byId.get(id)).filter((agent): agent is Agent => agent !== undefined && agent.status !== "retired");
  if (members.length === 0) return null;
  return (
    <div data-testid="team-agents" className="mt-3 flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("agentsLabel")}</span>
      {members.map((agent) => {
        const runs = working?.has(agent.id) ?? false;
        return (
          <Link
            key={agent.id}
            href={teamHref(slug, team.team.slug, `agents/${agent.id}/overview`)}
            aria-label={runs ? t("agentWorking", { name: agent.name }) : agent.name}
            className="flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-[12px] text-foreground transition-colors hover:border-foreground/30"
          >
            {runs ? <span aria-hidden className="size-1.5 rounded-full bg-success" /> : null}
            {agent.name}
          </Link>
        );
      })}
    </div>
  );
}

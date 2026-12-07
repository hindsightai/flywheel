"use client";

import { ArrowRight, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent, Artifact, BusinessFunction } from "@hindsight-os/shared";
import { Button, cn, RelativeTime, SectionLabel, Skeleton } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { toast } from "sonner";
import { useRetryTeamPlanLimit } from "@/lib/api/teams";
import { useAgents } from "@/lib/api/agents";
import { usePipelines } from "@/lib/api/pipelines";
import { useLiveRuns } from "@/lib/api/runs";
import { useOverview } from "@/lib/api/overview";
import { useWorkProducts } from "@/lib/api/work-products";
import { useArtifacts } from "@/lib/api/artifacts";
import { formatDay } from "@/lib/format";
import { isPublishedWork, nextScheduledTask, teamHandOvers, useTeamWork, type TeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader, READING_COLUMN } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { companyHref, teamHref } from "@/components/nav-items";
import { artifactHref } from "@/components/tasks/artifact-entry";
import { SetupProgress } from "@/components/teams/setup-progress";
import { TeamProgress } from "@/components/teams/team-progress";
import { TeamOutcome } from "@/components/teams/team-outcome";
import { DecisionsFromResults } from "@/components/teams/decisions-from-results";
import { NextAction, waitingRows } from "@/components/teams/next-action";
import { teamIsWorking } from "@/components/shell/rail-switcher";
import { claudePlanWait, whyNothingRuns, WhyNothingRunsBar } from "@/components/teams/why-nothing-runs";
import { inProgressOrder, workTabs } from "@/components/teams/work-board";
import { WeekOfFunction } from "@/components/teams/team-week";
import { TeamDeliverables } from "@/components/teams/team-deliverables";
import { workProductPath } from "@/components/work-products/part-of-chip";

/** The most published work products and hand-overs one function lists. The published work page lists every one. */
const LISTED = 3;
/** The most work products one list reads. The server caps one list at 500. */
const WORK_LIMIT = 500;

const COLUMN = cn(READING_COLUMN, "gap-8");
/** A team that makes videos or pictures shows them in a grid, which needs the width. */
const WIDE_COLUMN = "mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-8";

export function TeamDashboard({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("teams");
  const { work, isPending, error, refetch } = useTeamWork(company.id);
  const retryPlan = useRetryTeamPlanLimit(company.id);
  const agents = useAgents(company.id);
  const live = useLiveRuns(company.id);
  const handed = useArtifacts(company.id, {});
  const pipelines = usePipelines(company.id);
  // The main measure of each team, by the rule the organization overview uses: the first measure of its first function.
  const overview = useOverview(company.id);
  const team = work.find((candidate) => candidate.team.slug === teamSlug);
  const teamId = team?.team.id;
  const openWork = useWorkProducts(company.id, { teamId, open: true, limit: WORK_LIMIT }, teamId !== undefined);
  const finishedWork = useWorkProducts(company.id, { teamId, open: false, limit: WORK_LIMIT }, teamId !== undefined);

  if (isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <div data-testid="team-skeleton" className={COLUMN}>
          <Skeleton className="h-5 w-72" />
          <Skeleton className="h-20 w-full rounded-xl" />
          <div className="flex flex-col gap-3">
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-72 w-full rounded-lg" />
          </div>
          <div className="flex flex-col gap-3">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-20 w-full rounded-lg" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </div>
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

  // What waits on you, oldest first across every function. The rules an agent proposed count too.
  const requests = waitingRows(team.waiting);
  const inFlight = openWork.data?.items ?? [];
  const finished = finishedWork.data?.items ?? [];
  const allWork = [...inFlight, ...finished];
  const now = Date.now();
  // What went out, newest first. Only a work product of a deliverable type counts as published work.
  const published = finished.filter(isPublishedWork).sort((a, b) => Date.parse(b.sentOutAt!) - Date.parse(a.sentOutAt!));
  const publishedIds = new Set(published.map((item) => item.id));
  // The work product of each task. A request on a step of a work product opens the work product page.
  const workProductOf = new Map(team.items.flatMap((item) => (item.workProduct ? [[item.id, item.workProduct] as const] : [])));
  // An artifact names its work product, or its task does. A plan task of the function can hand over a work product's document.
  const workProductIdOf = (artifact: Artifact): string | null => artifact.workProductId ?? (artifact.taskId ? (workProductOf.get(artifact.taskId)?.id ?? null) : null);
  // The dashboard never repeats itself: a document of published work shows once, as that published work. The
  // hand-overs wait for the published work, so a published document never shows for a moment and then goes.
  const handedOver = (finishedWork.data ? teamHandOvers(team, handed.data?.items ?? []) : []).filter((artifact) => {
    const id = workProductIdOf(artifact);
    return id === null || !publishedIds.has(id);
  });
  // The function a hand-over belongs to: its work product's function, else its task's. Null when neither says.
  const functionIdOf = (artifact: Artifact): string | null => {
    const workProductId = workProductIdOf(artifact);
    const fromWork = workProductId ? allWork.find((item) => item.id === workProductId)?.function.id : undefined;
    if (fromWork) return fromWork;
    return team.items.find((item) => item.id === artifact.taskId)?.businessFunctionId ?? null;
  };
  // A team whose work names a video or a picture sees its work playing on the dashboard. Each card plays the file its
  // newest version names (MYORGA-818). A team whose function delivers a video or a picture gets that dashboard from
  // its first day, before its first video exists (2 Dec 2026).
  const showsMedia =
    allWork.some((item) => item.preview?.mediaArtifactId) ||
    team.functions.some((fn) => fn.deliverableTypes.some((type) => type.isDeliverable && type.deliverableMedia !== null));
  const tabs = workTabs(team.functions, pipelines.data?.items ?? [], allWork);
  const inProgress = inProgressOrder(inFlight);
  const workHref = teamHref(company.slug, team.team.slug, "work");
  const liveAgentIds = live.data ? new Set(live.data.items.map((item) => item.agent.id)) : undefined;
  // The agents that run now. The rail reads the same set, so the dot, the agent chips and the rail agree.
  const running = new Set((live.data?.items ?? []).filter((item) => item.run.status === "running").map((item) => item.agent.id));
  const state: TeamState = teamIsWorking(team, running) ? "working" : team.waitingCount > 0 ? "waiting" : "idle";
  const mainMeasure = overview.data?.teams.find((row) => row.id === team.team.id)?.mainMeasure ?? null;
  const why = whyNothingRuns(company.slug, team, agents.data ?? [], liveAgentIds);
  const quota = team.items.map(task => claudePlanWait(task, agents.data ?? [], now)).filter(wait => wait !== null)
    .sort((a, b) => (a.retry ?? a.reset!) - (b.retry ?? b.reset!))[0];
  const quotaTime = (at: number) => new Intl.DateTimeFormat(undefined, {
    weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(at);
  const single = team.functions.length === 1 ? team.functions[0]! : null;
  // PRD 4.4: work on the schedule and none in progress. The line tells a quiet team from a stalled one.
  const nextTask = nextScheduledTask(team.items);
  const unplaced = handedOver.filter((artifact) => {
    const id = functionIdOf(artifact);
    return single === null && (id === null || !team.functions.some((fn) => fn.id === id));
  });

  const prioritizeAttention = Boolean(why || quota || inFlight.some(item => item.flags.waitingOnYou));
  const liveTask = !inFlight.length && openWork.data && live.data?.items.find(item =>
    item.run.status === "running" && item.task && team.team.agentIds.includes(item.agent.id)
  );
  const attention = why && !(quota && (why.key === "capacity" || why.key === "stalled")) ? (
    <WhyNothingRunsBar why={why} />
  ) : requests[0] ? (
    <NextAction
      slug={company.slug}
      moreHref={teamHref(company.slug, team.team.slug, "waiting")}
      row={requests[0]}
      workProduct={requests[0].kind === "request" ? (workProductOf.get(requests[0].request.taskId) ?? null) : null}
      more={team.waitingCount - 1}
    />
  ) : quota ? null : (
    <p data-testid="nothing-waits" className="text-sm text-muted-foreground">{t("nothingWaiting")}</p>
  );

  return (
    <PageContainer>
      {/* Team settings is a row of the rail on every team page, so the header does not repeat it. */}
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />

      <div className={showsMedia ? WIDE_COLUMN : COLUMN}>
        {/* The breadcrumb names the team, so the body does not repeat its name. DESIGN.md, the vocabulary, rule 3. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {/* The band under this row says what waits on you, so the row says it only when the band does not show. */}
          {state === "waiting" && !why && requests[0] ? null : <TeamStateLine state={state} />}
          {team.team.agentIds.length > 0 && (
            <details className="text-xs text-muted-foreground lg:hidden">
              <summary className="cursor-pointer">{t("agentsLabel")}</summary>
              <TeamAgents slug={company.slug} team={team} agents={agents.data ?? []} working={running} />
            </details>
          )}
          {nextTask?.startsAt && (
            <p className="text-sm text-muted-foreground">
              <span data-testid="next-work-starts">{t("nextWorkStarts", { day: formatDay(nextTask.startsAt) })}</span>{" "}
              <Link className="text-info-text hover:underline" href={companyHref(company.slug, `tasks/${nextTask.identifier}`)}>{nextTask.title}</Link>
            </p>
          )}
        </div>

        {quota && <div role="status" className="rounded-lg border border-border bg-card px-5 py-4">
          <p className="font-medium">{t(quota.weekly ? "claudeWeeklyLimit" : "claudePlanLimit")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {quota.reset && t("claudeReset", { time: quotaTime(quota.reset) })}{" "}
            {quota.retry && (quota.retry === quota.reset ? t("claudeRetryThen") : t("claudeRetry", { time: quotaTime(quota.retry) }))}
          </p>
          <Button className="mt-3" size="sm" variant="outline" disabled={retryPlan.isPending}
            onClick={() => retryPlan.mutate(team.team.id, { onSuccess: () => toast.success(t("planRetryRequested")) })}>
            {t("planRetryNow")}
          </Button>
        </div>}

        {/* Setup, one panel per function that has not started. The counts are that function's own tasks. */}
        {team.functions
          .filter((fn) => fn.status === "setting_up")
          .map((fn) => (
            <SetupProgress
              key={fn.id}
              fn={fn}
              items={team.items.filter((item) => item.businessFunctionId === fn.id)}
              context={{ waiting: team.waitingTaskIds, changing: team.changingTaskIds }}
            />
          ))}

        {showsMedia ? (
          <>
            {attention}
            {/* 2026-11-19: on a team that makes videos, the owner wants the videos and the numbers, and none of the
                text about them. Each active goal is a line on its measure's chart. The north star, the hypotheses
                and the decisions are on the function page. */}
            <TeamProgress workProducts={allWork} functions={team.functions} main={mainMeasure} goalLines />
            <TeamDeliverables slug={company.slug} companyId={company.id} items={allWork} allHref={teamHref(company.slug, team.team.slug, "published")} />
          </>
        ) : (
          <>
          {prioritizeAttention && attention}
          {/* Block 3. Is the team delivering what the plan promised this week? One sentence and a row of cards per function. */}
          <section data-testid="team-work" aria-labelledby="team-work-title" className="flex min-w-0 flex-col gap-3">
            <SectionLabel id="team-work-title">{t("thisWeek")}</SectionLabel>
            {liveTask && liveTask.task && (
              <p className="text-sm">
                <span className="font-medium">{liveTask.agent.name}</span>{" · "}
                <Link className="text-info-text hover:underline" href={companyHref(company.slug, `tasks/${liveTask.task.identifier}`)}>
                  {liveTask.task.title}
                </Link>
              </p>
            )}
            {team.functions.length === 0 ? (
              <EmptyState icon={Workflow} title={t("noFunctions")} description={t("noFunctionsDetail")} />
            ) : (
              <div className="flex min-w-0 flex-col gap-6">
                {team.functions.map((fn: BusinessFunction) => (
                  <WeekOfFunction
                    key={fn.id}
                    slug={company.slug}
                    fn={fn}
                    several={single === null}
                    now={now}
                    published={published.filter((item) => item.function.id === fn.id)}
                    inProgress={inProgress.filter((item) => item.function.id === fn.id)}
                    handed={handedOver.filter((artifact) => single !== null || functionIdOf(artifact) === fn.id)}
                    tabs={tabs.filter((tab) => tab.fn.id === fn.id)}
                    hrefOf={(artifact) => handOverHref(company.slug, artifact, workProductIdOf(artifact))}
                    inProgressHref={workHref}
                    publishedHref={teamHref(company.slug, team.team.slug, "published")}
                  />
                ))}
              </div>
            )}
            {unplaced.length > 0 ? (
              <ul data-testid="handed-list" className="flex flex-col">
                {unplaced.slice(0, LISTED).map((artifact) => (
                  <li key={artifact.id} className="flex min-w-0 items-baseline gap-3 py-2">
                    <span className="w-24 shrink-0 text-[12px] text-muted-foreground">{t("handedOver")}</span>
                    <Link href={handOverHref(company.slug, artifact, workProductIdOf(artifact))} title={artifact.title} className="min-w-0 flex-1 truncate text-[13px] text-foreground hover:underline">
                      {artifact.title}
                    </Link>
                    <RelativeTime at={artifact.createdAt} ago className="shrink-0 text-[12px] text-muted-foreground" />
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
          {!prioritizeAttention && attention}
          <TeamProgress workProducts={allWork} functions={team.functions} main={mainMeasure} homeSummary />
          {team.functions.length > 0 && (
            <details className="border-t border-border pt-3">
              <summary className="cursor-pointer text-sm font-medium text-muted-foreground">{t("strategyDetails")}</summary>
              <div className="mt-4 flex flex-col gap-5">
                <TeamOutcome functions={team.functions} settingsHref={teamHref(company.slug, team.team.slug, "settings/functions")} />
                <DecisionsFromResults functions={team.functions} />
              </div>
            </details>
          )}
          </>
        )}

        {!showsMedia && why?.key !== "capacity" && why?.key !== "stalled" && team.team.leadAgentId && (
          <Link className="self-start text-sm font-medium text-info-text hover:underline"
            href={companyHref(company.slug, `inbox?${new URLSearchParams({ team: team.team.slug, item: "compose", updateFrom: team.team.leadAgentId })}`)}>
            {t("messageTeamLead")}
          </Link>
        )}
        {/* Block 4. Runs and every other event are in the audit log. */}
        <Link href={companyHref(company.slug, "audit")} className="flex items-center gap-1 self-start text-[12px] font-medium text-muted-foreground hover:text-foreground hover:underline">
          {t("allActivity")}
          <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      </div>
    </PageContainer>
  );
}

/** Where a hand-over on the dashboard opens: the page of its work product when it has one, else the task. */
const handOverHref = (slug: string, artifact: Artifact, workProductId: string | null): string =>
  workProductId ? workProductPath(slug, workProductId) : artifactHref(slug, artifact);

/** What the team does now. The rail's dot follows the same rule: green only while an agent of the team runs. */
type TeamState = "working" | "waiting" | "idle";

/** The team's state in a word, with a dot that repeats it. The words are on the screen, so the dot is decoration. */
function TeamStateLine({ state }: { state: TeamState }) {
  const t = useTranslations("teams");
  return (
    <p data-testid="team-state" data-state={state} className="flex items-center gap-2 text-[12px] font-medium text-foreground">
      <span aria-hidden className={cn("inline-block size-2 rounded-full", state === "working" ? "bg-success" : state === "waiting" ? "bg-warning" : "bg-muted-foreground")} />
      <span className={cn(state === "waiting" && "text-warning-text")}>{t(`state.${state}`)}</span>
    </p>
  );
}

/**
 * The team's agents, one link each, under the team's name. A dot shows beside an agent while it has a running
 * run. A retired agent does no work, so it gets no link. The agent opens inside the team.
 */
function TeamAgents({ slug, team, agents, working }: { slug: string; team: TeamWork; agents: readonly Agent[]; working: ReadonlySet<string> | undefined }) {
  const t = useTranslations("teams");
  const ta = useTranslations("agents");
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const members = team.team.agentIds.map((id) => byId.get(id)).filter((agent): agent is Agent => agent !== undefined && agent.status !== "retired");
  if (members.length === 0) return null;
  return (
    <div data-testid="team-agents" className="flex flex-wrap items-center gap-2">

      {members.map((agent) => {
        const runs = working?.has(agent.id) ?? false;
        const lead = agent.id === team.team.leadAgentId;
        const name = lead ? ta("leadName", { name: agent.name }) : agent.name;
        return (
          <Link
            key={agent.id}
            href={teamHref(slug, team.team.slug, `agents/${agent.id}/overview`)}
            aria-label={runs ? t("agentWorking", { name }) : name}
            className="flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-[12px] text-foreground transition-colors hover:border-foreground/30"
          >
            {runs ? <span aria-hidden className="size-1.5 rounded-full bg-success" /> : null}
            {agent.name}
            {lead ? <span className="text-[11px] font-medium text-muted-foreground">{ta("lead")}</span> : null}
          </Link>
        );
      })}
    </div>
  );
}

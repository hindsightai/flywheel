"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@hindsightai/shared";
import { Button, cn, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@hindsightai/ui";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { toast } from "sonner";
import { useRetryTeamPlanLimit } from "@/lib/api/teams";
import { useAgents } from "@/lib/api/agents";
import { useMailbox } from "@/lib/api/mailbox";
import { useLiveRuns } from "@/lib/api/runs";
import { formatDateTime } from "@/lib/format";
import { nextScheduledTask, useTeamWork, type TeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader, READING_COLUMN } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { companyHref, planHref, teamHref } from "@/components/nav-items";
import { NextAction, waitingRows } from "@/components/teams/next-action";
import { teamIsWorking } from "@/components/shell/rail-switcher";
import { claudePlanWait, whyNothingRuns, WhyNothingRunsBar } from "@/components/teams/why-nothing-runs";

import { AssignmentDelivery, ReviewedDecision } from "./assignment-delivery";
import { useDashboardLifecycle, useDashboardLayout } from "@/lib/api/business-functions";
import { TeamOutcome } from "./team-outcome";
import { DecisionsFromResults } from "./decisions-from-results";
import { FunctionKickoff } from "./function-kickoff";
import { FunctionDashboardWidgets } from "./function-dashboard-widgets";

const COLUMN = cn(READING_COLUMN, "gap-8");
/** Configured wide layouts use the full dashboard column. */
const WIDE_COLUMN = "mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-8";

export function TeamDashboard({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("teams");
  const { work, isPending, error, refetch } = useTeamWork(company.id);
  const retryPlan = useRetryTeamPlanLimit(company.id);
  const agents = useAgents(company.id);
  const live = useLiveRuns(company.id);
  const publication = useMailbox(company.id).data?.rows.find(row => row.teamSlug === teamSlug && row.source.kind === "publication");
  const team = work.find((candidate) => candidate.team.slug === teamSlug);
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const selected = params.get("function");
  const fn = team?.functions.find(candidate => candidate.id === selected) ?? team?.functions[0];
  const select = (id: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("function", id);
    router.replace(`${pathname}?${next}`, { scroll: false });
  };
  useEffect(() => {
    if (fn && (selected !== null || (team?.functions.length ?? 0) > 1) && selected !== fn.id) {
      const next = new URLSearchParams(params.toString());
      next.set("function", fn.id);
      router.replace(`${pathname}?${next}`, { scroll: false });
    }
  }, [selected, fn, team?.functions.length, params, pathname, router]);
  const lifecycle = useDashboardLifecycle(company.id, fn?.id);
  const layout = useDashboardLayout(company.id, lifecycle.data?.phase === "ongoing" ? fn?.id : undefined);
  const wide = layout.data?.definition.width === "wide";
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
  const welcome = lifecycle.data?.phase === "kickoff" && lifecycle.data.introductionTaskId;
  const kickoffIds = new Set(!lifecycle.data?.delivery && lifecycle.data?.phase === "kickoff" ? lifecycle.data.requests.map(r => r.id) : []);
  const requests = waitingRows(team.waiting).filter(r => !kickoffIds.has(r.id));
  const workProductOf = new Map(team.items.flatMap(item => item.workProduct ? [[item.id, item.workProduct] as const] : []));
  const now = Date.now();
  const liveAgentIds = live.data ? new Set(live.data.items.map((item) => item.agent.id)) : undefined;
  // The agents that run now. The rail reads the same set, so the dot, the agent chips and the rail agree.
  const running = new Set((live.data?.items ?? []).filter((item) => item.run.status === "running").map((item) => item.agent.id));
  const kickoff = lifecycle.data?.phase === "kickoff" ? lifecycle.data : null;
  const acceptedKickoff = kickoff?.plan.status === "accepted";
  const handoff = acceptedKickoff && !kickoff.currentTask && !kickoff.requests.length && !kickoff.steps.length;
  const leadRunning = !!kickoff?.lead && running.has(kickoff.lead.id);
  const queued = kickoff?.leadQueued || (kickoff?.lead && liveAgentIds?.has(kickoff.lead.id) && !leadRunning);
  const why = whyNothingRuns(company.slug, team, agents.data ?? [], liveAgentIds, now, queued ? kickoff?.currentTask?.id : undefined);
  const state: TeamState = teamIsWorking(team, running) ? "working" : team.waitingCount > 0 || publication ? "waiting" : queued && !why ? "queued" : "idle";
  const kickoffShowsState = !!kickoff?.assignment || kickoff?.plan.status === "preparing" && !kickoff.requests.length &&
    !!kickoff.currentTask && !why && (leadRunning || (queued && state === "queued"));
  const activeRuns = (live.data?.items ?? []).filter(item =>
    item.run.status === "running" && item.task && team.team.agentIds.includes(item.agent.id));
  const currentOwner = kickoff?.currentTask && activeRuns.find(item => item.task?.id === kickoff.currentTask?.id)?.agent.name;
  // Runs can overlap or retry. Give each piece of work one place in the summary.
  const assignments = new Map<string, { title: string; identifier: string; owner: string }>();
  if (lifecycle.data?.phase === "ongoing" || handoff) {
    for (const { agent, task } of activeRuns) {
      if (!task || (handoff && (task.id === kickoff.setupTaskId || task.identifier === kickoff.plan.taskIdentifier))) continue;
      const work = workProductOf.get(task.id);
      const key = work?.id ?? task.id;
      if (!assignments.has(key)) assignments.set(key, { title: task.title, identifier: task.identifier, owner: agent.name });
    }
  }
  const quota = team.items.map(task => claudePlanWait(task, agents.data ?? [], now)).filter(wait => wait !== null)
    .sort((a, b) => (a.retry ?? a.reset!) - (b.retry ?? b.reset!))[0];
  const quotaTime = (at: number) => new Intl.DateTimeFormat(undefined, {
    weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(at);
  // PRD 4.4: work on the schedule and none in progress. The line tells a quiet team from a stalled one.
  const nextTask = nextScheduledTask(team.items);
  const attention = why && !(quota && (why.key === "capacity" || why.key === "stalled")) ? (
    <WhyNothingRunsBar why={why} />
  ) : requests[0] ? (
    <NextAction
      slug={company.slug}
      moreHref={teamHref(company.slug, team.team.slug, "waiting")}
      row={requests[0]}
      workProduct={requests[0].kind === "request" ? (workProductOf.get(requests[0].request.taskId) ?? null) : null}
      more={requests.length - 1}
    />
  ) : publication || lifecycle.data?.delivery ? null : assignments.size ? (
    <div className="grid min-w-0 gap-2 text-sm">
      {Array.from(assignments.entries()).slice(0, 3).map(([id, task]) => (
        <Link key={id} className="w-fit max-w-full break-words text-info-text hover:underline"
          href={companyHref(company.slug, `tasks/${task.identifier}`)}>
          <span className="font-medium text-foreground">{task.owner}</span> · {task.title}
        </Link>
      ))}
      {assignments.size > 3 && (
        <Link className="w-fit text-info-text hover:underline" href={teamHref(company.slug, teamSlug, "board")}>
          {t("moreAssignments", { count: assignments.size - 3 })}
        </Link>
      )}
    </div>
  ) : state === "working" || quota || kickoffIds.size || welcome || kickoffShowsState || acceptedKickoff || nextTask?.startsAt ? null : (
    <p data-testid="nothing-waits" className="text-sm text-muted-foreground">{t("nothingWaiting")}</p>
  );

  const content = !fn ? <EmptyState icon={Workflow} title={t("noFunctions")} description={t("noFunctionsDetail")} />
    : lifecycle.isError ? <ErrorState error={lifecycle.error} onRetry={lifecycle.refetch} />
    : !lifecycle.data ? <Skeleton aria-busy="true" className="h-48 rounded-xl" />
    : lifecycle.data.delivery ? <AssignmentDelivery slug={company.slug} delivery={lifecycle.data.delivery}/>
    : lifecycle.data.phase === "kickoff" ? <FunctionKickoff receiving={assignments.size > 0} members={(agents.data ?? []).filter(a => team.team.agentIds.includes(a.id) && a.status !== "retired" && a.id !== kickoff?.lead?.id).map(a => a.name)}
      idleTeam={state === "idle" && !why && !nextTask?.startsAt ? teamSlug : undefined} fn={fn} dashboard={lifecycle.data} currentOwner={currentOwner ?? undefined} leadRunning={leadRunning} showTaskState={!!kickoffShowsState} />
    : layout.isError ? <ErrorState error={layout.error} onRetry={layout.refetch} />
    : layout.data ? <FunctionDashboardWidgets teamWorking={state === "working"} key={fn.id + "-" + layout.data.revision} fn={fn} layout={layout.data} teamSlug={teamSlug} hasActiveWork={activeRuns.some(({ task }) => task && workProductOf.has(task.id))} />
    : <Skeleton aria-busy="true" className="h-48 rounded-xl" />;

  const dashboard = lifecycle.data?.reviewedDecision ? (
    <>
      <ReviewedDecision key={lifecycle.data.reviewedDecision.revisionId} companyId={company.id} decision={lifecycle.data.reviewedDecision} />
      {content}
    </>
  ) : content;

  return (
    <PageContainer>
      {/* Team settings is a row of the rail on every team page, so the header does not repeat it. */}
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />

      <div className={wide ? WIDE_COLUMN : COLUMN}>
        {/* The breadcrumb names the team, so the body does not repeat its name. DESIGN.md, the vocabulary, rule 3. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {/* The band under this row says what waits on you, so the row says it only when the band does not show. */}
          {lifecycle.data?.delivery || (handoff && state === "idle") || kickoffShowsState || kickoffIds.size > 0 || (state === "waiting" && !why && requests[0]) ? null : <TeamStateLine state={state} />}
          {team.team.agentIds.length > 0 && (
            <details className="text-xs text-muted-foreground lg:hidden">
              <summary className="cursor-pointer">{t("agentsLabel")}</summary>
              <TeamAgents slug={company.slug} team={team} agents={agents.data ?? []} working={running} />
            </details>
          )}
          {!publication && nextTask?.startsAt && (
            <p className="text-sm text-muted-foreground">
              {nextTask.goal?.proposed ? <span>{t("goalApprovalNeeded")}</span> :
                <span data-testid="next-work-starts">{t("nextWorkStarts", { day: formatDateTime(nextTask.startsAt) })}</span>}{" "}
              <Link className="text-info-text hover:underline" href={companyHref(company.slug, `tasks/${nextTask.identifier}`)}>{acceptedKickoff && kickoff.firstDelivery === nextTask.title ? t("kickoff.viewTask") : nextTask.title}</Link>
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

        {publication?.source.kind === "publication" && (
          <Link className="block break-words rounded-lg border border-border bg-card px-4 py-3 text-base font-medium hover:border-primary focus-visible:ring-2"
            href={companyHref(company.slug, `inbox?${new URLSearchParams({ team: teamSlug, view: "required", item: publication.key })}`)}>
            {t("pendingPublication", { title: publication.source.title })}
            <span className="mt-1 block text-sm font-normal text-info-text">{t("openPublication")}</span>
          </Link>
        )}
        {(!fn || lifecycle.data || lifecycle.isError) && attention}
        {team.functions.length > 1 && fn ? (
          <Tabs value={fn.id} onValueChange={select} className="min-w-0">
            <TabsList aria-label={t("dashboardFunctions")} className="max-w-full justify-start overflow-x-auto">
              {team.functions.map(item => <TabsTrigger key={item.id} value={item.id}>{item.name}</TabsTrigger>)}
            </TabsList>
            <TabsContent key={fn.id} value={fn.id} className="mt-4 flex flex-col gap-8">{dashboard}</TabsContent>
          </Tabs>
        ) : dashboard}

        {fn && lifecycle.data?.plan.status === "optional" && lifecycle.data.plan.documentId &&
          (lifecycle.data.delivery || lifecycle.data.phase === "ongoing") && (
            <Link className="self-start text-sm font-medium text-info-text hover:underline" href={planHref(company.slug, fn.slug)}>
              {t("kickoff.readPlan")}
            </Link>
          )}
        {fn && lifecycle.data?.phase === "ongoing" && layout.data?.definition.showStrategy &&
          <details className="border-t border-border pt-3">
            <summary className="cursor-pointer text-sm font-medium text-muted-foreground">{t("strategyDetails")}</summary>
            <div className="mt-4 flex flex-col gap-5">
              <TeamOutcome functions={[fn]} settingsHref={teamHref(company.slug, teamSlug, "settings/functions")} />
              <DecisionsFromResults functions={[fn]} />
            </div>
          </details>}
        {state !== "working" && !requests.length && !publication && !welcome && !acceptedKickoff && !kickoffShowsState && !kickoffIds.size && (layout.data?.definition.showStrategy || lifecycle.data?.phase === "kickoff" || !fn) && why?.key !== "capacity" && why?.key !== "stalled" && team.team.leadAgentId && (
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

/** What the team does now. The rail's dot follows the same rule: green only while an agent of the team runs. */
type TeamState = "working" | "waiting" | "idle" | "queued";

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

"use client";

import { ArrowRight, Clock, Send, Settings, Sparkles, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent, Artifact, BusinessFunction, Routine, TaskWorkProduct, WaitingQuestion, WaitingRule, WorkProductListItem } from "@hindsight-os/shared";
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
import { usePipelines } from "@/lib/api/pipelines";
import { useLiveRuns } from "@/lib/api/runs";
import { useWorkProducts } from "@/lib/api/work-products";
import { lateRoutinesOf } from "@/lib/late-routines";
import { useArtifacts } from "@/lib/api/artifacts";
import { isPublishedWork, sentOutSince, teamHandOvers, useTeamWork, type TeamWork } from "@/lib/team-work";
import { listsAsRows } from "@/lib/traits";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { teamHref } from "@/components/nav-items";
import { artifactHref } from "@/components/tasks/artifact-entry";
import { CardSkeleton } from "@/components/page-skeleton";
import { FunctionCard } from "@/components/teams/function-card";
import { SetupProgress } from "@/components/teams/setup-progress";
import { TeamProgress } from "@/components/teams/team-progress";
import { useWaitingWords, waitingActionKey, waitingHref } from "@/components/teams/waiting-card";
import {
  whyNothingRuns,
  WhyNothingRunsBar,
} from "@/components/teams/why-nothing-runs";
import { WorkTable } from "@/components/teams/work-table";
import { stripBoxes, workTabs, type StripBox, type WorkTab } from "@/components/teams/work-board";
import { workProductPath } from "@/components/work-products/part-of-chip";
import { SentOutCard } from "@/components/work-products/sent-out-card";

const PUBLISHED_ON_THE_DASHBOARD = 3;
/** The most work products one list reads. The server caps one list at 500. */
const WORK_LIMIT = 500;
const HANDED_ON_THE_DASHBOARD = 5;

/**
 * One team, top to bottom, as UX spec section 5.2 orders it.
 *
 * The guide of 2026-11-02 sets the layout: three counts, each with one sentence; the one thing to do next, or the
 * cause when something is wrong; what the team is working on, one strip per work product type; one card per
 * business function; the published work; the routines; then whether the team gets better, only when there is a
 * line to draw. Spec 2026-11-03: the counts and the strips count work products, not tasks. Task 9: what the
 * team learned and the list of plan revisions are not on the dashboard. The mission and the rules are on the
 * team's settings page (`TeamSettings`). The function cards are the heart of the screen: four of them side by
 * side, each with different numbers and a different approver, is what makes the model legible.
 */
export function TeamDashboard({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("teams");
  const { work, isPending, error, refetch } = useTeamWork(company.id);
  const me = useMe();
  const agents = useAgents(company.id);
  const routines = useRoutines(company.id);
  const live = useLiveRuns(company.id);
  const handed = useArtifacts(company.id, {});
  const pipelines = usePipelines(company.id);
  const team = work.find((candidate) => candidate.team.slug === teamSlug);
  const teamId = team?.team.id;
  const openWork = useWorkProducts(company.id, { teamId, open: true, limit: WORK_LIMIT }, teamId !== undefined);
  const finishedWork = useWorkProducts(company.id, { teamId, open: false, limit: WORK_LIMIT }, teamId !== undefined);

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
  const inFlight = openWork.data?.items ?? [];
  const finished = finishedWork.data?.items ?? [];
  const now = Date.now();
  const deliveredThisWeek = sentOutSince(finished, now);
  // The gallery holds the work products of PRODUCES types that went out, newest first.
  const published = finished.filter(isPublishedWork).sort((a, b) => Date.parse(b.sentOutAt!) - Date.parse(a.sentOutAt!));
  const publishedShown = published.slice(0, PUBLISHED_ON_THE_DASHBOARD);
  // The dashboard never repeats itself: a document of a task of published work already shows under Published work.
  const publishedIds = new Set(published.map((item) => item.id));
  // The work product of each task. A request or a hand-over on a step of a work product opens the work product page.
  const workProductOf = new Map(team.items.flatMap((item) => (item.workProduct ? [[item.id, item.workProduct] as const] : [])));
  const publishedTaskIds = new Set(team.items.filter((item) => item.workProduct !== null && publishedIds.has(item.workProduct.id)).map((item) => item.id));
  const handedOver = teamHandOvers(team, handed.data?.items ?? []).filter(
    (artifact) => artifact.taskId === null || !publishedTaskIds.has(artifact.taskId),
  );
  const strips = workTabs(team.functions, pipelines.data?.items ?? [], [...inFlight, ...finished]).filter((tab) => tab.stages.length > 0);
  const workHref = teamHref(company.slug, team.team.slug, "work");
  const liveAgentIds = live.data
    ? new Set(live.data.items.map((item) => item.agent.id))
    : undefined;
  const why = whyNothingRuns(
    company.slug,
    team,
    agents.data ?? [],
    liveAgentIds,
  );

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
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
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

      {/*
        The counts and the next thing to do. On a phone the counts stack three high, so the next thing to do comes
        first there. From md up the counts sit in one row above it.
      */}
      <div data-testid="team-summary" className="flex flex-col gap-6">
      {/* Three counts. Spec section 6.2 rule 3: no figure here is a platform's number, so nothing is added across platforms. */}
      <div className="grid gap-4 md:grid-cols-3">
        <CountTile
          label={t("deliveredThisWeek")}
          value={deliveredThisWeek.length}
          sub={t("deliveredSub", { total: finished.filter((item) => item.sentOutAt !== null).length })}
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
          iconClassName="bg-warning/10 text-warning-text"
        />
        <CountTile
          label={t("inFlight")}
          value={inFlight.length}
          sub={t("inFlightSub", { working: inFlight.filter((item) => item.workingNow !== null).length })}
          icon={<Workflow />}
          iconClassName="bg-success/10 text-success-text"
        />
      </div>

      {/* One cause when something stops the team. Otherwise the one thing to do next, which is the request that waited longest.
          A team that finished its work draws no bar: nothing is wrong, and nothing waits on the person. */}
      {why || requests[0] ? (
        <div className="max-md:order-first">
          {why ? (
            <WhyNothingRunsBar why={why} />
          ) : requests[0] ? (
            <NextAction
              slug={company.slug}
              teamSlug={team.team.slug}
              row={requests[0]}
              workProduct={requests[0].kind === "request" ? (workProductOf.get(requests[0].request.taskId) ?? null) : null}
              more={team.waitingCount - 1}
            />
          ) : null}
        </div>
      ) : null}
      </div>

      {strips.length > 0 ? (
        <section data-testid="working-on" className="flex flex-col gap-3">
          <SectionLabel>{t("workingOn")}</SectionLabel>
          {strips.map((tab) => (
            <StageStrip key={tab.type.id} tab={tab} boxes={stripBoxes(tab.stages, [...inFlight, ...finished].filter((item) => item.type.id === tab.type.id), now)} href={workHref} />
          ))}
        </section>
      ) : null}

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
          <div className="grid gap-4 lg:grid-cols-2">
            {team.functions.map((fn: BusinessFunction) => (
              <FunctionCard
                key={fn.id}
                slug={company.slug}
                fn={fn}
                published={published.filter((item) => item.function.id === fn.id).length}
                filed={[...inFlight, ...finished].filter((item) => item.function.id === fn.id && item.type.isDeliverable).length}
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
            count={published.length}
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
          {published.length === 0 ? (
            <EmptyState
              icon={Send}
              title={t("nothingPublished")}
              description={t("nothingPublishedDetail")}
            />
          ) : publishedShown.some((item: WorkProductListItem) =>
              listsAsRows(functionOf(item.function.id)),
            ) ? (
            <WorkTable
              atLabel={t("publishedColumn")}
              rows={publishedShown.map((item: WorkProductListItem) => ({
                item: { id: item.id, title: item.title },
                href: workProductPath(company.slug, item.id),
                functionName: item.function.name,
                state: item.type.label,
                waitingOn: null,
                at: item.sentOutAt ?? item.updatedAt,
              }))}
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {publishedShown.map((item: WorkProductListItem, index: number) => (
                <SentOutCard key={item.id} slug={company.slug} item={item} fn={functionOf(item.function.id)} index={index} />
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
                    href={handOverHref(company.slug, artifact, artifact.taskId ? (workProductOf.get(artifact.taskId) ?? null) : null)}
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
        <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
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

/** Where a hand-over on the dashboard opens: the work product page when its task is a step of one, else the task. */
const handOverHref = (slug: string, artifact: Artifact, workProduct: TaskWorkProduct | null): string =>
  workProduct ? workProductPath(slug, workProduct.id) : artifactHref(slug, artifact);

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
  workProduct,
  more,
}: {
  slug: string;
  teamSlug: string;
  row: WaitingRow;
  /** The work product the request's task is a step of. Null for a one-off task and for a rule. */
  workProduct: TaskWorkProduct | null;
  more: number;
}) {
  const t = useTranslations("teams");
  const age = ageText(t, row.since);
  const tw = useTranslations("waiting");
  // What the person must do comes first. The task's name follows in the line under it.
  // A held tool call or a held hire reads from its payload. The line under it is the agent's reason.
  const words = useWaitingWords(row.kind === "request" ? row.request : { title: "", taskTitle: "", held: null, agentName: null }, null);
  const title = row.kind === "request" ? words.title : row.rule.text;
  // The line sits inside a sentence that adds its own full stop.
  const task = (workProduct?.title ?? words.line)?.replace(/[.\s]+$/u, "") ?? null;
  const sub =
    row.kind === "rule"
      ? row.rule.agentName
        ? t("nextRuleSub", { agent: row.rule.agentName, age })
        : t("nextRuleSubNoAgent", { age })
      : task === null
        ? row.functionName
          ? t("nextSubNoTask", { fn: row.functionName, age })
          : t("nextSubAge", { age })
        : row.functionName
          ? t("nextSub", { task, fn: row.functionName, age })
          : t("nextSubNoFunction", { task, age });
  const href =
    row.kind === "request"
      ? waitingHref(slug, row.request)
      : row.rule.teamSlug
        ? `/c/${slug}/teams/${row.rule.teamSlug}/settings#rules`
        : `/c/${slug}/teams`;
  const action = row.kind === "rule" ? t("nextDecide") : tw(`action.${waitingActionKey(row.request)}`);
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
          <div className="text-[11px] font-semibold uppercase tracking-[0.09em] text-primary">
            {t("nextAction")}
          </div>
          <p className="mt-0.5 line-clamp-2 break-words text-[15px] font-medium text-foreground">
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

/** What a box of the strip says. Only what needs attention gets words: waiting on you, blocked, being worked. */
function boxText(t: ReturnType<typeof useTranslations<"teams">>, box: StripBox): string | null {
  if (box.terminal) return box.count > 0 ? t("stripThisWeek") : null;
  if (box.waiting) return t("stripWaiting");
  if (box.blocked > 0) return t("stripBlocked", { count: box.blocked });
  if (box.working > 0) return t("stripWorking", { count: box.working });
  return null;
}

/**
 * One strip of "What we are working on": a box per stage of one work product type, with its count.
 *
 * The last box is green and counts what went out or closed this week. An open box is amber when a work product in
 * it waits on you and red when one is blocked. A box opens the Work page.
 */
function StageStrip({ tab, boxes, href }: { tab: WorkTab; boxes: StripBox[]; href: string }) {
  const t = useTranslations("teams");
  return (
    <article data-testid="stage-strip" data-type={tab.type.key} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[15px] font-semibold text-foreground">{tab.type.label}</h3>
        <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">{tab.fn.name}</span>
        <Link href={href} className="text-[12px] font-medium text-primary hover:underline">
          {t("openWork")}
        </Link>
      </div>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${boxes.length}, minmax(0, 1fr))` }}>
        {boxes.map((box) => {
          const text = boxText(t, box);
          return (
            <Link
              key={box.stage.id}
              href={href}
              data-testid="strip-box"
              data-tone={box.terminal ? "done" : box.waiting ? "waiting" : box.blocked > 0 ? "blocked" : "plain"}
              className={cn(
                "flex min-w-0 flex-col gap-1 rounded-lg border px-3 py-2.5 transition-colors hover:border-foreground/30",
                box.terminal ? "border-success/30 bg-success/10" : box.waiting ? "border-warning/40 bg-warning/10" : box.blocked > 0 ? "border-danger/30 bg-danger/10" : "border-border bg-background",
                box.count === 0 && !box.terminal && "opacity-60",
              )}
            >
              <span className="truncate text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{box.stage.name}</span>
              <span className="text-[22px] font-semibold leading-none tabular-nums text-foreground">{box.count}</span>
              <span className={cn("min-h-[16px] truncate text-[11.5px]", box.terminal ? "text-success-text" : box.waiting ? "text-warning-text" : box.blocked > 0 ? "text-danger-text" : "text-muted-foreground")}>{text}</span>
            </Link>
          );
        })}
      </div>
    </article>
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
              className="text-warning-text hover:underline"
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
              <div className={cn(routine.late && "font-medium text-warning-text")}>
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
  const ta = useTranslations("agents");
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const members = team.team.agentIds.map((id) => byId.get(id)).filter((agent): agent is Agent => agent !== undefined && agent.status !== "retired");
  if (members.length === 0) return null;
  return (
    <div data-testid="team-agents" className="mt-3 flex flex-wrap items-center gap-2">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("agentsLabel")}</span>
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

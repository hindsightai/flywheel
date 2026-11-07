"use client";

import { Clock, Send, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent, Artifact, BusinessFunction, WorkProductListItem } from "@hindsight-os/shared";
import { cn, RelativeTime, SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useMe } from "@/lib/api/me";
import { usePipelines } from "@/lib/api/pipelines";
import { useLiveRuns } from "@/lib/api/runs";
import { useOverview } from "@/lib/api/overview";
import { useWorkProducts } from "@/lib/api/work-products";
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
import { GoalLine } from "@/components/teams/goal-line";
import { NextAction, waitingRows, waitingSplit } from "@/components/teams/next-action";
import { teamIsWorking } from "@/components/shell/rail-switcher";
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
 * business function; the published work; then whether the team gets better, only when there is a line to draw.
 * The owner chose to lead with the team's main measure: one line under the next thing to do. The routines are on
 * the function pages and the team's settings, so the dashboard does not list them. Spec 2026-11-03: the counts and the strips count work products, not tasks. Task 9: what the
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
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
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
  const requests = waitingRows(team.waiting);
  const toApprove = requests.filter(
    (row) => row.kind === "request" && row.request.verb === "approve",
  ).length;
  const inFlight = openWork.data?.items ?? [];
  const finished = finishedWork.data?.items ?? [];
  const now = Date.now();
  const deliveredThisWeek = sentOutSince(finished, now);
  // The gallery holds the work products of PRODUCES types that went out, newest first.
  const published = finished.filter(isPublishedWork).sort((a, b) => Date.parse(b.sentOutAt!) - Date.parse(a.sentOutAt!));
  const publishedShown = published.slice(0, PUBLISHED_ON_THE_DASHBOARD);
  // The dashboard never repeats itself: a document of published work already shows under Published work.
  const publishedIds = new Set(published.map((item) => item.id));
  // The work product of each task. A request on a step of a work product opens the work product page.
  const workProductOf = new Map(team.items.flatMap((item) => (item.workProduct ? [[item.id, item.workProduct] as const] : [])));
  // An artifact names its work product, or its task does. A plan task of the function can hand over a work product's document.
  const workProductIdOf = (artifact: Artifact): string | null => artifact.workProductId ?? (artifact.taskId ? (workProductOf.get(artifact.taskId)?.id ?? null) : null);
  const handedOver = teamHandOvers(team, handed.data?.items ?? []).filter((artifact) => {
    const id = workProductIdOf(artifact);
    return id === null || !publishedIds.has(id);
  });
  const strips = workTabs(team.functions, pipelines.data?.items ?? [], [...inFlight, ...finished]).filter((tab) => tab.stages.length > 0);
  const workHref = teamHref(company.slug, team.team.slug, "work");
  const liveAgentIds = live.data
    ? new Set(live.data.items.map((item) => item.agent.id))
    : undefined;
  // The agents that run now. The rail reads the same set, so the dot, the agent chips and the rail agree.
  const running = new Set((live.data?.items ?? []).filter((item) => item.run.status === "running").map((item) => item.agent.id));
  const state: TeamState = teamIsWorking(team, running) ? "working" : team.waitingCount > 0 ? "waiting" : "idle";
  const mainMeasure = overview.data?.teams.find((row) => row.id === team.team.id)?.mainMeasure ?? null;
  const why = whyNothingRuns(
    company.slug,
    team,
    agents.data ?? [],
    liveAgentIds,
  );

  return (
    <PageContainer>
      {/* Team settings is a row of the rail on every team page, so the header does not repeat it. */}
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />

      {/* The breadcrumb names the team, so the body does not repeat its name. DESIGN.md, the vocabulary, rule 3. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <TeamStateLine state={state} />
        <TeamAgents slug={company.slug} team={team} agents={agents.data ?? []} working={running} />
      </div>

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
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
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
            requests[0] ? waitingSplit(t, toApprove, requests.length - toApprove, requests[0].since) : t("waitingNone")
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
          A team that finished its work draws no bar: nothing is wrong, and nothing waits on the person.
          The team's main measure follows in one line, so the person sees first what to do and whether the team gets better. */}
      <div className="flex flex-col gap-3 max-md:order-first">
          {why ? (
            <WhyNothingRunsBar why={why} />
          ) : requests[0] ? (
            <NextAction
              slug={company.slug}
              moreHref={teamHref(company.slug, team.team.slug, "waiting")}
              row={requests[0]}
              workProduct={requests[0].kind === "request" ? (workProductOf.get(requests[0].request.taskId) ?? null) : null}
              more={team.waitingCount - 1}
            />
          ) : null}
          {overview.data ? <GoalLine measure={mainMeasure} functions={team.functions} several={team.functions.length > 1} /> : null}
      </div>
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
          // One column below lg. A bare grid sizes its column to the widest line, and a truncated line is that wide.
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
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
                className="text-info-text hover:underline"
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
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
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
                    href={handOverHref(company.slug, artifact, workProductIdOf(artifact))}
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

      {/* UX spec section 5.9 block 3. It opens on the main measure of the line above. */}
      <TeamProgress functions={team.functions} main={mainMeasure ? { functionId: mainMeasure.businessFunctionId, measureId: mainMeasure.id } : null} />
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
          "flex size-11 shrink-0 items-center justify-center rounded-lg [&_svg]:size-[18px]",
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
 * it waits on you and red when one is blocked. A box opens the Work page. The Work page has no filter by stage, so
 * every box opens the whole board.
 *
 * On a phone the boxes sit two to a row, so each stage name has room. From sm up they sit in one row.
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
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(var(--stages),minmax(0,1fr))]" style={{ "--stages": boxes.length } as React.CSSProperties}>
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
              )}
            >
              {/* The name wraps, so a long stage name is read in full. An empty stage shows its nought in the muted colour. */}
              <span className="break-words text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{box.stage.name}</span>
              <span className={cn("text-[22px] font-semibold leading-none tabular-nums", box.count === 0 && !box.terminal ? "text-muted-foreground" : "text-foreground")}>{box.count}</span>
              <span className={cn("min-h-[16px] truncate text-[11.5px]", box.terminal ? "text-success-text" : box.waiting ? "text-warning-text" : box.blocked > 0 ? "text-danger-text" : "text-muted-foreground")}>{text}</span>
            </Link>
          );
        })}
      </div>
    </article>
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

"use client";

import { ArrowRight, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent, Artifact, BusinessFunction, PipelineStage, WorkProductListItem } from "@hindsight-os/shared";
import { cn, RelativeTime, SectionLabel, Skeleton } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { usePlan } from "@/lib/api/business-functions";
import { usePipelines } from "@/lib/api/pipelines";
import { useLiveRuns } from "@/lib/api/runs";
import { useOverview } from "@/lib/api/overview";
import { useWorkProducts } from "@/lib/api/work-products";
import { useArtifacts } from "@/lib/api/artifacts";
import { isPublishedWork, teamHandOvers, useTeamWork, type TeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { usePlanReadHref } from "@/components/business-functions/plan";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { companyHref, functionHref, teamHref } from "@/components/nav-items";
import { artifactHref } from "@/components/tasks/artifact-entry";
import { SetupProgress } from "@/components/teams/setup-progress";
import { TeamProgress } from "@/components/teams/team-progress";
import { NextAction, waitingRows } from "@/components/teams/next-action";
import { teamIsWorking } from "@/components/shell/rail-switcher";
import { whyNothingRuns, WhyNothingRunsBar } from "@/components/teams/why-nothing-runs";
import { inProgressOrder, workTabs, type WorkTab } from "@/components/teams/work-board";
import { workProductPath } from "@/components/work-products/part-of-chip";
import { SentOutCard } from "@/components/work-products/sent-out-card";
import { listsAsRows } from "@/lib/traits";

/** The most published work products and hand-overs one function lists. The published work page lists every one. */
const LISTED = 3;
/** The most work products in progress one function lists. The Work page lists every one. */
const IN_PROGRESS = 5;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** The most work products one list reads. The server caps one list at 500. */
const WORK_LIMIT = 500;

/** One column at one reading width. A line at the full width of a wide screen is too long to read. */
const COLUMN = "mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-8";

/**
 * One team, in four blocks, top to bottom.
 *
 * The owner approved this layout on 2026-11-07. Each number shows once.
 *
 * 1. Next for you: the request that waited longest, or the cause when something stops the team.
 * 2. Is this team getting better: the main measure in large figures, its chart, and the other measures.
 * 3. The work: per business function, the work in progress by name and stage, then the newest published work.
 * 4. All activity: one link to the audit log.
 *
 * The routines are on the function pages and the team's settings. What the team learned and the plan revisions
 * are on the function page. The mission and the rules are on the team's settings page (`TeamSettings`).
 */
export function TeamDashboard({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("teams");
  const { work, isPending, error, refetch } = useTeamWork(company.id);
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
  const tabs = workTabs(team.functions, pipelines.data?.items ?? [], allWork);
  const inProgress = inProgressOrder(inFlight);
  const workHref = teamHref(company.slug, team.team.slug, "work");
  const liveAgentIds = live.data ? new Set(live.data.items.map((item) => item.agent.id)) : undefined;
  // The agents that run now. The rail reads the same set, so the dot, the agent chips and the rail agree.
  const running = new Set((live.data?.items ?? []).filter((item) => item.run.status === "running").map((item) => item.agent.id));
  const state: TeamState = teamIsWorking(team, running) ? "working" : team.waitingCount > 0 ? "waiting" : "idle";
  const mainMeasure = overview.data?.teams.find((row) => row.id === team.team.id)?.mainMeasure ?? null;
  const publishedCount = new Map(team.functions.map((fn) => [fn.id, published.filter((item) => item.function.id === fn.id).length]));
  const why = whyNothingRuns(company.slug, team, agents.data ?? [], liveAgentIds);
  const single = team.functions.length === 1 ? team.functions[0]! : null;
  const unplaced = handedOver.filter((artifact) => {
    const id = functionIdOf(artifact);
    return single === null && (id === null || !team.functions.some((fn) => fn.id === id));
  });

  return (
    <PageContainer>
      {/* Team settings is a row of the rail on every team page, so the header does not repeat it. */}
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />

      <div className={COLUMN}>
        {/* The breadcrumb names the team, so the body does not repeat its name. DESIGN.md, the vocabulary, rule 3. */}
        <div className="-mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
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
              items={team.items.filter((item) => item.businessFunctionId === fn.id)}
              context={{ waiting: team.waitingTaskIds, changing: team.changingTaskIds }}
            />
          ))}

        {/* Block 1. One cause when something stops the team. Otherwise the one thing to do next, which is the request
            that waited longest. When nothing waits, one quiet line says so. */}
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
        ) : (
          <div data-testid="nothing-waits" className="rounded-xl border border-border bg-card px-5 py-4">
            <p className="text-[15px] font-medium text-foreground">{t("nothingWaiting")}</p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">{t("nothingWaitingDetail")}</p>
          </div>
        )}

        {/* Block 2. It opens on the main measure, the one the organization overview shows. */}
        <TeamProgress functions={team.functions} main={mainMeasure} published={publishedCount} />

        {/* Block 3. */}
        <section data-testid="team-work" aria-labelledby="team-work-title" className="flex min-w-0 flex-col gap-4">
          <SectionLabel id="team-work-title" action={single ? <FunctionHeading slug={company.slug} fn={single} /> : undefined}>
            {t("theWork")}
          </SectionLabel>
          {team.functions.length === 0 ? (
            <EmptyState icon={Workflow} title={t("noFunctions")} description={t("noFunctionsDetail")} />
          ) : (
            team.functions.map((fn: BusinessFunction) => {
              const own = published.filter((item) => item.function.id === fn.id);
              const handedHere = handedOver.filter((artifact) => single !== null || functionIdOf(artifact) === fn.id);
              return (
                <article key={fn.id} data-testid="function-work" className="flex min-w-0 flex-col gap-6">
                  {single ? null : <FunctionHeading slug={company.slug} fn={fn} heading />}
                  <InProgress slug={company.slug} items={inProgress.filter((item) => item.function.id === fn.id)} tabs={tabs.filter((tab) => tab.fn.id === fn.id)} allHref={workHref} />
                  <WorkList
                    slug={company.slug}
                    fn={fn}
                    now={now}
                    published={own}
                    handed={handedHere}
                    hrefOf={(artifact) => handOverHref(company.slug, artifact, workProductIdOf(artifact))}
                    allHref={teamHref(company.slug, team.team.slug, "published")}
                  />
                </article>
              );
            })
          )}
          {unplaced.length > 0 ? (
            <WorkList slug={company.slug} fn={null} now={now} published={[]} handed={unplaced} hrefOf={(artifact) => handOverHref(company.slug, artifact, workProductIdOf(artifact))} allHref={teamHref(company.slug, team.team.slug, "published")} />
          ) : null}
        </section>

        {/* Block 4. Runs and every other event are in the audit log. */}
        <Link href={companyHref(company.slug, "audit")} className="-mt-2 flex items-center gap-1 self-start text-[12px] font-medium text-muted-foreground hover:text-foreground hover:underline">
          {t("allActivity")}
          <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      </div>
    </PageContainer>
  );
}

/**
 * The name of a function, which opens the function page, and the link to its plan.
 *
 * With one function the line sits on the right of the section label. With several, each function starts with it.
 */
function FunctionHeading({ slug, fn, heading = false }: { slug: string; fn: BusinessFunction; heading?: boolean }) {
  const company = useCompany();
  const tp = useTranslations("plan");
  const plan = usePlan(company.id, fn.id);
  const readHref = usePlanReadHref(fn, plan.data);
  const name = (
    <Link href={functionHref(slug, fn.slug)} className="font-medium text-foreground hover:underline">
      {fn.name}
    </Link>
  );
  return (
    <div data-testid="function-heading" className={cn("flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1", heading ? "text-[15px]" : "text-[12px]")}>
      {heading ? <h3 className="font-semibold">{name}</h3> : name}
      {plan.data?.document ? (
        <Link href={readHref} className="text-[12px] text-info-text hover:underline">
          {tp("read")}
        </Link>
      ) : null}
    </div>
  );
}

/**
 * The newest published work of a function, and what the team handed over that is not published work.
 *
 * Published work shows as cards with the picture of the finished work. A function with many small instances lists
 * rows, as the published work page does. Three of each at most. "See all" opens the published work page, which lists every one.
 */
function WorkList({
  slug,
  fn,
  now,
  published,
  handed,
  hrefOf,
  allHref,
}: {
  slug: string;
  fn: BusinessFunction | null;
  now: number;
  published: readonly WorkProductListItem[];
  handed: readonly Artifact[];
  hrefOf: (artifact: Artifact) => string;
  allHref: string;
}) {
  const t = useTranslations("teams");
  if (published.length === 0 && handed.length === 0) return null;
  const more = published.length > LISTED || handed.length > LISTED;
  const cards = !listsAsRows(fn);
  const shown = published.slice(0, LISTED);
  // The label tells the truth about the cards it shows: "this week" only when every one went out in the last seven days.
  const thisWeek = shown.every((item) => now - Date.parse(item.sentOutAt!) <= WEEK_MS);
  return (
    <div className="flex flex-col gap-2">
      {shown.length > 0 ? (
        <h4 data-testid="published-label" className="text-[13px] font-medium text-foreground">
          {thisWeek ? t("publishedThisWeek") : t("recentlyPublished")}
        </h4>
      ) : null}
      {cards && published.length > 0 ? (
        <div data-testid="published-cards" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((item, index) => (
            <SentOutCard key={item.id} slug={slug} item={item} fn={fn} index={index} />
          ))}
        </div>
      ) : null}
      <ul data-testid="work-list" className="flex flex-col">
        {cards
          ? null
          : shown.map((item) => (
              <WorkRow key={item.id} kind={t("publishedRow")} title={item.title} href={workProductPath(slug, item.id)} at={item.sentOutAt!} prefix={t("out")} />
            ))}
        {handed.slice(0, LISTED).map((artifact) => (
          <WorkRow key={artifact.id} kind={t("handedOver")} title={artifact.title} href={hrefOf(artifact)} at={artifact.createdAt} />
        ))}
      </ul>
      {more ? (
        <Link href={allHref} className="self-start text-[12px] text-info-text hover:underline">
          {t("seeAllPublished")}
        </Link>
      ) : null}
    </div>
  );
}

/** One row of the list: what it is, its title, and when. DESIGN.md, the vocabulary, rule 1: a list uses relative time. */
function WorkRow({ kind, title, href, at, prefix }: { kind: string; title: string; href: string; at: string; prefix?: string }) {
  return (
    <li className="flex min-w-0 items-baseline gap-3 py-1.5">
      <span className="w-20 shrink-0 text-[12px] text-muted-foreground">{kind}</span>
      <Link href={href} title={title} className="min-w-0 flex-1 truncate text-[13px] text-foreground hover:underline">
        {title}
      </Link>
      <RelativeTime at={at} {...(prefix ? { prefix } : {})} ago className="shrink-0 text-[12px] text-muted-foreground" />
    </li>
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
 * The work in progress of one function, by name. One row per open work product, five at most.
 *
 * A row names the work product, shows how far along its stages it is, and says who has it now. What waits on you
 * comes first, then what is furthest along. The title opens the work product page. "See all" opens the Work page.
 *
 * From sm up the rows share three columns, so the dots and the names of who has the work line up. On a phone the
 * title takes one line and the stage and who take the next.
 */
function InProgress({ slug, items, tabs, allHref }: { slug: string; items: readonly WorkProductListItem[]; tabs: readonly WorkTab[]; allHref: string }) {
  const t = useTranslations("teams");
  if (items.length === 0) {
    return (
      <p data-testid="nothing-in-progress" className="text-[13px] text-muted-foreground">
        {t("nothingInProgress")}
      </p>
    );
  }
  const stagesOf = new Map(tabs.map((tab) => [tab.type.id, tab.stages]));
  // With two types or more in the list, each row names its type, so two rows with one stage name tell apart.
  const typed = new Set(items.map((item) => item.type.id)).size > 1;
  return (
    <div data-testid="in-progress" className="flex min-w-0 flex-col gap-1">
      <h4 className="text-[13px] font-medium text-foreground">{t("inProgress")}</h4>
      <ul className="grid min-w-0 grid-cols-1 divide-y divide-border sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-x-6">
        {items.slice(0, IN_PROGRESS).map((item) => (
          <InProgressRow key={item.id} slug={slug} item={item} stages={stagesOf.get(item.type.id) ?? []} typed={typed} />
        ))}
      </ul>
      {items.length > IN_PROGRESS ? (
        <Link href={allHref} className="mt-1 self-start text-[12px] text-info-text hover:underline">
          {t("seeAllInProgress")}
        </Link>
      ) : null}
    </div>
  );
}

/** One work product in progress. The title is the link, and its hit area covers the whole row. */
function InProgressRow({ slug, item, stages, typed }: { slug: string; item: WorkProductListItem; stages: readonly PipelineStage[]; typed: boolean }) {
  const t = useTranslations("teams");
  const index = item.stage ? stages.findIndex((stage) => stage.id === item.stage!.id) : -1;
  const owner = index >= 0 ? stages[index]!.ownerAgentName : null;
  return (
    <li data-testid="in-progress-row" className="group relative flex min-w-0 flex-col gap-1 py-2.5 sm:col-span-3 sm:grid sm:grid-cols-subgrid sm:items-center sm:gap-x-6 sm:gap-y-0">
      <Link
        href={workProductPath(slug, item.id)}
        title={item.title}
        className="min-w-0 truncate text-[13px] font-medium text-foreground after:absolute after:inset-0 after:rounded-md group-hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
      >
        {item.title}
      </Link>
      <div className="flex min-w-0 items-center gap-x-3 sm:contents">
        <span data-testid="in-progress-stage" className="flex min-w-0 items-center gap-2 text-[12px] text-muted-foreground">
          {index >= 0 ? <StageDots count={stages.length} at={index} /> : null}
          <span className="truncate">
            {index >= 0 ? <span className="sr-only">{t("stageOf", { position: index + 1, count: stages.length })} </span> : null}
            {typed ? `${item.type.label} · ` : null}
            {item.stage?.name ?? null}
          </span>
        </span>
        <span data-testid="in-progress-who" className="ml-auto flex shrink-0 items-center gap-1.5 text-[12px] sm:ml-0 sm:justify-self-end">
          <Who item={item} owner={owner} />
          <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />
        </span>
      </div>
    </li>
  );
}

/** Who has the work now: you, a blocked task, the agent that works on it now, or the owner of its stage. */
function Who({ item, owner }: { item: WorkProductListItem; owner: string | null }) {
  const t = useTranslations("teams");
  if (item.flags.waitingOnYou) return <span className="font-medium text-warning-text">{t("waitsOnYou")}</span>;
  if (item.flags.blocked) return <span className="font-medium text-danger-text">{t("blockedRow")}</span>;
  if (item.workingNow) {
    const name = item.workingNow.agent.name;
    return (
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <span aria-hidden className="size-1.5 rounded-full bg-success" />
        <span className="sr-only">{t("agentWorking", { name })}</span>
        <span aria-hidden>{name}</span>
      </span>
    );
  }
  return owner ? <span className="text-muted-foreground">{owner}</span> : null;
}

/** One dot per stage, lit up to and including the stage the work product is in. The words beside it say the same. */
function StageDots({ count, at }: { count: number; at: number }) {
  return (
    <span aria-hidden data-testid="stage-dots" className="flex shrink-0 items-center gap-1">
      {Array.from({ length: count }, (_, position) => (
        <span key={position} data-lit={position <= at} className={cn("size-1.5 rounded-full", position <= at ? "bg-primary" : "bg-muted-foreground/30")} />
      ))}
    </span>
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

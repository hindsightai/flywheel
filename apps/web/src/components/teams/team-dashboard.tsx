"use client";

import { ArrowRight, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent, Artifact, BusinessFunction, WorkProductListItem } from "@hindsight-os/shared";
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
import { stripBoxes, workTabs, type StripBox, type WorkTab } from "@/components/teams/work-board";
import { workProductPath } from "@/components/work-products/part-of-chip";
import { SentOutCard } from "@/components/work-products/sent-out-card";
import { listsAsRows } from "@/lib/traits";

/** The most published work products and hand-overs one function lists. The published work page lists every one. */
const LISTED = 3;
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
 * 3. The work: per business function, a box per stage and the newest published work.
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
  const strips = workTabs(team.functions, pipelines.data?.items ?? [], allWork).filter((tab) => tab.stages.length > 0);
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
                <article key={fn.id} data-testid="function-work" className="flex min-w-0 flex-col gap-3">
                  {single ? null : <FunctionHeading slug={company.slug} fn={fn} heading />}
                  {strips
                    .filter((tab) => tab.fn.id === fn.id)
                    .map((tab, _, tabs) => (
                      <StageStrip key={tab.type.id} tab={tab} named={tabs.length > 1} boxes={stripBoxes(tab.stages, allWork.filter((item) => item.type.id === tab.type.id), now)} href={workHref} />
                    ))}
                  <WorkList
                    slug={company.slug}
                    fn={fn}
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
            <WorkList slug={company.slug} fn={null} published={[]} handed={unplaced} hrefOf={(artifact) => handOverHref(company.slug, artifact, workProductIdOf(artifact))} allHref={teamHref(company.slug, team.team.slug, "published")} />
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
  published,
  handed,
  hrefOf,
  allHref,
}: {
  slug: string;
  fn: BusinessFunction | null;
  published: readonly WorkProductListItem[];
  handed: readonly Artifact[];
  hrefOf: (artifact: Artifact) => string;
  allHref: string;
}) {
  const t = useTranslations("teams");
  if (published.length === 0 && handed.length === 0) return null;
  const more = published.length > LISTED || handed.length > LISTED;
  const cards = !listsAsRows(fn);
  return (
    <div className="flex flex-col gap-2">
      {cards && published.length > 0 ? (
        <div data-testid="published-cards" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {published.slice(0, LISTED).map((item, index) => (
            <SentOutCard key={item.id} slug={slug} item={item} fn={fn} index={index} />
          ))}
        </div>
      ) : null}
      <ul data-testid="work-list" className="flex flex-col">
        {cards
          ? null
          : published.slice(0, LISTED).map((item) => (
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

/** What a box of the strip says. Only what needs attention gets words: waiting on you, blocked, being worked. */
function boxText(t: ReturnType<typeof useTranslations<"teams">>, box: StripBox): string | null {
  if (box.terminal) return box.count > 0 ? t("stripThisWeek") : null;
  if (box.waiting) return t("stripWaiting");
  if (box.blocked > 0) return t("stripBlocked", { count: box.blocked });
  if (box.working > 0) return t("stripWorking", { count: box.working });
  return null;
}

/**
 * One strip of the work: a box per stage of one work product type, with its count.
 *
 * The last box is green and counts what went out or closed this week. An open box is amber when a work product in
 * it waits on you and red when one is blocked. A box opens the Work page. The Work page has no filter by stage, so
 * every box opens the whole board. `named` puts the type's name over the strip when its function has two types or more.
 *
 * On a phone the boxes sit two to a row, so each stage name has room. From sm up they sit in one row.
 */
function StageStrip({ tab, boxes, href, named }: { tab: WorkTab; boxes: StripBox[]; href: string; named: boolean }) {
  const t = useTranslations("teams");
  return (
    <div data-testid="stage-strip" data-type={tab.type.key} className="flex min-w-0 flex-col gap-2">
      {named ? <h4 className="text-[12px] font-medium text-foreground">{tab.type.label}</h4> : null}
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
                box.terminal ? "border-success/30 bg-success/10" : box.waiting ? "border-warning/40 bg-warning/10" : box.blocked > 0 ? "border-danger/30 bg-danger/10" : "border-border bg-card",
              )}
            >
              {/* The name wraps, so a long stage name is read in full. An empty stage shows its nought in the muted colour. */}
              <span className="break-words text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{box.stage.name}</span>
              <span className={cn("text-[22px] font-semibold leading-none tabular-nums", box.count === 0 && !box.terminal ? "text-muted-foreground" : "text-foreground")}>{box.count}</span>
              <span className={cn("min-h-4 truncate text-[11.5px]", box.terminal ? "text-success-text" : box.waiting ? "text-warning-text" : box.blocked > 0 ? "text-danger-text" : "text-muted-foreground")}>{text}</span>
            </Link>
          );
        })}
      </div>
    </div>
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

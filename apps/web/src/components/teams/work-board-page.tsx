"use client";

import { AssignmentDelivery } from "./assignment-delivery";
import { useActiveDeliveries } from "@/lib/api/business-functions";
import { DeliveryStatus } from "@/components/work-products/delivery-status";
import { useMemo, useState } from "react";
import { LayoutGrid } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import type { WorkProductHistoryOutcome, WorkProductListItem } from "@hindsightai/shared";
import { cn, RelativeTime, Tabs, TabsList, TabsTrigger, TabsContent } from "@hindsightai/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { usePipelines } from "@/lib/api/pipelines";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { formatMeasureValue } from "@/lib/format";
import { useWorkProducts } from "@/lib/api/work-products";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";
import { showsGallery } from "@/lib/traits";
import { ReadingMark } from "@/components/work-products/reading-mark";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { teamHref, workProductHref } from "@/components/nav-items";
import { cardLine, fieldRows, newestFacts, passesWork, WORK_FILTERS, workLanes, workTabs, type WorkFilter, type WorkLane, type WorkTab } from "./work-board";
import { WorkHistory } from "./work-history";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";

const ACTIVE_LIMIT = 500;
const EMPTY_ITEMS: WorkProductListItem[] = [];

function boardHref(path: string, history: boolean, typeId?: string, outcome: WorkProductHistoryOutcome = "all") {
  const params = new URLSearchParams();
  if (history) params.set("view", "history");
  if (typeId) params.set("type", typeId);
  if (history && outcome !== "all") params.set("outcome", outcome);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/**
 * The Work page. Spec 2026-11-03, section 4.
 *
 * One tab for each work product type of the team. The lanes are the type's stages, in order, each with its owner.
 * A card is one work product: its title, one line from its fields, its tasks done of its tasks so far, the agent
 * working on it now, and the flags Waiting on you and Blocked. A card in the last stage shows its newest facts.
 * A card opens the work product's page. The Task Board shows the tasks behind the cards.
 */
export function WorkBoardPage({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("workBoard");
  const teams = useTeams(company.id);
  const functions = useBusinessFunctions(company.id);
  const team = teams.data?.items.find((candidate) => candidate.slug === teamSlug);
  const teamId = team?.id;
  const params = useSearchParams();
  const requestedFunction = params.get("function");
  const teamFunctions = useMemo(() => functions.data?.items.filter(fn => fn.teamId === teamId && (!requestedFunction || fn.id === requestedFunction)) ?? [], [functions.data, teamId, requestedFunction]);
  const router = useRouter();
  const history = params.get("view") === "history";
  const typeId = params.get("type");
  const selectedOutcome = params.get("outcome");
  const outcome = selectedOutcome === "stopped" || selectedOutcome === "completed" ? selectedOutcome : "all";
  const pipelines = usePipelines(company.id, !history);
  const scopedFunction = teamFunctions.find(fn => fn.id === requestedFunction);
  const candidates = scopedFunction ? [scopedFunction] : teamFunctions;
  const deliveries = useActiveDeliveries(company.id, history ? [] : candidates
    .filter(fn => fn.deliverableTypes.some(t => t.completedBy === "internal_assignment" && (!typeId || t.id === typeId)))
    .map(fn => fn.id));
  const scopedType = scopedFunction?.deliverableTypes.find(type => type.id === typeId);
  const open = useWorkProducts(company.id, { teamId, functionId: scopedFunction?.id, typeId: scopedType?.id, open: true, limit: ACTIVE_LIMIT }, !history && teamId !== undefined);
  const [filter, setFilter] = useState<WorkFilter>("all");
  const results = open.data?.items ?? EMPTY_ITEMS;
  const openIds = new Set(results.map(item => item.id));
  const active = deliveries.map(delivery => ({
    ...delivery,
    outputs: delivery.outputs.filter(item => !item.workProductId || openIds.has(item.workProductId)),
  }));
  const linked = new Set(active.flatMap(d => d.outputs.map(o => o.workProductId)));
  const items = linked.size ? results.filter(item => !linked.has(item.id)) : results;
  const tabs = useMemo(() => workTabs(teamFunctions, pipelines.data?.items ?? [], history ? undefined : items), [teamFunctions, pipelines.data, history, items]);

  const header = <PageHeader title={t("title")} crumbs={team ? [{ label: team.name }] : undefined} />;
  const queries = team && !history ? [teams, functions, pipelines, open] : [teams, functions];
  const initialFailure = queries.find((query) => query.error && query.data === undefined);
  if (initialFailure) {
    return (
      <PageContainer>
        {header}
        <ErrorState error={initialFailure.error} onRetry={() => void initialFailure.refetch()} />
      </PageContainer>
    );
  }
  if (queries.some((query) => query.isPending)) {
    return (
      <PageContainer>
        {header}
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (!team) {
    return (
      <PageContainer>
        {header}
        <EmptyState icon={LayoutGrid} title={t("noTeam")} description={t("noTeamDetail")} />
      </PageContainer>
    );
  }

  const refreshFailure = queries.find((query) => query.error);
  const chosen = tabs.find((tab) => tab.type.id === typeId) ?? tabs[0] ?? null;

  const path = teamHref(company.slug, team.slug, "work");
  const single = !history && tabs.length === 1 && items.length < ACTIVE_LIMIT;
  const board = chosen && !history ? (
    <TypeBoard key={chosen.type.id} tab={chosen} items={items.filter((item) => item.type.id === chosen.type.id)} filter={filter} onFilter={setFilter} slug={company.slug} galleryHref={chosen.type.isDeliverable && teamFunctions.some(showsGallery) ? teamHref(company.slug, team.slug, "published") : null} />
  ) : null;
  const firstDeclared = teamFunctions.find((fn) => fn.deliverableTypes.length)?.deliverableTypes[0];
  const navLink = "rounded px-3 py-1 text-[12.5px] font-medium transition-colors hover:bg-muted aria-[current=page]:bg-foreground aria-[current=page]:text-background";

  return (
    <PageContainer>
      {header}
      {refreshFailure && <ErrorState error={refreshFailure.error} onRetry={() => void refreshFailure.refetch()} />}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-semibold text-foreground">
            {history ? t("history") : single && chosen ? chosen.type.label : t(items.length >= ACTIVE_LIMIT ? "displayedHeading" : "heading", { count: items.length })}
          </h2>
          {!history && items.length >= ACTIVE_LIMIT && <p className="mt-1 text-[13px] text-muted-foreground">{t("displayedCounts")}</p>}
        </div>
        <nav className="flex flex-wrap rounded-md border border-border p-0.5" aria-label={t("views")}>
          <Link href={path} aria-current={!history ? "page" : undefined} className={navLink}>{t("inProgress")}</Link>
          <Link href={boardHref(path, true, chosen?.type.id ?? firstDeclared?.id, history ? outcome : "all")} aria-current={history ? "page" : undefined} className={navLink}>{t("history")}</Link>
          <Link href={teamHref(company.slug, team.slug, "board")} className={navLink}>{t("taskBoard")}</Link>
        </nav>
      </header>

      {active.map(delivery => <AssignmentDelivery key={delivery.identifier} slug={company.slug} delivery={delivery} />)}
      {deliveries.length > 0 && items.length === 0 ? null : chosen === null ? (
        <EmptyState icon={LayoutGrid} title={t(firstDeclared ? "noActiveWork" : "noTypes")} description={t(firstDeclared ? "noActiveDetail" : "noTypesDetail")} />
      ) : single ? board : (
        <Tabs value={chosen.type.id} onValueChange={(id) => router.push(boardHref(path, history, id, outcome), { scroll: false })}>
          <TabsList className="flex h-auto flex-wrap justify-start gap-1 rounded-none border-b border-border bg-transparent p-0" aria-label={t("types")}>
            {tabs.map((tab) => (
              <TabsTrigger
                key={tab.type.id}
                value={tab.type.id}
                className="-mb-px gap-1 rounded-none border-b-2 border-transparent px-3 py-2 text-[13px] data-[state=active]:border-foreground data-[state=active]:shadow-none"
              >
                {tab.type.label}
                {!history && <span className="tabular-nums opacity-70">{items.filter((item) => item.type.id === tab.type.id).length}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={chosen.type.id} className="mt-4">
            {history ? (
              <WorkHistory companyId={company.id} teamId={team.id} typeId={chosen.type.id} slug={company.slug} outcome={outcome} onOutcomeChange={(next) => router.push(boardHref(path, true, chosen.type.id, next), { scroll: false })} />
            ) : (
              board
            )}
          </TabsContent>
        </Tabs>
      )}
    </PageContainer>
  );
}

function TypeBoard({ tab, items, filter, onFilter, slug, galleryHref }: { tab: WorkTab; items: WorkProductListItem[]; filter: WorkFilter; onFilter: (next: WorkFilter) => void; slug: string; galleryHref: string | null }) {
  const t = useTranslations("workBoard");
  // Always leave a way back to All when a live update empties the selected filter.
  const filters = WORK_FILTERS.map(key => ({
    key, count: items.filter(item => passesWork(item, key)).length,
  })).filter(({ key, count }) => key === "all" || key === filter || (count > 0 && count < items.length));
  const lanes = useMemo(() => workLanes(tab.stages, items.filter((item) => passesWork(item, filter))), [tab.stages, items, filter]);

  return (
    <div className="flex flex-col gap-4">
      {filters.length > 1 && <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterBoard")}>
        {filters.map(({ key, count }) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => onFilter(key)}
            className={cn("rounded-full border px-3 py-1 text-[12px] transition-colors", filter === key ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground")}
          >
            {t(`filter.${key}`)} <span className="tabular-nums opacity-70">{count}</span>
          </button>
        ))}
      </div>}

      {/* The lanes scroll sideways and the page does not, as on the Task Board. */}
      <div className="max-h-[calc(100vh-14rem)] overflow-auto px-px pb-2" data-testid="work-board">
        <div className="flex min-w-max items-stretch gap-3">
          {lanes.map((lane) => (
            <Lane shared={tab.type.completedBy === "internal_assignment"} key={lane.key} lane={lane} slug={slug} galleryHref={galleryHref} declared={tab.type.fields} />
          ))}
        </div>
      </div>
    </div>
  );
}

function Lane({ lane, slug, galleryHref, declared, shared }: { shared: boolean; lane: WorkLane; slug: string; galleryHref: string | null; declared: WorkTab["type"]["fields"] }) {
  const t = useTranslations("workBoard");
  const headingId = `work-lane-${lane.key}`;
  const pendingDelivery = lane.terminal && lane.cards.length > 0 && lane.cards.every(card =>
    card.outcome?.publicationExpected && card.outcome.open && card.outcome.status !== "published");
  return (
    <section aria-labelledby={headingId} data-work-lane={lane.key} className="flex w-[248px] shrink-0 flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
      <div className="sticky top-0 z-10 -mx-3 -mt-3 rounded-t-lg border-b border-border/60 bg-card px-3 pb-2.5 pt-3">
        <div className="flex items-center gap-2">
          <span className={cn("size-1.5 shrink-0 rounded-full", lane.terminal ? "bg-muted-foreground" : "bg-primary")} aria-hidden />
          <h3 id={headingId} className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {pendingDelivery ? t("pendingDelivery") : lane.stage?.name ?? t("noStage")}
          </h3>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{lane.terminal ? t("openCount", { count: lane.cards.length }) : lane.cards.length}</span>
        </div>
        {!shared && lane.stage?.ownerAgentName ? <p className="mt-1 truncate pl-3.5 text-[11px] text-muted-foreground">{t("owner", { name: lane.stage.ownerAgentName })}</p> : null}
      </div>
      {lane.cards.length > 0 && (
        <ul className="flex flex-col gap-2">
          {lane.cards.map((item) => (
            <WorkProductCard key={item.id} item={item} slug={slug} terminal={lane.terminal} declared={declared} />
          ))}
        </ul>
      )}
      {lane.terminal && galleryHref ? (
        <Link href={galleryHref} className="px-1 text-center text-[12px] font-medium text-primary hover:underline">
          {t("seeAll")}
        </Link>
      ) : null}
    </section>
  );
}

const TAG_TONE = { waiting: "bg-warning/15 text-warning-text", blocked: "bg-danger/10 text-danger-text" } as const;

function Tag({ tone, children }: { tone: keyof typeof TAG_TONE; children: React.ReactNode }) {
  return <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-semibold", TAG_TONE[tone])}>{children}</span>;
}

/** The dot beside the agent working now. A solid dot under the pulse, so the signal stays for a person who asked for less motion. */
export function PulseDot() {
  return (
    <span className="relative flex size-2 shrink-0 items-center justify-center" aria-hidden>
      <span className="absolute inline-flex size-2 animate-ping rounded-full bg-success opacity-75 motion-reduce:hidden" />
      <span className="relative inline-flex size-2 rounded-full bg-success" />
    </span>
  );
}

function WorkProductCard({ item, slug, terminal, declared }: { item: WorkProductListItem; slug: string; terminal: boolean; declared: WorkTab["type"]["fields"] }) {
  const t = useTranslations("workBoard");
  const title = item.preview?.title?.trim() || item.title;
  const line = cardLine(fieldRows(item.fields, declared, t("yes"), t("no")), title);
  const facts = terminal ? newestFacts(item.latestFacts) : [];
  const { done, total } = item.tasks;
  return (
    <li data-testid="work-card" className="rounded-lg border border-border bg-background">
      <Link href={workProductHref(slug, item.id)} className="flex flex-col gap-2 p-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40">
        {item.flags.waitingOnYou || item.flags.blocked ? (
          <span className="flex flex-wrap gap-1.5">
            {item.flags.waitingOnYou ? <Tag tone="waiting">{t("filter.waiting")}</Tag> : null}
            {item.flags.blocked ? <Tag tone="blocked">{t("filter.blocked")}</Tag> : null}
          </span>
        ) : null}
        <span className="line-clamp-2 text-[12.5px] font-medium leading-[1.35] text-foreground">{title}</span>
        {item.flags.revising && !item.flags.waitingOnYou && <span className="text-xs text-muted-foreground">{t("revising")}</span>}
        {terminal && item.outcome && <span className="text-xs text-muted-foreground"><DeliveryStatus item={item} fallback={null} /></span>}
        {line && !(total === 1 && item.workingNow?.task) ? <span className="truncate text-[11.5px] text-muted-foreground">{line}</span> : null}
        {item.flags.blocked && item.flags.blockedReason ? (
          <span data-testid="card-blocked-reason" className="line-clamp-2 text-[11.5px] text-danger-text">
            {renderBlockedSentence(item.flags.blockedReason)}
          </span>
        ) : null}
        {facts.length > 0 ? (
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            {facts.map((fact) => (
              <span key={fact.id} className="flex flex-col text-[11px] text-muted-foreground">
                {fact.measureName}
                <b className="text-[12.5px] font-semibold tabular-nums text-foreground">{formatMeasureValue(fact.value, fact.unit, fact.currency)}</b>
                {fact.early ? <ReadingMark fact={fact} /> : null}
              </span>
            ))}
          </span>
        ) : null}
        {total > 1 && !terminal ? (
          <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <span className="tabular-nums">{t("tasksDone", { done, total })}</span>
          </span>
        ) : null}
        {item.workingNow?.task && item.workingNow.task.title !== item.title && (
          <span className="line-clamp-2 text-xs text-muted-foreground">{item.workingNow.task.title}</span>
        )}
        {item.workingNow ? (
          <span className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
            <PulseDot />
            <AgentAvatar id={item.workingNow.agent.id} name={item.workingNow.agent.name} size="xs" />
            <span className="min-w-0 flex-1 truncate">{t("isWorking", { name: item.workingNow.agent.name })}</span>
            <RelativeTime at={item.workingNow.since} className="shrink-0 text-[11px]" />
          </span>
        ) : null}
      </Link>
    </li>
  );
}

"use client";

import { useMemo, useState } from "react";
import { LayoutGrid } from "lucide-react";
import { useTranslations } from "next-intl";
import type { WorkProductListItem } from "@hindsight-os/shared";
import { cn, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { usePipelines } from "@/lib/api/pipelines";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { formatMeasureValue } from "@/lib/format";
import { useWorkProducts } from "@/lib/api/work-products";
import { useTeamWork } from "@/lib/team-work";
import { ReadingMark } from "@/components/work-products/reading-mark";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { teamHref } from "@/components/nav-items";
import { cardLine, fieldRows, isOpenWork, newestFacts, passesWork, WORK_FILTERS, workLanes, workTabs, type WorkFilter, type WorkLane, type WorkTab } from "./work-board";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";

/** The work products sent out or closed that the last lanes show. The gallery keeps the full list. */
const FINISHED_SHOWN = 60;

/** The path of one work product's page. */
export const workProductHref = (slug: string, workProductId: string): string => `/c/${slug}/work/${workProductId}`;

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
  const { work, isPending, error, refetch } = useTeamWork(company.id);
  const team = work.find((candidate) => candidate.team.slug === teamSlug);
  const teamId = team?.team.id;
  const pipelines = usePipelines(company.id);
  const open = useWorkProducts(company.id, { teamId, open: true, limit: 500 }, teamId !== undefined);
  const finished = useWorkProducts(company.id, { teamId, open: false, limit: FINISHED_SHOWN }, teamId !== undefined);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [filter, setFilter] = useState<WorkFilter>("all");

  const items = useMemo(() => [...(open.data?.items ?? []), ...(finished.data?.items ?? [])], [open.data, finished.data]);
  const tabs = useMemo(() => (team ? workTabs(team.functions, pipelines.data?.items ?? [], items) : []), [team, pipelines.data, items]);

  const header = <PageHeader title={t("title")} crumbs={team ? [{ label: team.team.name }] : undefined} />;
  if (isPending || (team && (open.isPending || pipelines.isPending))) {
    return (
      <PageContainer>
        {header}
        <CardSkeleton />
      </PageContainer>
    );
  }
  const failed = error ?? open.error ?? pipelines.error;
  if (failed) {
    return (
      <PageContainer>
        {header}
        <ErrorState error={failed} onRetry={() => void (error ? refetch() : open.error ? open.refetch() : pipelines.refetch())} />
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

  const chosen = tabs.find((tab) => tab.type.id === typeId) ?? tabs[0] ?? null;
  const inFlight = items.filter(isOpenWork).length;

  return (
    <PageContainer>
      {header}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-semibold text-foreground">{t("heading", { count: inFlight })}</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">{t("opensWorkProduct")}</p>
        </div>
        <div className="flex rounded-md border border-border p-0.5" role="group" aria-label={t("views")}>
          <span aria-current="page" className="rounded bg-foreground px-3 py-1 text-[12.5px] font-medium text-background">
            {t("byStage")}
          </span>
          <Link href={teamHref(company.slug, team.team.slug, "board")} className="rounded px-3 py-1 text-[12.5px] font-medium text-foreground transition-colors hover:bg-muted">
            {t("taskBoard")}
          </Link>
        </div>
      </header>

      {chosen === null ? (
        <EmptyState icon={LayoutGrid} title={t("noTypes")} description={t("noTypesDetail")} />
      ) : (
        <>
          {tabs.length > 0 ? (
            <div className="flex flex-wrap gap-1 border-b border-border" role="tablist" aria-label={t("types")}>
              {tabs.map((tab) => {
                const on = tab.type.id === chosen.type.id;
                return (
                  <button
                    key={tab.type.id}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => setTypeId(tab.type.id)}
                    className={cn("-mb-px border-b-2 px-3 py-2 text-[13px] font-medium transition-colors", on ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
                  >
                    {tab.type.label} <span className="tabular-nums opacity-70">{items.filter((item) => item.type.id === tab.type.id).length}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <TypeBoard key={chosen.type.id} tab={chosen} items={items.filter((item) => item.type.id === chosen.type.id)} filter={filter} onFilter={setFilter} slug={company.slug} galleryHref={chosen.type.isDeliverable && team.showsGallery ? teamHref(company.slug, team.team.slug, "published") : null} />
        </>
      )}
    </PageContainer>
  );
}

function TypeBoard({ tab, items, filter, onFilter, slug, galleryHref }: { tab: WorkTab; items: WorkProductListItem[]; filter: WorkFilter; onFilter: (next: WorkFilter) => void; slug: string; galleryHref: string | null }) {
  const t = useTranslations("workBoard");
  const lanes = useMemo(() => workLanes(tab.stages, items.filter((item) => passesWork(item, filter))), [tab.stages, items, filter]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterBoard")}>
        {WORK_FILTERS.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => onFilter(key)}
            className={cn("rounded-full border px-3 py-1 text-[12px] transition-colors", filter === key ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground")}
          >
            {t(`filter.${key}`)} <span className="tabular-nums opacity-70">{items.filter((item) => passesWork(item, key)).length}</span>
          </button>
        ))}
      </div>

      {/* The lanes scroll sideways and the page does not, as on the Task Board. */}
      <div className="max-h-[calc(100vh-14rem)] overflow-auto px-px pb-2" data-testid="work-board">
        <div className="flex min-w-max items-start gap-3">
          {lanes.map((lane) => (
            <Lane key={lane.key} lane={lane} slug={slug} galleryHref={galleryHref} declared={tab.type.fields} />
          ))}
        </div>
      </div>
    </div>
  );
}

function Lane({ lane, slug, galleryHref, declared }: { lane: WorkLane; slug: string; galleryHref: string | null; declared: WorkTab["type"]["fields"] }) {
  const t = useTranslations("workBoard");
  const headingId = `work-lane-${lane.key}`;
  return (
    <section aria-labelledby={headingId} data-work-lane={lane.key} className="flex w-[248px] shrink-0 flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
      <div className="sticky top-0 z-10 -mx-3 -mt-3 rounded-t-lg border-b border-border/60 bg-card px-3 pb-2.5 pt-3">
        <div className="flex items-center gap-2">
          <span className={cn("size-1.5 shrink-0 rounded-full", lane.terminal ? "bg-success" : "bg-primary")} aria-hidden />
          <h3 id={headingId} className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {lane.stage?.name ?? t("noStage")}
          </h3>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{lane.cards.length}</span>
        </div>
        {lane.stage?.ownerAgentName ? <p className="mt-1 truncate pl-3.5 text-[11px] text-muted-foreground">{t("owner", { name: lane.stage.ownerAgentName })}</p> : null}
      </div>
      {lane.cards.length === 0 ? (
        <p className="px-1 py-3 text-center text-[12px] text-muted-foreground">{t("emptyLane")}</p>
      ) : (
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
  const line = cardLine(fieldRows(item.fields, declared, t("yes"), t("no")), item.title);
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
        <span className="line-clamp-2 text-[12.5px] font-medium leading-[1.35] text-foreground">{item.title}</span>
        {line ? <span className="truncate text-[11.5px] text-muted-foreground">{line}</span> : null}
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
        {total > 0 && !terminal ? (
          <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <span className="tabular-nums">{t("tasksDone", { done, total })}</span>
            <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className="block h-full rounded-full bg-primary" style={{ width: `${(done / total) * 100}%` }} />
            </span>
          </span>
        ) : null}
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

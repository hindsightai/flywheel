"use client";

import { useMemo, useState } from "react";
import { Columns3 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BusinessFunction, Case, Pipeline, PipelineStage, Routine, RoutineRun } from "@hindsight-os/shared";
import { cn, Identity, RelativeTime, SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { usePipelines } from "@/lib/api/cases";
import { useRoutineRuns, useRoutines } from "@/lib/api/routines";
import { formatTime } from "@/lib/format";
import { isDeliverable, isReviewable, useTeamWork, type TypeIndex } from "@/lib/team-work";
import { askKind } from "@/lib/work-item";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { reviewHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";

/** The five ways the board is read. `all` is the board as it stands. */
const FILTERS = ["all", "waiting", "deliverables", "products", "blocked"] as const;
type BoardFilter = (typeof FILTERS)[number];

/** A column with nothing in it still needs an id, and a work item with no stage still needs a column. */
const NO_STAGE = "no-stage";

/**
 * The Task Board.
 *
 * One column per stage of the chosen function's pipeline, in the order somebody drew them. A card is one open
 * work item: what it is, what holds it, who has it, how long it has been in the stage. The rail's Task Board row
 * opened the raw case table before this page existed.
 *
 * The columns are the function's own stages, read from the pipeline. They are not a fixed set: a function that
 * draws four stages gets four columns, and a work item that sits in no stage gets its own column rather than
 * being dropped.
 *
 * Under the columns, the routines that ran today. A stage with nothing in it is usually a routine that skipped,
 * so the two are read together.
 */
export function TaskBoardPage({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("taskBoard");
  const { work, types, isPending, error, refetch } = useTeamWork(company.id);
  const pipelines = usePipelines(company.id);
  const [functionId, setFunctionId] = useState<string | null>(null);
  const [filter, setFilter] = useState<BoardFilter>("all");

  const team = work.find((candidate) => candidate.team.slug === teamSlug);

  if (isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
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
        <EmptyState icon={Columns3} title={t("noTeam")} description={t("noTeamDetail")} />
      </PageContainer>
    );
  }

  // Only a function with stages has a board. A function still setting up has none, and gets no chip.
  const staged = team.functions.filter((fn) => fn.pipelineId !== null);
  const chosen = staged.find((fn) => fn.id === functionId) ?? staged[0] ?? null;
  const pipeline = chosen?.pipelineId ? (pipelines.data?.items.find((entry) => entry.id === chosen.pipelineId) ?? null) : null;

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />

      <header>
        <h2 className="text-[20px] font-semibold text-foreground">{t("heading", { count: team.boardCount })}</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{t("byStage")}</p>
      </header>

      {staged.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterByFunction")}>
          {staged.map((fn) => (
            <Chip
              key={fn.id}
              active={chosen?.id === fn.id}
              onClick={() => setFunctionId(fn.id)}
              label={fn.name}
              count={team.items.filter((item) => item.businessFunctionId === fn.id && item.status === "open").length}
            />
          ))}
        </div>
      ) : null}

      {pipeline === null || chosen === null ? (
        <EmptyState icon={Columns3} title={t("noStages")} description={t("noStagesDetail")} />
      ) : (
        <Board company={{ id: company.id, slug: company.slug }} fn={chosen} pipeline={pipeline} items={team.items} types={types} filter={filter} onFilter={setFilter} />
      )}

      <RoutineWork companyId={company.id} functionIds={new Set(team.functions.map((fn) => fn.id))} />
    </PageContainer>
  );
}

/** Does this work item pass the chip the person pressed? */
function passes(item: Case, filter: BoardFilter, types: TypeIndex): boolean {
  if (filter === "waiting") return item.asks !== null;
  if (filter === "deliverables") return isDeliverable(item, types);
  if (filter === "products") return !isDeliverable(item, types);
  if (filter === "blocked") return item.blockers.length > 0;
  return true;
}

function Board({
  company,
  fn,
  pipeline,
  items,
  types,
  filter,
  onFilter,
}: {
  company: { id: string; slug: string };
  fn: BusinessFunction;
  pipeline: Pipeline;
  items: readonly Case[];
  types: TypeIndex;
  filter: BoardFilter;
  onFilter: (next: BoardFilter) => void;
}) {
  const t = useTranslations("taskBoard");
  const open = useMemo(() => items.filter((item) => item.businessFunctionId === fn.id && item.status === "open"), [items, fn.id]);
  const shown = useMemo(() => open.filter((item) => passes(item, filter, types)), [open, filter, types]);
  const stages = useMemo(() => [...pipeline.stages].sort((a, b) => a.position - b.position), [pipeline.stages]);
  const unstaged = shown.filter((item) => item.stageId === null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterByState")}>
        {FILTERS.map((key) => (
          <Chip key={key} active={filter === key} onClick={() => onFilter(key)} label={t(`filter.${key}`)} count={open.filter((item) => passes(item, key, types)).length} />
        ))}
      </div>

      {/* Six stages do not fit a laptop at a readable width, so the columns scroll sideways and the page does not. */}
      <div className="-mx-6 overflow-x-auto px-6 pb-2" data-testid="task-board">
        <div className="flex min-w-max items-start gap-3">
          {unstaged.length > 0 ? <Column id={NO_STAGE} name={t("noStage")} tone="idle" items={unstaged} company={company} fn={fn} types={types} /> : null}
          {stages.map((stage) => (
            <Column key={stage.id} id={stage.id} name={stage.name} tone={toneOf(stage, shown)} items={shown.filter((item) => item.stageId === stage.id)} company={company} fn={fn} types={types} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** What the column's dot says: amber while it holds something a person owes, green at the end of the line, blue while work moves. */
type Tone = "waiting" | "done" | "running" | "idle";

function toneOf(stage: PipelineStage, items: readonly Case[]): Tone {
  const mine = items.filter((item) => item.stageId === stage.id);
  if (mine.some((item) => item.asks !== null || item.blockers.length > 0)) return "waiting";
  if (stage.isTerminal) return "done";
  return mine.length > 0 ? "running" : "idle";
}

const DOT: Record<Tone, string> = {
  waiting: "bg-warning",
  done: "bg-success",
  running: "bg-primary",
  idle: "bg-muted-foreground/40",
};

function Column({
  id,
  name,
  tone,
  items,
  company,
  fn,
  types,
}: {
  id: string;
  name: string;
  tone: Tone;
  items: readonly Case[];
  company: { id: string; slug: string };
  fn: BusinessFunction;
  types: TypeIndex;
}) {
  const t = useTranslations("taskBoard");
  return (
    <section
      aria-labelledby={`board-column-${id}`}
      data-board-column={id}
      className={cn("flex w-[248px] shrink-0 flex-col gap-2.5 rounded-lg border bg-card p-3", tone === "waiting" ? "border-warning/40" : "border-border")}
    >
      <div className="flex items-center gap-2 border-b border-border/60 pb-2.5">
        <span className={cn("size-1.5 shrink-0 rounded-full", DOT[tone])} aria-hidden />
        <h3 id={`board-column-${id}`} className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {name}
        </h3>
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="px-1 py-3 text-center text-[12px] text-muted-foreground">{t("emptyColumn")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <WorkCard key={item.id} item={item} company={company} fn={fn} types={types} />
          ))}
        </ul>
      )}
    </section>
  );
}

function WorkCard({ item, company, fn, types }: { item: Case; company: { id: string; slug: string }; fn: BusinessFunction; types: TypeIndex }) {
  const t = useTranslations("taskBoard");
  const kind = askKind(item.asks);
  // Work a person looks at opens in the review screen. Everything else opens on its own work item.
  const href = isReviewable(item, types, fn) ? reviewHref(company.slug, item.id) : `/c/${company.slug}/cases/${item.id}`;
  const blocker = item.blockers[0];

  return (
    <li className="rounded-lg border border-border bg-background">
      <Link href={href} className="flex flex-col gap-2 p-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40">
        <span className="line-clamp-2 text-[12.5px] font-medium leading-[1.35] text-foreground">{item.title}</span>
        {kind !== null || blocker ? (
          <span className="flex flex-wrap gap-1.5">
            {kind !== null ? <Tag tone="waiting">{t(`verb.${kind}`)}</Tag> : null}
            {blocker ? <Tag tone="blocked">{blocker.cause}</Tag> : null}
          </span>
        ) : null}
        <span className="flex items-center gap-2">
          {item.claimedByAgentId && item.claimedByAgentName ? (
            <>
              <Identity id={item.claimedByAgentId} name={item.claimedByAgentName} size="xs" />
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">{item.claimedByAgentName}</span>
            </>
          ) : (
            <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">{t("unclaimed")}</span>
          )}
          {/* The stage's own clock, not the work item's: how long it has sat where it is. */}
          <RelativeTime at={item.enteredStageAt ?? item.createdAt} className="shrink-0 text-[11px] text-muted-foreground" />
        </span>
      </Link>
    </li>
  );
}

function Tag({ tone, children }: { tone: "waiting" | "blocked"; children: React.ReactNode }) {
  return (
    <span className={cn("rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold", tone === "waiting" ? "bg-warning/15 text-warning" : "bg-danger/10 text-danger")}>{children}</span>
  );
}

/** Midnight in the reader's own clock, so "today" means their today. */
const startOfToday = (now: number): number => new Date(new Date(now).setHours(0, 0, 0, 0)).getTime();

/**
 * The routines that ran today, for this team's functions.
 *
 * A stage with nothing in it is read with this list: a routine that skipped is why no work started. Every run
 * says what it did, so a skip reads as a skip rather than as silence.
 */
function RoutineWork({ companyId, functionIds }: { companyId: string; functionIds: ReadonlySet<string> }) {
  const t = useTranslations("taskBoard");
  const routines = useRoutines(companyId);
  const runs = useRoutineRuns(companyId);
  const mine = useMemo(() => {
    const owned = new Set((routines.data?.items ?? []).filter((row: Routine) => row.businessFunctionId !== null && functionIds.has(row.businessFunctionId)).map((row: Routine) => row.id));
    const since = startOfToday(Date.now());
    return (runs.data?.items ?? []).filter((run: RoutineRun) => owned.has(run.routineId) && Date.parse(run.createdAt) >= since).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [routines.data, runs.data, functionIds]);

  return (
    <section className="flex flex-col gap-3">
      <SectionLabel count={mine.length}>{t("routineWork")}</SectionLabel>
      {mine.length === 0 ? (
        <p className="rounded-lg border border-border bg-card p-[17px] text-[13px] text-muted-foreground">{t("noRuns")}</p>
      ) : (
        <ul data-testid="routine-runs" className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card px-[17px]">
          {mine.map((run) => (
            <li key={run.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-[200px] flex-1">
                <div className="text-[13px] font-medium text-foreground">{run.routineName}</div>
                {run.detail ? <p className="mt-0.5 text-[12px] text-muted-foreground">{run.detail}</p> : null}
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[12px] font-medium tabular-nums text-foreground">{formatTime(run.createdAt)}</div>
                <div className={cn("text-[11.5px]", run.outcome === "refused" ? "text-danger" : run.outcome === "skipped" ? "text-warning" : "text-muted-foreground")}>{t(`outcome.${run.outcome}`)}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Chip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn("rounded-full border px-3 py-1 text-[12px] transition-colors", active ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground")}
    >
      {label} <span className="tabular-nums opacity-70">{count}</span>
    </button>
  );
}

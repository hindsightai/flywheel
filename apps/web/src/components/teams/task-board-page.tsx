"use client";

import { useEffect, useMemo, useState, type DragEvent } from "react";
import { Columns3 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Actor, BusinessFunction, PipelineStage, PipelineTransition, Routine, RoutineRun, Task } from "@hindsight-os/shared";
import { cn, Identity, RelativeTime, SectionLabel, TaskStatusGlyph } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { usePipelines } from "@/lib/api/pipelines";
import { useRoutineRuns, useRoutines } from "@/lib/api/routines";
import { useMoveTaskToStage } from "@/lib/api/teams";
import { formatTime } from "@/lib/format";
import { boardCards, isReviewable, onBoard, openCardCount, useTeamWork, type TypeIndex } from "@/lib/team-work";
import { reviewsItsOutput } from "@/lib/traits";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useActorLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { reviewHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { TaskTree } from "@/components/tasks/task-tree";
import { AFTER_SHOWN, afterOf, boardLanes, isBlocked, nextStages, shownStatus, type AskVerb, type BoardCard, type BoardLane } from "./board-lanes";

/** The three ways the board is read. `all` is the board as it stands. Each chip counts cards the columns hold. */
const FILTERS = ["all", "waiting", "blocked"] as const;
type BoardFilter = (typeof FILTERS)[number];

/** Three views: lanes, a lane per agent, and every task of the function under its parent. */
const VIEWS = ["lanes", "agents", "tree"] as const;
type BoardView = (typeof VIEWS)[number];

/** A dragged card carries its task id under this type, so a drop from elsewhere is ignored. */
const DRAG_TYPE = "application/x-hos-task";

/**
 * The Task Board.
 *
 * While a function sets up, four lanes: blocked, waiting on you, an agent is on it, settled. While it runs with
 * stages, one column per stage of the function. While it runs with no stages, one column per task status: To
 * do, In progress, In review, Done. A done task stays in its last column. The standing task does not show.
 * A card is one task, or the versions of one identity: its status glyph, what it is, the ask, the earlier task it
 * waits for or the stall, the agent's face, how long it has sat where it is. A card drags to a stage along an
 * edge the function draws.
 *
 * A team with more than one function shows one board at a time and a chip per function. One board per function
 * on one page was the other choice; the chips were already here and keep the columns at a readable width.
 *
 * Under the columns, the routines that ran today. A stage with nothing in it is usually a routine that skipped,
 * so the two are read together.
 */
export function TaskBoardPage({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("taskBoard");
  const { work, types, isPending, error, refetch } = useTeamWork(company.id);
  const pipelines = usePipelines(company.id);
  // Warms the agents cache with the first request, so the names arrive with the cards and not one round trip later.
  useAgents(company.id);
  const [functionId, setFunctionId] = useState<string | null>(null);
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [view, setView] = useState<BoardView>("lanes");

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

  // Every function has a board. One with no pipeline has the four lanes that need no stage.
  const withBoard = team.functions;
  // A function that sets up comes first: its four lanes are what a new team looks at first.
  const chosen = withBoard.find((fn) => fn.id === functionId) ?? withBoard.find((fn) => fn.status === "setting_up") ?? withBoard[0] ?? null;
  const pipeline = chosen?.pipelineId ? (pipelines.data?.items.find((entry) => entry.id === chosen.pipelineId) ?? null) : null;

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />

      {withBoard.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterByFunction")}>
          {withBoard.map((fn) => (
            <Chip
              key={fn.id}
              active={chosen?.id === fn.id}
              onClick={() => setFunctionId(fn.id)}
              label={fn.name}
              count={team.items.filter((item) => item.businessFunctionId === fn.id && onBoard(item, fn) && item.status !== "done" && item.status !== "cancelled").length}
            />
          ))}
        </div>
      ) : null}

      {chosen === null ? (
        <EmptyState icon={Columns3} title={t("noStages")} description={t("noStagesDetail")} />
      ) : (
        <Board
          key={chosen.id}
          onView={setView}
          company={{ id: company.id, slug: company.slug }}
          fn={chosen}
          stages={pipeline?.stages ?? []}
          transitions={pipeline?.transitions ?? []}
          items={team.items}
          waiting={team.waitingTaskIds}
          changing={team.changingTaskIds}
          verbs={team.waitingVerbs}
          types={types}
          agentIds={team.team.agentIds}
          filter={filter}
          onFilter={setFilter}
          view={view}
        />
      )}

      <RoutineWork company={{ id: company.id, slug: company.slug }} functionIds={new Set(team.functions.map((fn) => fn.id))} />
    </PageContainer>
  );
}

/** Does this card pass the chip the person pressed? */
function passes(card: BoardCard, filter: BoardFilter): boolean {
  if (filter === "waiting") return card.state === "waiting";
  if (filter === "blocked") return card.blocked;
  return true;
}

/** One lane per agent on the team, in the team's order, then any other agent a card names, then nobody. */
function agentLanes(cards: readonly BoardCard[], agentIds: readonly string[], label: (actor: Actor) => string | null, nobody: string): BoardLane[] {
  const ids = [...agentIds];
  for (const card of cards) if (card.agentId !== null && !ids.includes(card.agentId)) ids.push(card.agentId);
  const lanes: BoardLane[] = ids.map((id) => ({ key: id, name: label({ kind: "agent", id }) ?? id, tone: "agent", stageId: null, cards: cards.filter((card) => card.agentId === id) }));
  lanes.push({ key: "nobody", name: nobody, tone: "stage", stageId: null, cards: cards.filter((card) => card.agentId === null) });
  return lanes;
}

function Board({
  company,
  fn,
  stages,
  transitions,
  items,
  waiting,
  changing,
  verbs,
  types,
  agentIds,
  filter,
  onFilter,
  view,
  onView,
}: {
  company: { id: string; slug: string };
  fn: BusinessFunction;
  stages: readonly PipelineStage[];
  /** The edges between the stages. A card moves along one. */
  transitions: readonly PipelineTransition[];
  items: readonly Task[];
  /** The tasks the waiting queue holds. The chip and the lane count these, as the rail does. */
  waiting: ReadonlySet<string>;
  /** The deliverable tasks whose approval the person sent back. */
  changing: ReadonlySet<string>;
  /** What the person owes on each waiting task. */
  verbs: ReadonlyMap<string, AskVerb>;
  types: TypeIndex;
  agentIds: readonly string[];
  filter: BoardFilter;
  onFilter: (next: BoardFilter) => void;
  view: BoardView;
  onView: (next: BoardView) => void;
}) {
  const t = useTranslations("taskBoard");
  const label = useActorLabel(company.id);
  const move = useMoveTaskToStage(company.id);
  // A drop shows at once. The entry clears when the list comes back agreeing, or when the move fails.
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  useEffect(() => {
    setMoved((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([id, stageId]) => items.some((item) => item.id === id && item.stageId !== stageId)));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [items]);

  // Every task of the function but its standing task. The lanes leave a cancelled task off; the tree keeps it.
  const mine = useMemo(() => items.filter((item) => item.businessFunctionId === fn.id && onBoard(item, fn)), [items, fn]);
  // A moved task shows in its new stage at once. A second drag waits for the refetch.
  const placed = useMemo(() => mine.map((item) => (moved[item.id] ? { ...item, stageId: moved[item.id]! } : item)), [mine, moved]);
  const folded = useMemo(() => boardCards(placed, fn, waiting, changing, verbs), [placed, fn, waiting, changing, verbs]);
  // The lanes before the chip: the chips count what the board holds, and a lane keeps its place under every chip.
  const allLanes = useMemo(() => boardLanes({ status: fn.status, stages, cards: folded }), [fn.status, stages, folded]);
  const cards = useMemo(() => allLanes.flatMap((lane) => lane.cards), [allLanes]);
  const shown = useMemo(() => cards.filter((card) => passes(card, filter)), [cards, filter]);
  const lanes = useMemo(() => {
    if (view === "agents") return agentLanes(shown, agentIds, label, t("nobody"));
    const keep = new Set(shown.map((card) => card.id));
    return allLanes.map((lane) => ({ ...lane, cards: lane.cards.filter((card) => keep.has(card.id)) }));
  }, [view, shown, allLanes, agentIds, label, t]);
  const byId = useMemo(() => new Map(shown.map((card) => [card.id, card])), [shown]);

  /** A lane takes a card only when it is a stage, and the function draws an edge from the card's stage to it. */
  const accepts = (lane: BoardLane, cardId: string | null): boolean => {
    if (lane.stageId === null || cardId === null || moved[cardId] !== undefined) return false;
    const card = byId.get(cardId);
    return card !== undefined && nextStages(card, stages, transitions).includes(lane.stageId);
  };

  const dragOver = (lane: BoardLane) => (event: DragEvent) => {
    if (!dragging && !event.dataTransfer.types.includes(DRAG_TYPE)) return;
    if (!accepts(lane, dragging)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (over !== lane.key) setOver(lane.key);
  };
  const drop = (lane: BoardLane) => (event: DragEvent) => {
    event.preventDefault();
    setOver(null);
    const cardId = event.dataTransfer.getData(DRAG_TYPE) || dragging;
    setDragging(null);
    const toStageId = lane.stageId;
    if (!cardId || !toStageId || !accepts(lane, cardId)) return;
    setMoved((current) => ({ ...current, [cardId]: toStageId }));
    move.mutate({ taskId: cardId, stageId: toStageId }, { onError: () => setMoved((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== cardId))) });
  };

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {/* The heading counts the chosen function's open cards under the chip the person pressed. The rail counts the same. */}
          <h2 className="text-[20px] font-semibold text-foreground">{t(`heading.${filter}`, { count: openCardCount(shown) })}</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">{reviewsItsOutput(fn) ? t("opensReview") : t("opensTask")}</p>
        </div>
        <div className="flex rounded-md border border-border p-0.5" role="group" aria-label={t("grouping")}>
          {VIEWS.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => onView(key)}
              className={cn("rounded px-3 py-1 text-[12.5px] font-medium transition-colors", view === key ? "bg-foreground text-background" : "text-foreground hover:bg-muted")}
            >
              {t(`view.${key}`)}
            </button>
          ))}
        </div>
      </header>

      {/*
       * Part 8: the tree shows every task of the function, each under its parent. A row says what a card says:
       * the same glyph, and the same words for an ask, a block and a wait.
       */}
      {view === "tree" ? (
        <div data-testid="task-tree" className="rounded-lg border border-border bg-card p-2">
          <TaskTree
            tasks={mine}
            slug={company.slug}
            companyId={company.id}
            rowState={(task) => ({
              status: shownStatus(task),
              tag: <StateTags verb={waiting.has(task.id) ? (verbs.get(task.id) ?? null) : null} blocked={isBlocked(task)} after={afterOf(task)} />,
            })}
          />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterByState")}>
            {FILTERS.map((key) => (
              <Chip key={key} active={filter === key} onClick={() => onFilter(key)} label={t(`filter.${key}`)} count={cards.filter((card) => passes(card, key)).length} />
            ))}
          </div>

          {/*
           * Six stages do not fit a laptop at a readable width, so the columns scroll sideways and the page does not.
           * The box is no taller than the window, so its scroll bar stays in sight. The lane headers stick to its top.
           * A fade on each side says there is more. `px-px` keeps the first column's border inside the box.
           */}
          <div className="relative">
            <div className="max-h-[calc(100vh-12rem)] overflow-auto px-px pb-2" data-testid="task-board">
              <div className="flex min-w-max items-start gap-3">
                {lanes.map((lane) => (
                  <Column
                    key={lane.key}
                    lane={lane}
                    name={lane.name ?? t(`lane.${lane.key}`)}
                    over={over === lane.key}
                    onDragOver={dragOver(lane)}
                    onDragLeave={() => setOver((current) => (current === lane.key ? null : current))}
                    onDrop={drop(lane)}
                  >
                    {lane.cards.map((card) => (
                      <WorkCard
                        key={card.id}
                        card={card}
                        company={company}
                        fn={fn}
                        types={types}
                        dragging={dragging === card.id}
                        onDragStart={(event) => {
                          event.dataTransfer.setData(DRAG_TYPE, card.id);
                          event.dataTransfer.effectAllowed = "move";
                          setDragging(card.id);
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOver(null);
                        }}
                      />
                    ))}
                  </Column>
                ))}
              </div>
            </div>
            <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-4 bg-gradient-to-r from-background to-transparent" />
            <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-background to-transparent" />
          </div>
        </>
      )}
    </div>
  );
}

/** The column's dot, as the mocks draw it. Amber for what a person owes, faint for a stall, green at the end, blue while work moves. */
const DOT: Record<BoardLane["tone"], string> = {
  waiting: "bg-warning",
  blocked: "bg-muted-foreground/50",
  agent: "bg-primary",
  stage: "bg-primary",
  settled: "bg-success",
  terminal: "bg-success",
};

function Column({
  lane,
  name,
  over,
  onDragOver,
  onDragLeave,
  onDrop,
  children,
}: {
  lane: BoardLane;
  name: string;
  over: boolean;
  onDragOver: (event: DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (event: DragEvent) => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("taskBoard");
  const headingId = `board-column-${lane.key}`;
  return (
    <section
      aria-labelledby={headingId}
      data-board-column={lane.key}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={cn(
        "flex w-[248px] shrink-0 flex-col gap-2.5 rounded-lg border bg-card p-3 transition-colors",
        lane.tone === "waiting" ? "border-warning/40" : "border-border",
        over && "ring-1 ring-primary/40",
      )}
    >
      <div className="sticky top-0 z-10 -mx-3 -mt-3 flex items-center gap-2 rounded-t-lg border-b border-border/60 bg-card px-3 pb-2.5 pt-3">
        <span className={cn("size-1.5 shrink-0 rounded-full", DOT[lane.tone])} aria-hidden />
        <h3 id={headingId} className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {name}
        </h3>
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{lane.cards.length}</span>
      </div>
      {lane.cards.length === 0 ? <p className="px-1 py-3 text-center text-[12px] text-muted-foreground">{t("emptyColumn")}</p> : <ul className="flex flex-col gap-2">{children}</ul>}
    </section>
  );
}

function WorkCard({
  card,
  company,
  fn,
  types,
  dragging,
  onDragStart,
  onDragEnd,
}: {
  card: BoardCard;
  company: { id: string; slug: string };
  fn: BusinessFunction;
  types: TypeIndex;
  dragging: boolean;
  onDragStart: (event: DragEvent<HTMLLIElement>) => void;
  onDragEnd: () => void;
}) {
  const t = useTranslations("taskBoard");
  const ts = useTranslations("tasks.status");
  const label = useActorLabel(company.id);
  const { item } = card;
  const status = shownStatus(item);
  // A deliverable a person looks at opens in the review screen. Every other card opens its own task. The subtitle says which.
  const href = isReviewable(item, types, fn) ? reviewHref(company.slug, item.identifier) : `/c/${company.slug}/tasks/${item.identifier}`;
  const agentName = card.agentId ? label({ kind: "agent", id: card.agentId }) : null;

  return (
    <li draggable onDragStart={onDragStart} onDragEnd={onDragEnd} data-testid="board-card" className={cn("rounded-lg border border-border bg-background transition-opacity", dragging && "opacity-40")}>
      <Link
        href={href}
        draggable={false}
        onClick={(event) => {
          if (dragging) event.preventDefault();
        }}
        className="flex flex-col gap-2 p-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40"
      >
        <span className="flex items-start gap-2">
          {/* The glyph the tree draws for the same task, so the two views agree. */}
          <TaskStatusGlyph status={status} label={ts(status)} className="mt-px" />
          <span className="line-clamp-2 min-w-0 flex-1 text-[12.5px] font-medium leading-[1.35] text-foreground">{item.title}</span>
        </span>
        {card.versions > 1 ? <span className="text-[11px] text-muted-foreground">{t("versions", { count: card.versions })}</span> : null}
        <StateTags verb={card.verb} blocked={card.blocked} after={card.after} />
        {/* The stall is a full sentence. It does not fit a tag in a narrow column, so it has its own line. */}
        {card.stall ? <span className="line-clamp-2 text-[11.5px] leading-[1.4] text-danger">{card.stall}</span> : null}
        <span className="flex items-center gap-2">
          {/* Who holds it. A card with no agent on it leaves the slot empty. */}
          {card.agentId && agentName ? (
            <>
              <Identity id={card.agentId} name={agentName} size="xs" />
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">{agentName}</span>
            </>
          ) : (
            <span className="min-w-0 flex-1" />
          )}
          {/* The stage's own clock: how long the task has sat where it is. */}
          <RelativeTime at={card.since} className="shrink-0 text-[11px] text-muted-foreground" />
        </span>
      </Link>
    </li>
  );
}

/** What the person owes, a block that needs action, and the earlier task the work waits for. A card and a tree row both show these. */
function StateTags({ verb, blocked, after }: { verb: AskVerb | null; blocked: boolean; after: string[] | null }) {
  const t = useTranslations("taskBoard");
  if (verb === null && !blocked && after === null) return null;
  return (
    <span className="flex shrink-0 flex-wrap gap-1.5">
      {verb !== null ? <Tag tone="waiting">{t(`verb.${verb}`)}</Tag> : null}
      {blocked ? <Tag tone="blocked">{t("blocked")}</Tag> : null}
      {after !== null ? (
        <Tag tone="after">
          {after.length > AFTER_SHOWN
            ? t("afterMore", { blocker: after.slice(0, AFTER_SHOWN).join(", "), count: after.length - AFTER_SHOWN })
            : after.length > 1
              ? t("afterLast", { blocker: after.slice(0, -1).join(", "), last: after[after.length - 1]! })
              : t("after", { blocker: after[0]! })}
        </Tag>
      ) : null}
    </span>
  );
}

const TAG_TONE = { waiting: "bg-warning/15 text-warning", blocked: "bg-danger/10 text-danger", after: "bg-muted text-muted-foreground" } as const;

function Tag({ tone, children }: { tone: keyof typeof TAG_TONE; children: React.ReactNode }) {
  return <span className={cn("rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold", TAG_TONE[tone])}>{children}</span>;
}

/** Midnight in the reader's own clock, so "today" means their today. */
const startOfToday = (now: number): number => new Date(new Date(now).setHours(0, 0, 0, 0)).getTime();

/**
 * The routines that ran today, for this team's functions.
 *
 * A stage with nothing in it is read with this list: a routine that skipped is why no work started. Every run
 * says what it did, so a skip reads as a skip rather than as silence.
 */
function RoutineWork({ company, functionIds }: { company: { id: string; slug: string }; functionIds: ReadonlySet<string> }) {
  const companyId = company.id;
  const t = useTranslations("taskBoard");
  const ts = useTranslations("tasks.status");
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
          {mine.map((run) => {
            // What the agent wrote when it finished beats the fire's own note. The task's status beats the fire's outcome.
            const said = run.summary ?? run.detail;
            return (
              <li key={run.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-[200px] flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium text-foreground">{run.routineName}</span>
                    {run.taskIdentifier ? (
                      <Link href={`/c/${company.slug}/tasks/${run.taskIdentifier}`} className="text-[12px] font-medium text-primary hover:underline">
                        {t("openRun")}
                      </Link>
                    ) : null}
                  </div>
                  {/* The agent writes Markdown. Three lines here; the task holds the rest. Markdown renders blocks, which `line-clamp` does not clamp, so the height does. */}
                  {said ? (
                    <div data-testid="routine-summary" className="mt-0.5 line-clamp-3 max-h-[51px] overflow-hidden">
                      <Markdown className="gap-1 text-[12px] leading-[17px] text-muted-foreground">{said}</Markdown>
                    </div>
                  ) : null}
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[12px] font-medium tabular-nums text-foreground">{formatTime(run.createdAt)}</div>
                  <div className={cn("text-[11.5px]", run.outcome === "refused" ? "text-danger" : run.outcome === "skipped" ? "text-warning" : "text-muted-foreground")}>
                    {run.taskStatus ? ts(run.taskStatus) : t(`outcome.${run.outcome}`)}
                  </div>
                </div>
              </li>
            );
          })}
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

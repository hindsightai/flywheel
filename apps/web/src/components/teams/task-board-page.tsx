"use client";

import { useEffect, useMemo, useState, type DragEvent } from "react";
import { Columns3 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Actor, Routine, RoutineRun, TaskListItem, TaskStatus } from "@hindsight-os/shared";
import { cn, Identity, RelativeTime, SectionLabel, TaskStatusGlyph } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useRoutineRuns, useRoutines } from "@/lib/api/routines";
import { useLiveRuns } from "@/lib/api/runs";
import { useMoveTask } from "@/lib/api/tasks";
import { formatTime } from "@/lib/format";
import { boardTasks, useTeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useActorLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { CardSkeleton } from "@/components/page-skeleton";
import { PartOf } from "@/components/work-products/part-of-chip";
import { PulseDot } from "./work-board-page";
import {
  AFTER_SHOWN,
  boardCounts,
  cardOf,
  columnsOf,
  DROP_STATUS,
  LIST_GROUPS,
  passesFilter,
  shownStatus,
  startOfToday,
  typeLabelsOf,
  type AskVerb,
  type BoardCard,
  type BoardColumn,
  type BoardFilter,
  type TaskColumn,
} from "./board-lanes";

/** Three views of the same tasks: the columns, one row each grouped by column, and a column per agent. */
const VIEWS = ["board", "list", "agents"] as const;
type BoardView = (typeof VIEWS)[number];

/** A dragged card carries its task id under this type, so a drop from elsewhere is ignored. */
const DRAG_TYPE = "application/x-hos-task";

/**
 * The Task Board. Spec 2026-11-03, section 4.
 *
 * The columns are the task statuses, the same in every team: To do, In progress, In review, Waiting on you,
 * Blocked, Done today. The Work page shows where each work product is. This board shows who does which step.
 * Every card names its work product, or says "One-off". A card drags to another column, which sets its status.
 * No card drags into Waiting on you: only a request to a person puts a task there.
 *
 * Under the columns, the routines that ran today. An empty column is often a routine that skipped, so the two are
 * read together.
 */
export function TaskBoardPage({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("taskBoard");
  const { work, isPending, error, refetch } = useTeamWork(company.id);
  const live = useLiveRuns(company.id);
  // Warms the agents cache with the first request, so the names arrive with the cards and not one round trip later.
  useAgents(company.id);
  const [filter, setFilter] = useState<BoardFilter>({ kind: "all" });
  const [view, setView] = useState<BoardView>("board");

  const team = work.find((candidate) => candidate.team.slug === teamSlug);
  const working = useMemo(() => new Set((live.data?.items ?? []).flatMap((item) => (item.task ? [item.task.id] : []))), [live.data]);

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

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />
      <Board
        company={{ id: company.id, slug: company.slug }}
        items={boardTasks(team.items, team.functions)}
        verbs={team.waitingVerbs}
        working={working}
        agentIds={team.team.agentIds}
        filter={filter}
        onFilter={setFilter}
        view={view}
        onView={setView}
      />
      <RoutineWork company={{ id: company.id, slug: company.slug }} functionIds={new Set(team.functions.map((fn) => fn.id))} />
    </PageContainer>
  );
}

/** The key of a filter chip, so React and the pressed state can tell the chips apart. */
const filterKey = (filter: BoardFilter): string => (filter.kind === "type" ? `type:${filter.label}` : filter.kind);

/** One column per agent on the team, in the team's order, then any other agent a card names, then nobody. */
function agentColumns(cards: readonly BoardCard[], agentIds: readonly string[]): { key: string; agentId: string | null; cards: BoardCard[] }[] {
  const ids = [...agentIds];
  for (const card of cards) if (card.agentId !== null && !ids.includes(card.agentId)) ids.push(card.agentId);
  return [...ids.map((id) => ({ key: id, agentId: id as string | null, cards: cards.filter((card) => card.agentId === id) })), { key: "nobody", agentId: null, cards: cards.filter((card) => card.agentId === null) }];
}

function Board({
  company,
  items,
  verbs,
  working,
  agentIds,
  filter,
  onFilter,
  view,
  onView,
}: {
  company: { id: string; slug: string };
  items: readonly TaskListItem[];
  /** What the person owes on each waiting task. */
  verbs: ReadonlyMap<string, AskVerb>;
  /** The tasks with a running run. */
  working: ReadonlySet<string>;
  agentIds: readonly string[];
  filter: BoardFilter;
  onFilter: (next: BoardFilter) => void;
  view: BoardView;
  onView: (next: BoardView) => void;
}) {
  const t = useTranslations("taskBoard");
  const label = useActorLabel(company.id);
  const move = useMoveTask(company.id);
  // A drop shows at once. The entry clears when the list comes back agreeing, or when the move fails.
  const [moved, setMoved] = useState<Record<string, TaskStatus>>({});
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<TaskColumn | null>(null);

  useEffect(() => {
    setMoved((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([id, status]) => items.some((item) => item.id === id && item.status !== status)));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [items]);

  const today = startOfToday(Date.now());
  const cards = useMemo(() => {
    const now = new Date().toISOString();
    return items
      .map((item) => {
        const status = moved[item.id];
        // A task dropped on Done is done now. A task dropped anywhere else no longer waits on the person.
        return status ? { ...item, status, completedAt: status === "done" ? now : null, waitsOnPerson: false } : item;
      })
      .map((item) => cardOf(item, today, { verbs, working }))
      .filter((card) => card.column !== null);
  }, [items, moved, today, verbs, working]);
  const shown = useMemo(() => cards.filter((card) => passesFilter(card, filter)), [cards, filter]);
  const counts = boardCounts(shown);
  const filters: BoardFilter[] = [{ kind: "all" }, ...typeLabelsOf(cards).map((typeLabel): BoardFilter => ({ kind: "type", label: typeLabel })), { kind: "oneOff" }];
  const open = (candidate: BoardFilter) => cards.filter((card) => passesFilter(card, candidate) && card.column !== "done_today").length;
  const byId = new Map(shown.map((card) => [card.id, card]));

  /** A column takes a card when it sets a status and the card is in another column. */
  const accepts = (column: TaskColumn, cardId: string | null): boolean => {
    if (DROP_STATUS[column] === null || cardId === null || moved[cardId] !== undefined) return false;
    const card = byId.get(cardId);
    return card !== undefined && card.column !== column;
  };
  const dragOver = (column: TaskColumn) => (event: DragEvent) => {
    if (!dragging && !event.dataTransfer.types.includes(DRAG_TYPE)) return;
    if (!accepts(column, dragging)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (over !== column) setOver(column);
  };
  const drop = (column: TaskColumn) => (event: DragEvent) => {
    event.preventDefault();
    setOver(null);
    const cardId = event.dataTransfer.getData(DRAG_TYPE) || dragging;
    setDragging(null);
    const status = DROP_STATUS[column];
    if (!cardId || !status || !accepts(column, cardId)) return;
    setMoved((current) => ({ ...current, [cardId]: status }));
    move.mutate({ taskId: cardId, status }, { onError: () => setMoved((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== cardId))) });
  };
  const dragProps = (card: BoardCard) => ({
    dragging: dragging === card.id,
    onDragStart: (event: DragEvent<HTMLLIElement>) => {
      event.dataTransfer.setData(DRAG_TYPE, card.id);
      event.dataTransfer.effectAllowed = "move";
      setDragging(card.id);
    },
    onDragEnd: () => {
      setDragging(null);
      setOver(null);
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-semibold text-foreground">{t("heading", { count: counts.open })}</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">{t("headingDetail", { working: counts.working, waiting: counts.waiting, blocked: counts.blocked })}</p>
        </div>
        <div className="flex rounded-md border border-border p-0.5" role="group" aria-label={t("views")}>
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

      <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterBoard")}>
        {filters.map((candidate) => (
          <Chip
            key={filterKey(candidate)}
            active={filterKey(candidate) === filterKey(filter)}
            onClick={() => onFilter(candidate)}
            label={candidate.kind === "type" ? candidate.label : t(`filter.${candidate.kind}`)}
            count={open(candidate)}
          />
        ))}
      </div>

      {view === "list" ? (
        <TaskList groups={columnsOf(shown, LIST_GROUPS)} company={company} />
      ) : (
        /*
         * Six columns do not fit a laptop at a readable width, so the columns scroll sideways and the page does not.
         * The box is no taller than the window, so its scroll bar stays in sight. The column headers stick to its top.
         */
        <div className="relative">
          <div className="max-h-[calc(100vh-12rem)] overflow-auto px-px pb-2" data-testid="task-board">
            <div className="flex min-w-max items-start gap-3">
              {view === "board"
                ? columnsOf(shown).map((column) => (
                    <Column
                      key={column.key}
                      columnKey={column.key}
                      name={t(`column.${column.key}`)}
                      tone={column.key}
                      count={column.cards.length}
                      over={over === column.key}
                      dropTarget={DROP_STATUS[column.key] !== null}
                      onDragOver={dragOver(column.key)}
                      onDragLeave={() => setOver((current) => (current === column.key ? null : current))}
                      onDrop={drop(column.key)}
                    >
                      {column.cards.map((card) => (
                        <TaskCard key={card.id} card={card} company={company} {...dragProps(card)} />
                      ))}
                    </Column>
                  ))
                : agentColumns(shown, agentIds).map((column) => (
                    <Column key={column.key} columnKey={column.key} name={column.agentId ? (label({ kind: "agent", id: column.agentId } as Actor) ?? column.agentId) : t("nobody")} tone="agent" count={column.cards.length} over={false} dropTarget={false}>
                      {column.cards.map((card) => (
                        <TaskCard key={card.id} card={card} company={company} />
                      ))}
                    </Column>
                  ))}
            </div>
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-4 bg-gradient-to-r from-background to-transparent" />
          <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-background to-transparent" />
        </div>
      )}
    </div>
  );
}

/** The column's dot. Amber for what a person owes, red for a block, green at the end, blue while work moves. */
const DOT: Record<TaskColumn | "agent", string> = {
  todo: "bg-muted-foreground/50",
  in_progress: "bg-primary",
  in_review: "bg-primary",
  waiting: "bg-warning",
  blocked: "bg-danger",
  done_today: "bg-success",
  agent: "bg-primary",
};

function Column({
  columnKey,
  name,
  tone,
  count,
  over,
  dropTarget,
  onDragOver,
  onDragLeave,
  onDrop,
  children,
}: {
  columnKey: string;
  name: string;
  tone: TaskColumn | "agent";
  count: number;
  over: boolean;
  /** False for a column no card drops on. It has no drop handlers at all. */
  dropTarget: boolean;
  onDragOver?: (event: DragEvent) => void;
  onDragLeave?: () => void;
  onDrop?: (event: DragEvent) => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("taskBoard");
  const headingId = `board-column-${columnKey}`;
  return (
    <section
      aria-labelledby={headingId}
      data-board-column={columnKey}
      data-drop-target={dropTarget}
      {...(dropTarget ? { onDragOver, onDragLeave, onDrop } : {})}
      className={cn(
        "flex w-[248px] shrink-0 flex-col gap-2.5 rounded-lg border bg-card p-3 transition-colors",
        tone === "waiting" ? "border-warning/40" : "border-border",
        over && "ring-1 ring-primary/40",
      )}
    >
      <div className="sticky top-0 z-20 -mx-3 -mt-3 flex items-center gap-2 rounded-t-lg border-b border-border/60 bg-card px-3 pb-2.5 pt-3">
        <span className={cn("size-1.5 shrink-0 rounded-full", DOT[tone])} aria-hidden />
        <h3 id={headingId} className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {name}
        </h3>
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{count}</span>
      </div>
      {count === 0 ? <p className="px-1 py-3 text-center text-[12px] text-muted-foreground">{t("emptyColumn")}</p> : <ul className="flex flex-col gap-2">{children}</ul>}
    </section>
  );
}

const taskHref = (slug: string, identifier: string): string => `/c/${slug}/tasks/${identifier}`;

/** When the card last changed. A task with a running run says "now". */
function Updated({ card }: { card: BoardCard }) {
  const t = useTranslations("taskBoard");
  if (card.working) {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
        <PulseDot />
        {t("now")}
      </span>
    );
  }
  return <RelativeTime at={card.column === "done_today" ? (card.item.completedAt ?? card.item.updatedAt) : card.item.updatedAt} className="shrink-0 text-[11px] text-muted-foreground" />;
}

/** Who holds the task: the agent, or the person for a task that waits on them. Nobody leaves the slot empty. */
function Holder({ card, companyId }: { card: BoardCard; companyId: string }) {
  const label = useActorLabel(companyId);
  const assignee = card.item.assignee;
  const name = assignee ? label(assignee) : null;
  if (!assignee || !name) return <span className="min-w-0 flex-1" />;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <Identity id={assignee.id} name={name} size="xs" />
      <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">{name}</span>
    </span>
  );
}

function TaskCard({
  card,
  company,
  dragging = false,
  onDragStart,
  onDragEnd,
}: {
  card: BoardCard;
  company: { id: string; slug: string };
  dragging?: boolean;
  onDragStart?: (event: DragEvent<HTMLLIElement>) => void;
  onDragEnd?: () => void;
}) {
  const ts = useTranslations("tasks.status");
  const { item } = card;
  const status = shownStatus(item);
  const draggable = onDragStart !== undefined;
  return (
    <li
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      data-testid="board-card"
      className={cn("relative flex flex-col gap-2 rounded-lg border border-border bg-background p-2.5 transition-opacity focus-within:ring-1 focus-within:ring-primary/40", dragging && "opacity-40")}
    >
      <span className="flex items-center gap-2">
        {/* The glyph the list draws for the same task, so the views agree. */}
        <TaskStatusGlyph status={status} label={ts(status)} />
        <span className="font-mono text-[11px] text-muted-foreground">{item.identifier}</span>
      </span>
      {/* The title's link covers the card, so a press anywhere on it opens the task. The work product's link sits above it. */}
      <Link
        href={taskHref(company.slug, item.identifier)}
        draggable={false}
        onClick={(event) => {
          if (dragging) event.preventDefault();
        }}
        className="line-clamp-2 text-[12.5px] font-medium leading-[1.35] text-foreground after:absolute after:inset-0 focus-visible:outline-none"
      >
        {item.title}
      </Link>
      <PartOf workProduct={card.workProduct} slug={company.slug} />
      <StateTags verb={card.verb} blocked={card.blocked} after={card.after} />
      {/* The stall is a full sentence. It does not fit a tag in a narrow column, so it has its own line. */}
      {card.stall ? <span className="line-clamp-2 text-[11.5px] leading-[1.4] text-danger">{card.stall}</span> : null}
      <span className="flex items-center gap-2">
        <Holder card={card} companyId={company.id} />
        <Updated card={card} />
      </span>
    </li>
  );
}

/** The mock's "Task list": one row per task, grouped by column. */
function TaskList({ groups, company }: { groups: BoardColumn[]; company: { id: string; slug: string } }) {
  const t = useTranslations("taskBoard");
  const ts = useTranslations("tasks.status");
  const shown = groups.filter((group) => group.cards.length > 0);
  if (shown.length === 0) return <p className="rounded-lg border border-border bg-card p-[17px] text-[13px] text-muted-foreground">{t("nothingShown")}</p>;
  const grid = "grid grid-cols-[16px_88px_minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)_72px] items-center gap-3 px-4";
  return (
    <div data-testid="task-list" className="overflow-x-auto rounded-lg border border-border bg-card">
      <div className="min-w-[760px]">
        <div className={cn(grid, "border-b border-border py-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground")} role="row">
          <span />
          <span>{t("list.id")}</span>
          <span>{t("list.task")}</span>
          <span>{t("list.partOf")}</span>
          <span>{t("list.assignee")}</span>
          <span className="text-right">{t("list.updated")}</span>
        </div>
        {shown.map((group) => (
          <section key={group.key} data-testid="list-group" data-list-group={group.key} aria-label={t(`column.${group.key}`)}>
            <h3 className="flex items-center gap-2 border-b border-border/60 bg-muted/40 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {t(`column.${group.key}`)}
              <span className="tabular-nums">{group.cards.length}</span>
            </h3>
            <ul className="divide-y divide-border/60">
              {group.cards.map((card) => {
                const status = shownStatus(card.item);
                return (
                  <li key={card.id} data-testid="list-row" className={cn(grid, "relative py-2 text-[13px] hover:bg-muted/40")}>
                    <TaskStatusGlyph status={status} label={ts(status)} />
                    <span className="font-mono text-[12px] text-muted-foreground">{card.item.identifier}</span>
                    <Link href={taskHref(company.slug, card.item.identifier)} className="truncate text-foreground after:absolute after:inset-0 hover:underline">
                      {card.item.title}
                    </Link>
                    <PartOf workProduct={card.workProduct} slug={company.slug} />
                    <Holder card={card} companyId={company.id} />
                    <span className="flex justify-end">
                      <Updated card={card} />
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/** What the person owes, a block that needs action, and the earlier task the work waits for. A card shows these. */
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

/**
 * The routines that ran today, for this team's functions.
 *
 * An empty column is read with this list: a routine that skipped is why no work started. Every run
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

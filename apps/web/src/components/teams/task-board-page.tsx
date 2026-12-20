"use client";

import { useEffect, useMemo, useState, type DragEvent } from "react";
import { Columns3, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Actor, Routine, RoutineRun, TaskListItem, TaskStatus } from "@hindsightai/shared";
import { Button, cn, RelativeTime, TaskStatusGlyph } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useRoutineRuns, useRoutines } from "@/lib/api/routines";
import { useLiveRuns } from "@/lib/api/runs";
import { useMoveTask } from "@/lib/api/tasks";
import { formatDate, formatDateTime, formatDay, formatTime } from "@/lib/format";
import { boardTasks, useTeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useActorLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";
import { PartOf } from "@/components/work-products/part-of-chip";
import { PulseDot } from "./work-board-page";
import {
  AFTER_SHOWN,
  boardCounts,
  cardOf,
  columnsOf,
  DROP_STATUS,
  isRoutineCard,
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
import { AgentAvatar } from "@/components/agent-character/agent-avatar";

/** Three views of the same tasks: the columns, one row each grouped by column, and a column per agent. */
const VIEWS = ["board", "list", "agents"] as const;
type BoardView = (typeof VIEWS)[number];

/** A dragged card carries its task id under this type, so a drop from elsewhere is ignored. */
const DRAG_TYPE = "application/x-flywheel-task";

/**
 * The Task Board. Spec 2026-11-03, section 4.
 *
 * The columns are the task statuses, the same in every team: To do, In progress, In review, Waiting on you,
 * Blocked, Done today. The Work page shows where each work product is. This board shows who does which step.
 * Every card names its work product, or says "One-off". A card drags to another column, which sets its status.
 * No card drags into Waiting on you: only a request to a person puts a task there.
 *
 * A routine's task is a card like any other, marked with the routine's name. A routine firing that made no task
 * has no card, so it is one line under the heading. An empty column is often such a skip.
 */
export function TaskBoardPage({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("taskBoard");
  const { work, now, isPending, error, refetch } = useTeamWork(company.id, teamSlug);
  const live = useLiveRuns(company.id);
  const tasks = useTranslations("tasks");
  const [createOpen, setCreateOpen] = useState(false);
  // Warms the agents cache with the first request, so the names arrive with the cards and not one round trip later.
  useAgents(company.id);
  const [filter, setFilter] = useState<BoardFilter>({ kind: "all" });
  const [view, setView] = useState<BoardView>("board");

  const team = work.find((candidate) => candidate.team.slug === teamSlug);
  const routineRuns = useTeamRoutineRuns(company.id, team?.functions ?? []);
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
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} actions={
        <Button onClick={() => setCreateOpen(true)}><Plus />{tasks("create")}</Button>
      } />
      {createOpen && <NewTaskDialog open onOpenChange={setCreateOpen} companyId={company.id} defaults={{ teamId: team.team.id }} />}
      <Board
        now={now}
        company={{ id: company.id, slug: company.slug }}
        items={boardTasks(team.items, team.functions)}
        waiting={team.waitingTaskIds}
        verbs={team.waitingVerbs}
        working={working}
        routines={routineRuns.names}
        skips={routineRuns.skipsToday}
        agentIds={team.team.agentIds}
        filter={filter}
        onFilter={setFilter}
        view={view}
        onView={setView}
      />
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
  now,
  company,
  items,
  waiting,
  verbs,
  working,
  routines,
  skips,
  agentIds,
  filter,
  onFilter,
  view,
  onView,
}: {
  now: number;
  company: { id: string; slug: string };
  items: readonly TaskListItem[];
  /** What the person owes on each waiting task. */
  waiting: ReadonlySet<string>;
  verbs: ReadonlyMap<string, AskVerb>;
  /** The tasks with a running run. */
  working: ReadonlySet<string>;
  /** The routine of each routine run, by run id. */
  routines: ReadonlyMap<string, string>;
  /** The routine firings today that made no task. */
  skips: readonly RoutineRun[];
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

  const today = startOfToday(now);
  const cards = useMemo(() => {
    const updatedAt = new Date(now).toISOString();
    return items
      .map((item) => {
        const status = moved[item.id];
        // A task dropped on Done is done now. A task dropped anywhere else no longer waits on the person.
        return status ? { ...item, status, completedAt: status === "done" ? updatedAt : null, waitsOnPerson: false } : item;
      })
      .map((item) => cardOf(item, today, { waiting: moved[item.id] ? undefined : waiting, verbs, working, routines }, now))
      .filter((card) => card.column !== null);
  }, [items, moved, today, waiting, verbs, working, routines, now]);
  const shown = useMemo(() => cards.filter((card) => passesFilter(card, filter)), [cards, filter]);
  const counts = boardCounts(shown);
  const filters: BoardFilter[] = [
    { kind: "all" },
    ...typeLabelsOf(cards).map((typeLabel): BoardFilter => ({ kind: "type", label: typeLabel })),
    ...(cards.some(isRoutineCard) ? [{ kind: "routine" } as const] : []),
    { kind: "oneOff" },
  ];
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

      <RoutineSkips skips={skips} />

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
            <div className="flex min-w-max items-stretch gap-3">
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
                      line={column.key === "scheduled" ? t("scheduledLine") : undefined}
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
  scheduled: "bg-status-scheduled",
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
  line,
  children,
}: {
  columnKey: string;
  name: string;
  /** One sentence under the heading that says what the column holds. */
  line?: string | undefined;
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
      {line ? <p className="px-1 text-[11.5px] leading-[1.4] text-muted-foreground">{line}</p> : null}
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
      <AgentAvatar id={assignee.id} name={name} size="xs" />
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
      <Origin card={card} slug={company.slug} />
      {item.status === "scheduled" ? <Planned item={item} /> : null}
      <DeliveryStatus card={card} />
      <StateTags verb={card.verb} blocked={card.blocked} after={card.after} cancelled={item.status === "cancelled"} />
      {/* The stall is a full sentence. It does not fit a tag in a narrow column, so it has its own line. */}
      {card.stall ? <span className="line-clamp-2 text-[11.5px] leading-[1.4] text-danger-text">{card.stall}</span> : null}
      <span className="flex items-center gap-2">
        <Holder card={card} companyId={company.id} />
        <Updated card={card} />
      </span>
    </li>
  );
}

function DeliveryStatus({ card }: { card: BoardCard }) {
  const t = useTranslations("taskBoard");
  const final = card.item.finalStageWait;
  if (final) return <span className="block text-[11.5px] text-muted-foreground">{final.nextCheckAt
    ? t("evidenceCheckAt", { date: formatDateTime(final.nextCheckAt) }) : t(final.waitsOnBoss ? "needsAttestation" : "needsEvidence")}</span>;
  return null;
}

/** PRD 4.4: a scheduled card says its day in the reader's clock, the goal it serves, and when the goal waits for a yes. */
function Planned({ item }: { item: TaskListItem }) {
  const t = useTranslations("taskBoard");
  return (
    <span className="flex flex-col gap-0.5 text-[11.5px] leading-[1.4] text-muted-foreground">
      {item.startsAt ? <span>{t("startsOn", { day: formatDay(item.startsAt) })}</span> : null}
      {item.goal ? <span className="line-clamp-2">{t("goalLine", { measure: item.goal.measureKey, target: item.goal.target, day: formatDate(item.goal.endOn) })}</span> : null}
      {item.goal?.proposed ? <span className="text-warning-text">{t("waitsForGoal")}</span> : null}
    </span>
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
                      <DeliveryStatus card={card} />
                    </Link>
                    <Origin card={card} slug={company.slug} />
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
function StateTags({ verb, blocked, after, cancelled = false }: { verb: AskVerb | null; blocked: boolean; after: string[] | null; cancelled?: boolean }) {
  const t = useTranslations("taskBoard");
  if (verb === null && !blocked && after === null && !cancelled) return null;
  return (
    <span className="flex shrink-0 flex-wrap gap-1.5">
      {cancelled ? <Tag tone="after">{t("cancelled")}</Tag> : null}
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

const TAG_TONE = { waiting: "bg-warning/15 text-warning-text", blocked: "bg-danger/10 text-danger-text", after: "bg-muted text-muted-foreground" } as const;

function Tag({ tone, children }: { tone: keyof typeof TAG_TONE; children: React.ReactNode }) {
  return <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-semibold", TAG_TONE[tone])}>{children}</span>;
}

/**
 * What a routine did today, for this team's functions.
 *
 * `names` gives each routine run's routine, so a card a routine made can name it. `skipsToday` holds the firings
 * since midnight that made no task: a skip while the last task was open, or a refusal.
 */
function useTeamRoutineRuns(companyId: string, functions: readonly { id: string }[]): { names: ReadonlyMap<string, string>; skipsToday: RoutineRun[] } {
  const routines = useRoutines(companyId);
  const runs = useRoutineRuns(companyId);
  const functionKey = functions.map((fn) => fn.id).join(",");
  return useMemo(() => {
    const functionIds = new Set(functionKey.split(","));
    const owned = new Set((routines.data?.items ?? []).filter((row: Routine) => row.businessFunctionId !== null && functionIds.has(row.businessFunctionId)).map((row: Routine) => row.id));
    const mine = (runs.data?.items ?? []).filter((run: RoutineRun) => owned.has(run.routineId));
    const since = startOfToday(Date.now());
    return {
      names: new Map(mine.map((run) => [run.id, run.routineName])),
      skipsToday: mine.filter((run) => run.taskId === null && Date.parse(run.createdAt) >= since).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    };
  }, [routines.data, runs.data, functionKey]);
}

/** One line for each routine firing today that made no task. Without it, an empty column reads as silence. */
function RoutineSkips({ skips }: { skips: readonly RoutineRun[] }) {
  const t = useTranslations("taskBoard");
  if (skips.length === 0) return null;
  return (
    <ul data-testid="routine-skips" className="flex flex-col gap-1">
      {skips.map((run) => (
        <li key={run.id} className={cn("text-[12.5px]", run.outcome === "refused" ? "text-danger-text" : "text-muted-foreground")}>
          {t(run.outcome === "refused" ? "routineRefused" : "routineSkipped", { routine: run.routineName, time: formatTime(run.createdAt), detail: run.detail })}
        </li>
      ))}
    </ul>
  );
}

/** What a card belongs to: the routine that made it, else its work product, else "One-off". */
function Origin({ card, slug }: { card: BoardCard; slug: string }) {
  const t = useTranslations("taskBoard");
  if (!isRoutineCard(card)) return <PartOf workProduct={card.workProduct} slug={slug} />;
  return (
    <span data-testid="part-of" className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
      <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-foreground">{t("routine")}</span>
      {card.routine ? <span className="min-w-0 truncate">{card.routine}</span> : null}
    </span>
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

"use client";

import { useEffect, useMemo, useState, type DragEvent } from "react";
import { useTranslations } from "next-intl";
import { TaskStatus, type Task } from "@hindsightai/shared";
import { Button, cn, TaskStatusGlyph } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { useMoveTask } from "@/lib/api/tasks";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { BOARD_PAGE, WARM_STATUSES, type BoardLanes } from "@/lib/task-view";
import { ActorMark, useActorLabel } from "@/components/actor-chip";
import { BlockedPill } from "@/components/inbox/blocked-pill";

const DRAG_TYPE = "application/x-flywheel-task";

/** The column's hue, from the status tokens: the header's text and a faint wash on the body. Literal classes so Tailwind keeps them. */
const TONE: Record<TaskStatus, { header: string; body: string; over: string }> = {
  triage: { header: "text-status-triage", body: "bg-status-triage/[0.04]", over: "bg-status-triage/[0.10] ring-status-triage/30" },
  backlog: { header: "text-status-backlog", body: "bg-status-backlog/[0.05]", over: "bg-status-backlog/[0.12] ring-status-backlog/30" },
  scheduled: { header: "text-status-scheduled", body: "bg-status-scheduled/[0.05]", over: "bg-status-scheduled/[0.12] ring-status-scheduled/30" },
  todo: { header: "text-status-todo", body: "bg-status-todo/[0.04]", over: "bg-status-todo/[0.10] ring-status-todo/30" },
  in_progress: { header: "text-status-in-progress", body: "bg-status-in-progress/[0.05]", over: "bg-status-in-progress/[0.12] ring-status-in-progress/30" },
  in_review: { header: "text-status-in-review", body: "bg-status-in-review/[0.05]", over: "bg-status-in-review/[0.12] ring-status-in-review/30" },
  blocked: { header: "text-status-blocked", body: "bg-status-blocked/[0.05]", over: "bg-status-blocked/[0.12] ring-status-blocked/30" },
  done: { header: "text-status-done", body: "bg-status-done/[0.05]", over: "bg-status-done/[0.12] ring-status-done/30" },
  cancelled: { header: "text-status-cancelled", body: "bg-status-cancelled/[0.04]", over: "bg-status-cancelled/[0.10] ring-status-cancelled/30" },
};

export interface TaskBoardProps {
  tasks: Task[];
  slug: string;
  companyId: string;
  /** `warm` folds every lane but In review and Blocked; `all` folds only empty ones. */
  lanes?: BoardLanes | undefined;
}

/**
 * P9b: one column per status in a bounded scroll area, so the headers stay put and the horizontal scrollbar is
 * always in reach. A column is a fixed 260px; its header carries the glyph and the status colour; its body is paged
 * at ten with "Show 10 more". Lanes with nothing in them — or, with `warm`, every lane that is not waiting on a
 * person — fold into a rail that opens on a click. A card is the row turned sideways: identifier, title, the
 * waiting or blocked pill, the assignee's mark. Cards drag between columns, which patches the status.
 */
export function TaskBoard({ tasks, slug, companyId, lanes = "all" }: TaskBoardProps) {
  const t = useTranslations("tasks.board");
  const ts = useTranslations("tasks.status");
  const move = useMoveTask(companyId);
  // A drop shows at once; the entry clears once the list comes back agreeing, or the patch fails.
  const [moved, setMoved] = useState<Record<string, TaskStatus>>({});
  const [opened, setOpened] = useState<Set<TaskStatus>>(() => new Set());
  const [visible, setVisible] = useState<Partial<Record<TaskStatus, number>>>({});
  const [over, setOver] = useState<TaskStatus | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  useEffect(() => {
    setMoved((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([id, status]) => tasks.some((task) => task.id === id && task.status !== status)));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [tasks]);
  // A manual open is for this arrangement; switching lanes starts over.
  useEffect(() => setOpened(new Set()), [lanes]);

  const columns = useMemo(() => {
    const byStatus = new Map<TaskStatus, Task[]>(TaskStatus.options.map((status) => [status, []]));
    for (const task of tasks) byStatus.get(moved[task.id] ?? task.status)?.push(task);
    return TaskStatus.options.map((status) => ({ status, items: byStatus.get(status) ?? [] }));
  }, [tasks, moved]);

  const drop = (status: TaskStatus) => (event: DragEvent) => {
    event.preventDefault();
    setOver(null);
    const taskId = event.dataTransfer.getData(DRAG_TYPE) || dragging;
    setDragging(null);
    if (!taskId) return;
    const task = tasks.find((candidate) => candidate.id === taskId);
    if (!task || (moved[taskId] ?? task.status) === status) return;
    setMoved((current) => ({ ...current, [taskId]: status }));
    move.mutate({ taskId, status }, { onError: () => setMoved((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== taskId))) });
  };
  const dragOver = (status: TaskStatus) => (event: DragEvent) => {
    if (!dragging && !event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (over !== status) setOver(status);
  };

  return (
    <div className="-mx-6 overflow-auto px-6 pb-3" style={{ maxHeight: "calc(100dvh - 196px)" }} data-testid="task-board">
      <div className="flex min-w-max items-stretch gap-3">
        {columns.map(({ status, items }) => {
          // With warm lanes the two that wait on a person stay open even when empty, so there is somewhere to drop a card.
          // P5: otherwise only an empty lane folds. A folded Done lane that held 6 tasks hid the team's finished work.
          const folded = !opened.has(status) && (lanes === "warm" ? !WARM_STATUSES.includes(status) : items.length === 0);
          const headingId = `board-${status}`;
          const tone = TONE[status];
          if (folded) {
            return (
              <button
                key={status}
                type="button"
                data-board-rail={status}
                aria-label={t("rail", { status: ts(status), count: items.length })}
                title={t("expand", { status: ts(status) })}
                onClick={() => setOpened((current) => new Set(current).add(status))}
                onDragOver={dragOver(status)}
                onDragLeave={() => setOver((current) => (current === status ? null : current))}
                onDrop={drop(status)}
                className={cn("sticky top-0 flex h-[220px] w-10 shrink-0 flex-col items-center gap-2 rounded-lg border border-border py-2.5 transition-colors hover:border-foreground/30", tone.body, over === status && cn("ring-1", tone.over))}
              >
                <TaskStatusGlyph status={status} label={ts(status)} size="sm" />
                <span className={cn("rotate-180 text-[11px] font-semibold uppercase tracking-[1.045px] [writing-mode:vertical-rl]", tone.header)}>{ts(status)}</span>
                <span className="mt-auto text-[11px] tabular-nums text-muted-foreground">{items.length}</span>
              </button>
            );
          }
          const shown = visible[status] ?? BOARD_PAGE;
          const page = items.slice(0, shown);
          const hidden = items.length - page.length;
          return (
            <section key={status} aria-labelledby={headingId} data-board-column={status} className="flex w-[260px] shrink-0 flex-col" onDragOver={dragOver(status)} onDragLeave={() => setOver((current) => (current === status ? null : current))} onDrop={drop(status)}>
              <div className="sticky top-0 z-10 flex h-9 items-center gap-2 bg-background px-1">
                <TaskStatusGlyph status={status} label={ts(status)} size="sm" />
                <h3 id={headingId} className={cn("text-[11px] font-semibold uppercase tracking-[1.045px]", tone.header)}>
                  {ts(status)}
                </h3>
                <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">{items.length}</span>
              </div>
              <div className={cn("flex min-h-[120px] flex-col gap-2 rounded-lg border border-border p-2 transition-colors", tone.body, over === status && cn("ring-1", tone.over))}>
                <ul className="flex flex-col gap-2">
                  {page.map((task) => (
                    <Card key={task.id} task={task} slug={slug} companyId={companyId} dragging={dragging === task.id} onDragStart={(event) => {
                      event.dataTransfer.setData(DRAG_TYPE, task.id);
                      event.dataTransfer.effectAllowed = "move";
                      setDragging(task.id);
                    }} onDragEnd={() => {
                      setDragging(null);
                      setOver(null);
                    }} />
                  ))}
                </ul>
                {hidden > 0 ? (
                  <Button variant="ghost" size="sm" className="h-8 w-full border border-dashed border-border text-[12px] text-muted-foreground" onClick={() => setVisible((current) => ({ ...current, [status]: shown + BOARD_PAGE }))}>
                    {t("showMore", { count: Math.min(BOARD_PAGE, hidden) })}
                  </Button>
                ) : null}
                {items.length > BOARD_PAGE ? <p className="px-1 text-[11px] text-muted-foreground">{t("showing", { shown: page.length, total: items.length })}</p> : null}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Card({ task, slug, companyId, dragging, onDragStart, onDragEnd }: { task: Task; slug: string; companyId: string; dragging: boolean; onDragStart: (event: DragEvent<HTMLLIElement>) => void; onDragEnd: () => void }) {
  const label = useActorLabel(companyId);
  const assignee = label(task.assignee);
  return (
    <li draggable onDragStart={onDragStart} onDragEnd={onDragEnd} data-board-card={task.identifier} className={cn("rounded-lg border border-border bg-card transition-opacity", dragging && "opacity-40")}>
      <Link
        href={`/c/${slug}/tasks/${task.identifier}`}
        title={task.blockedReason ? renderBlockedSentence(task.blockedReason) : task.title}
        draggable={false}
        onClick={(event) => {
          if (dragging) event.preventDefault();
        }}
        className="flex flex-col gap-1.5 p-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40"
      >
        <span className="font-mono text-[11px] text-muted-foreground">{task.identifier}</span>
        <span className="line-clamp-2 text-[13px] font-medium leading-[18px] text-foreground">{task.title}</span>
        {/*
          One line each, not one line shared. A card is 260px wide, and a stop and an assignee fighting over it
          left "Waiti" beside "Developer …": two stubs that answer nothing. Stacked, each gets the whole width,
          and a card only grows the second line when it has both to say.
        */}
        <span className="flex min-w-0 flex-col gap-1.5">
          {task.blockedReason ? <BlockedPill reason={task.blockedReason} assignee={assignee ?? undefined} /> : null}
          {task.assignee && assignee ? (
            <span className="flex min-w-0 items-center gap-1.5">
              <ActorMark actor={task.assignee} name={assignee} size="xs" />
              <span className="truncate text-[12px] text-muted-foreground">{assignee}</span>
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

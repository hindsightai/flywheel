import * as React from "react";
import { cn } from "../lib/utils";

export type TaskGlyphStatus = "triage" | "backlog" | "scheduled" | "todo" | "in_progress" | "in_review" | "blocked" | "done" | "cancelled";
export type RunGlyphStatus = "queued" | "running" | "completed" | "failed" | "cancelled" | "scheduled_retry";

const TASK_COLOR: Record<TaskGlyphStatus, string> = {
  triage: "text-status-triage",
  backlog: "text-status-backlog",
  scheduled: "text-status-scheduled",
  todo: "text-status-todo",
  in_progress: "text-status-in-progress",
  in_review: "text-status-in-review",
  blocked: "text-status-blocked",
  done: "text-status-done",
  cancelled: "text-status-cancelled",
};

const RUN_COLOR: Record<RunGlyphStatus, string> = {
  queued: "text-status-run-queued",
  running: "text-status-run-running",
  scheduled_retry: "text-status-run-retry",
  completed: "text-status-run-completed",
  failed: "text-status-run-failed",
  cancelled: "text-status-run-cancelled",
};

const sizes = { sm: "size-3.5", md: "size-4", lg: "size-5" } as const;

/** The ring every glyph is drawn inside. `dashed` is the "not started" family. */
function Ring({ dashed = false, dotted = false }: { dashed?: boolean; dotted?: boolean }) {
  return <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray={dotted ? "1 2.2" : dashed ? "3 2.4" : undefined} strokeLinecap="round" />;
}

function Mark({ kind, live }: { kind: TaskGlyphStatus | RunGlyphStatus; live: boolean }) {
  switch (kind) {
    case "triage":
      return <Ring dotted />;
    case "backlog":
    case "queued":
      return <Ring dashed />;
    case "scheduled":
      return (
        <>
          <Ring />
          {/* Two clock hands: the work has a start time. */}
          <path d="M8 5v3h2.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case "todo":
      return <Ring />;
    case "in_progress":
    case "running":
    case "scheduled_retry":
      return (
        <>
          <Ring />
          <circle cx="8" cy="8" r="2.5" fill="currentColor" className={live ? "animate-pulse motion-reduce:animate-none" : undefined} />
        </>
      );
    case "in_review":
      return (
        <>
          <Ring />
          {/* The upper half filled: the work is in, the verdict is not. */}
          <path d="M3.5 8a4.5 4.5 0 0 1 9 0Z" fill="currentColor" />
        </>
      );
    case "blocked":
      return (
        <>
          <Ring />
          <path d="M5 8h6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </>
      );
    case "done":
    case "completed":
      return (
        <>
          <Ring />
          <path d="M5.2 8.2l1.9 1.9 3.8-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case "failed":
      return (
        <>
          <Ring />
          <path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </>
      );
    case "cancelled":
      return (
        <>
          <Ring />
          <path d="M5 11l6-6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </>
      );
  }
}

export interface StatusGlyphProps extends Omit<React.SVGAttributes<SVGSVGElement>, "children"> {
  /** The state's name in the viewer's language; the glyph is otherwise a picture. */
  label: string;
  size?: keyof typeof sizes;
}

/**
 * P9 rule 1: in a list a status is a glyph, not a pill. One ring, one mark inside it, one hue from the status
 * tokens — the same hue the badge on the detail page and the bar in a chart use, so the vocabulary is learned once.
 */
export function TaskStatusGlyph({ status, label, size = "md", className, ...props }: StatusGlyphProps & { status: TaskGlyphStatus }) {
  return (
    <svg role="img" aria-label={label} viewBox="0 0 16 16" data-status={status} className={cn("shrink-0", sizes[size], TASK_COLOR[status], className)} {...props}>
      <title>{label}</title>
      <Mark kind={status} live={false} />
    </svg>
  );
}

export function RunStatusGlyph({ status, label, size = "md", className, ...props }: StatusGlyphProps & { status: RunGlyphStatus }) {
  return (
    <svg role="img" aria-label={label} viewBox="0 0 16 16" data-status={status} className={cn("shrink-0", sizes[size], RUN_COLOR[status], className)} {...props}>
      <title>{label}</title>
      <Mark kind={status} live={status === "running"} />
    </svg>
  );
}

export { TASK_COLOR as TASK_STATUS_COLOR, RUN_COLOR as RUN_STATUS_COLOR };

"use client";

import { Fragment, useMemo } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Task, TaskStatus } from "@hindsight-os/shared";
import { cn, RelativeTime, TaskStatusGlyph } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { dayBucket, type TasksGroup } from "@/lib/task-view";
import { ActorMark, useActorLabel } from "@/components/actor-chip";
import { useProjectKeys } from "@/components/activity-line";
import { BlockedPill } from "@/components/inbox/blocked-pill";

/** What a row shows for its state, when its screen decides: the status its glyph draws, and the tags in place of the stop pill. */
export interface RowState {
  status: TaskStatus;
  tag: React.ReactNode;
}

const dayLabel = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });

export interface TaskRowProps {
  task: Task;
  slug: string;
  companyId: string;
  /** Tree view: how deep this row sits, and whether it has children to show. */
  depth?: number | undefined;
  caret?: { open: boolean; count: number; onToggle: () => void } | undefined;
  /** Dashboard column: no assignee, tighter. */
  compact?: boolean | undefined;
  /** The Task Board's tree: the glyph and the tags the board's cards show for the same task. */
  state?: RowState | undefined;
}

/**
 * P9 rule 1, one row: a glyph, the title, a pill when stopped, then the assignee's mark, the identifier in mono and
 * when it last moved. 36px. The whole row is the link; the sentence behind the pill is in its title and on the task.
 */
export function TaskRow({ task, slug, companyId, depth = 0, caret, compact = false, state }: TaskRowProps) {
  const ts = useTranslations("tasks.status");
  const tt = useTranslations("tasks");
  const label = useActorLabel(companyId);
  const assignee = label(task.assignee);
  const href = `/c/${slug}/tasks/${task.identifier}`;
  return (
    <div className="group flex h-9 items-center gap-2" style={depth > 0 ? { paddingLeft: depth * 20 } : undefined} data-task-row={task.identifier}>
      {caret ? (
        <button type="button" onClick={caret.onToggle} aria-expanded={caret.open} aria-label={caret.open ? tt("tree.hide", { count: caret.count }) : tt("tree.show", { count: caret.count })} className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground">
          {caret.open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>
      ) : depth > 0 ? (
        <span className="size-5 shrink-0" aria-hidden />
      ) : null}
      <Link
        href={href}
        title={task.blockedReason ? renderBlockedSentence(task.blockedReason) : task.title}
        className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-[13px] text-foreground transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40"
      >
        <TaskStatusGlyph status={state?.status ?? task.status} label={ts(state?.status ?? task.status)} />
        <span className="min-w-0 flex-1 truncate">{task.title}</span>
        {state ? state.tag : task.blockedReason ? <BlockedPill reason={task.blockedReason} /> : null}
        {!compact && task.assignee && assignee ? <ActorMark actor={task.assignee} name={assignee} size="xs" /> : null}
        <span className="w-[72px] shrink-0 text-right font-mono text-[11px] text-muted-foreground">{task.identifier}</span>
        <RelativeTime at={task.updatedAt} className="w-9 shrink-0 text-right text-[11px] text-muted-foreground" />
      </Link>
    </div>
  );
}

function useGroupLabel(companyId: string) {
  const tt = useTranslations("tasks");
  const ts = useTranslations("tasks.status");
  const actor = useActorLabel(companyId);
  const projectKeys = useProjectKeys(companyId);
  return (group: TasksGroup, task: Task): { key: string; label: string } => {
    switch (group) {
      case "day": {
        const bucket = dayBucket(task.updatedAt);
        return { key: bucket, label: bucket === "today" ? tt("groups.today") : bucket === "yesterday" ? tt("groups.yesterday") : dayLabel.format(new Date(task.updatedAt)) };
      }
      case "status":
        return { key: task.status, label: ts(task.status) };
      case "assignee": {
        const name = actor(task.assignee);
        return { key: task.assignee ? `${task.assignee.kind}:${task.assignee.id}` : "none", label: name ?? tt("unassigned") };
      }
      case "project":
        return { key: task.projectId ?? "none", label: task.projectId ? (projectKeys.get(task.projectId) ?? task.projectId) : tt("noProject") };
      default:
        return { key: "all", label: "" };
    }
  };
}

/**
 * The list: rows under dividers. Grouping by day is the default read of a company — what moved today, yesterday,
 * before — and the other groupings are the toolbar's. The order inside a group is the order given.
 */
export function TaskRows({ tasks, slug, companyId, group = "day", compact = false, className }: { tasks: readonly Task[]; slug: string; companyId: string; group?: TasksGroup | undefined; compact?: boolean | undefined; className?: string | undefined }) {
  const labelFor = useGroupLabel(companyId);
  const tt = useTranslations("tasks");
  const sections = useMemo(() => {
    const out: { key: string; label: string; tasks: Task[] }[] = [];
    for (const task of tasks) {
      const { key, label } = labelFor(group, task);
      const last = out[out.length - 1];
      if (last && last.key === key) last.tasks.push(task);
      else out.push({ key, label, tasks: [task] });
    }
    return out;
  }, [tasks, group, labelFor]);

  return (
    <div role="list" aria-label={tt("title")} className={cn("flex flex-col", className)}>
      {sections.map((section) => (
        <Fragment key={section.key}>
          {group !== "none" ? (
            <div role="separator" aria-label={section.label} className="flex items-center gap-3 py-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{section.label}</span>
              <span className="h-px flex-1 bg-border" aria-hidden />
            </div>
          ) : null}
          {section.tasks.map((task) => (
            <div role="listitem" key={task.id}>
              <TaskRow task={task} slug={slug} companyId={companyId} compact={compact} />
            </div>
          ))}
        </Fragment>
      ))}
    </div>
  );
}

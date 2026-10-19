"use client";

import { useTranslations } from "next-intl";
import { TaskStatus, type Task } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";
import { ActorChip } from "@/components/actor-chip";
import { BlockedReasonLine } from "@/components/blocked-reason";
import { PriorityBadge } from "@/components/task-status-badge";

/** One column per spec §5 status in order; cards link to the task page (status changes happen there, not by dragging). */
export function TaskBoard({ tasks, slug, companyId }: { tasks: Task[]; slug: string; companyId: string }) {
  const ts = useTranslations("tasks.status");
  return (
    <div className="grid auto-cols-[minmax(220px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-2">
      {TaskStatus.options.map((status) => {
        const column = tasks.filter((task) => task.status === status);
        const headingId = `board-${status}`;
        return (
          <section key={status} aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2 rounded-[16px] border border-border bg-muted/30 p-3">
            <div className="flex items-center justify-between px-1">
              <h3 id={headingId} className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
                {ts(status)}
              </h3>
              <span className="text-[11px] tabular-nums text-muted-foreground">{column.length}</span>
            </div>
            <ul className="flex flex-col gap-2">
              {column.map((task) => (
                <li key={task.id}>
                  <Link href={`/c/${slug}/tasks/${task.identifier}`} className="flex flex-col gap-1.5 rounded-[10px] border border-border bg-card p-3 transition-colors hover:bg-accent">
                    <span className="font-mono text-[11px] text-muted-foreground">{task.identifier}</span>
                    <span className="text-[13px] font-medium leading-[19px] text-foreground">{task.title}</span>
                    <BlockedReasonLine reason={task.blockedReason} />
                    <span className="flex items-center gap-2">
                      <PriorityBadge priority={task.priority} />
                      <span className="ml-auto min-w-0">
                        <ActorChip actor={task.assignee} companyId={companyId} />
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

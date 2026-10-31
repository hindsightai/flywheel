"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { TaskChild } from "@hindsight-os/shared";
import { cn, TaskStatusGlyph } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useActorLabel } from "@/components/actor-chip";

/** A done or cancelled child is closed. The server's children gate uses the same rule. */
const isClosed = (child: TaskChild) => child.status === "done" || child.status === "cancelled";

/**
 * The parent's progress, its next step and who holds each child.
 * "Next" is the first open child that waits for no open task. Closed children fold under "Done".
 */
export function SubtasksTab({ items, companyId, slug }: { items: readonly TaskChild[]; companyId: string; slug: string }) {
  const t = useTranslations("task.subtasksTab");
  const tt = useTranslations("tasks");
  const ts = useTranslations("tasks.status");
  const label = useActorLabel(companyId);
  const [showDone, setShowDone] = useState(false);
  const open = items.filter((child) => !isClosed(child));
  const closed = items.filter(isClosed);
  const next = open.find((child) => child.waitsFor.length === 0) ?? null;
  const assignee = (child: TaskChild) => label(child.assignee) ?? tt("unassigned");

  const rows = (list: readonly TaskChild[], name: string) => (
    <ul aria-label={name} className="flex flex-col gap-1">
      {list.map((child) => (
        <li key={child.id}>
          <Link href={`/c/${slug}/tasks/${child.identifier}`} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] hover:bg-accent/60">
            <TaskStatusGlyph status={child.status} label={ts(child.status)} size="sm" />
            <span className="min-w-0 flex-1 truncate" title={child.title}>
              {child.title}
            </span>
            <span className="max-w-[40%] shrink-0 truncate text-[12px] text-muted-foreground">{assignee(child)}</span>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{child.identifier}</span>
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] tabular-nums">{t("progress", { done: closed.length, total: items.length })}</span>
        <div role="progressbar" aria-label={t("progressLabel")} aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={closed.length} className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${items.length === 0 ? 0 : (closed.length / items.length) * 100}%` }} />
        </div>
      </div>
      {next ? (
        <div data-testid="subtasks-next" className="flex flex-col gap-0.5 rounded-md bg-accent/40 px-2 py-1.5 text-[13px]">
          <span className="text-[12px] text-muted-foreground">{t("next")}</span>
          <Link href={`/c/${slug}/tasks/${next.identifier}`} className="flex items-center gap-2 hover:underline">
            <span className="shrink-0 font-mono text-[12px] text-primary">{next.identifier}</span>
            <span className="min-w-0 flex-1 truncate" title={next.title}>
              {next.title}
            </span>
          </Link>
          <span className="text-[12px] text-muted-foreground">{assignee(next)}</span>
        </div>
      ) : null}
      {open.length > 0 ? rows(open, t("open")) : null}
      {closed.length > 0 ? (
        <div className="flex flex-col gap-1">
          <button type="button" aria-expanded={showDone} onClick={() => setShowDone((value) => !value)} className="flex h-7 items-center gap-1 rounded-md px-1 text-[12px] text-muted-foreground hover:bg-accent/60">
            <ChevronRight aria-hidden className={cn("size-3.5 transition-transform", showDone && "rotate-90")} />
            {t("done", { count: closed.length })}
          </button>
          {showDone ? rows(closed, t("doneList")) : null}
        </div>
      ) : null}
    </div>
  );
}

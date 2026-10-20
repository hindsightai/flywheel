"use client";

import { useTranslations } from "next-intl";
import type { LiveRun } from "@hindsight-os/shared";
import { Avatar } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { formatMoney } from "@/lib/format";
import { useElapsed } from "@/components/runs/live-run-block";
import { RunStatusBadge } from "@/components/runs/run-status-badge";

/** The dashboard card; no inline cancel, as Paperclip's. */
export function RunCard({ item, slug }: { item: LiveRun; slug: string }) {
  const t = useTranslations("runs");
  const elapsed = useElapsed(item.run.startedAt ?? item.run.createdAt, item.run.status === "running");
  return (
    <Link href={`/c/${slug}/agents/${item.agent.id}/runs/${item.run.id}`} className="flex items-center gap-3 rounded-[10px] border border-border bg-card p-3 transition-colors hover:bg-accent">
      <Avatar name={item.agent.name} size="sm" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-medium text-foreground">{item.task ? t("workingOn", { agent: item.agent.name, task: item.task.identifier }) : t("checkingIn", { agent: item.agent.name })}</span>
        {item.task ? <span className="truncate text-[12px] text-muted-foreground">{item.task.title}</span> : null}
      </span>
      <span className="text-[12px] tabular-nums text-muted-foreground">{elapsed}</span>
      {/* Nothing is shown for a run with no cost event: an unpriced run is not a zero-cost run. */}
      {item.run.billedCents !== null ? <span className="text-[12px] tabular-nums text-muted-foreground">{formatMoney(item.run.billedCents)}</span> : null}
      <RunStatusBadge status={item.run.status} />
    </Link>
  );
}

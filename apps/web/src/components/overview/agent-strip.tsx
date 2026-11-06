"use client";

import { useTranslations } from "next-intl";
import type { LiveRun } from "@hindsight-os/shared";
import { cn, Identity, RelativeTime, RunStatusGlyph, SectionLabel, TaskStatusGlyph } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { isLiveStatus } from "@/lib/api/runs";
import { useElapsed } from "@/components/runs/live-run-block";
import { useAgentLabel } from "@/components/actor-chip";

/** One card: who, then what they are on or just did, then when. Pulses while live. */
function RunTile({ item, slug, companyId }: { item: LiveRun; slug: string; companyId: string }) {
  const t = useTranslations("overview.strip");
  // The overview shows every team, so the label names the agent's team when there is more than one.
  const label = useAgentLabel(companyId, { withTeam: true });
  const name = label(item.agent) ?? item.agent.name;
  const tr = useTranslations("runs.status");
  const ts = useTranslations("tasks.status");
  const live = isLiveStatus(item.run.status);
  const elapsed = useElapsed(item.run.startedAt ?? item.run.createdAt, item.run.status === "running");
  return (
    <Link
      href={`/c/${slug}/agents/${item.agent.id}/runs/${item.run.id}`}
      aria-label={item.task ? t("ran", { agent: name, task: item.task.identifier }) : t("checkedIn", { agent: name })}
      className={cn("flex flex-col gap-2 rounded-lg border bg-card p-3 transition-colors hover:bg-accent/60", live ? "border-status-run-running/40" : "border-border")}
    >
      <span className="flex items-center gap-2 text-[12px] font-medium text-foreground">
        <Identity id={item.agent.id} name={item.agent.name} size="sm" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <RunStatusGlyph status={item.run.status} label={tr(item.run.status)} size="sm" />
      </span>
      {item.task ? (
        <span className="flex h-8 items-center gap-2 rounded-md border border-border bg-background px-2 text-[12px]">
          <TaskStatusGlyph status={item.task.status} label={ts(item.task.status)} size="sm" />
          <span className="min-w-0 flex-1 truncate">{item.task.title}</span>
          <span className="font-mono text-[11px] text-muted-foreground">{item.task.identifier}</span>
        </span>
      ) : (
        <span className="flex h-8 items-center px-2 text-[12px] text-muted-foreground">{t("noTask")}</span>
      )}
      <span className="self-end text-[11px] text-muted-foreground">
        {live ? t("workingFor", { elapsed }) : item.run.finishedAt ? <RelativeTime at={item.run.finishedAt} prefix={t("finished")} ago /> : <RelativeTime at={item.run.createdAt} ago />}
      </span>
    </Link>
  );
}

/**
 * P9 W3: the first thing on the dashboard is the company moving — the latest four runs, live first, each with who,
 * what, and when; and a link that counts every run this week. Empty when nothing has ever run.
 */
export function AgentStrip({ runs, more, slug, companyId }: { runs: LiveRun[]; more: number; slug: string; companyId: string }) {
  const t = useTranslations("overview.strip");
  if (runs.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="overview-strip">
      <SectionLabel id="overview-strip" action={more > 0 ? <Link href={`/c/${slug}/audit?tab=runs`} className="text-muted-foreground hover:text-foreground hover:underline">{t("more", { count: runs.length + more })}</Link> : null}>
        {t("heading")}
      </SectionLabel>
      <ul aria-labelledby="overview-strip" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {runs.slice(0, 4).map((item) => (
          <li key={item.run.id}>
            <RunTile item={item} slug={slug} companyId={companyId} />
          </li>
        ))}
      </ul>
    </section>
  );
}

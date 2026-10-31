"use client";

import { useState } from "react";
import { Clock, Coins, Play, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { runStartedBy, type RunListItem } from "@hindsight-os/shared";
import { cn, Input, StatTile } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useRuns } from "@/lib/api/runs";
import { formatCount, formatDateTime, formatDay, formatTime } from "@/lib/format";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The list route returns at most 200 runs in one page. The timeline shows one page and says when there are more. */
const LIMIT = 200;

/** The reader's own day of an instant, as `YYYY-MM-DD`, for a date input. */
function dayOf(ms: number): string {
  const at = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** The first instant of a day in the reader's clock, plus `days` days. */
function startOfDay(day: string, days: number): number {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + days).getTime();
}

/** Seconds as "1h 5m", "1m 20s" or "20s". */
function formatSpan(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}

const startOf = (run: RunListItem): number => Date.parse(run.startedAt ?? run.createdAt);
const endOf = (run: RunListItem, now: number): number => (run.finishedAt ? Date.parse(run.finishedAt) : run.startedAt ? now : startOf(run));
const tokensOf = (run: RunListItem): number => (run.usage ? run.usage.inputTokens + run.usage.cachedInputTokens + run.usage.cacheWriteTokens + run.usage.outputTokens : 0);

/**
 * One row per agent and one mark per run, over the days the reader picks. A mark is "automatic" when a routine, a
 * timer or a check-in started the run, and "asked" when an assignment, a comment or a person started it.
 */
export function WorkTimeline() {
  const company = useCompany();
  const t = useTranslations("audit.work");
  const tr = useTranslations("runs");
  const [fromDay, setFromDay] = useState(() => dayOf(Date.now() - 6 * DAY_MS));
  const [toDay, setToDay] = useState(() => dayOf(Date.now()));
  const from = startOfDay(fromDay, 0);
  const to = startOfDay(toDay, 1);
  const runs = useRuns(company.id, { from: new Date(from).toISOString(), to: new Date(to).toISOString(), limit: LIMIT });
  const agents = useAgents(company.id);

  const picker = (
    <div className="flex flex-wrap items-center gap-2">
      <Input type="date" aria-label={t("from")} value={fromDay} onChange={(event) => event.target.value && setFromDay(event.target.value)} className="h-8 w-36" />
      <Input type="date" aria-label={t("to")} value={toDay} onChange={(event) => event.target.value && setToDay(event.target.value)} className="h-8 w-36" />
      <div className="flex-1" />
      <span className="flex items-center gap-3 text-[12px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-primary" aria-hidden />
          {t("started.asked")}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-warning" aria-hidden />
          {t("started.automatic")}
        </span>
      </span>
    </div>
  );

  if (runs.isPending) return <div className="flex flex-col gap-4">{picker}<TableSkeleton rows={3} /></div>;
  if (runs.error) return <div className="flex flex-col gap-4">{picker}<ErrorState error={runs.error} onRetry={() => void runs.refetch()} /></div>;

  const items = runs.data.items as RunListItem[];
  const now = Date.now();
  const span = Math.max(1, to - from);
  const names = new Map((agents.data ?? []).map((agent) => [agent.id, agent.name]));
  const byAgent = new Map<string, RunListItem[]>();
  for (const run of items) byAgent.set(run.agentId, [...(byAgent.get(run.agentId) ?? []), run]);
  const rows = [...byAgent.entries()].map(([agentId, agentRuns]) => ({ agentId, name: names.get(agentId) ?? t("unknownAgent"), runs: agentRuns })).sort((a, b) => a.name.localeCompare(b.name));
  const runSeconds = items.reduce((sum, run) => sum + (run.startedAt ? (endOf(run, now) - startOf(run)) / 1000 : 0), 0);
  const tokens = items.reduce((sum, run) => sum + tokensOf(run), 0);
  const days = Math.round(span / DAY_MS);
  const ticks = days <= 31 ? Array.from({ length: days }, (_, i) => startOfDay(fromDay, i)) : [];

  const labelOf = (run: RunListItem): string => {
    const started = runStartedBy(run.invocationSource, run.task?.fromRoutine ?? false);
    const task = run.task ? `${run.task.identifier} ${run.task.title}` : t("noTask");
    const range = run.finishedAt ? t("range", { start: formatDateTime(new Date(startOf(run)).toISOString()), end: formatTime(run.finishedAt) }) : t("since", { start: formatDateTime(new Date(startOf(run)).toISOString()) });
    return t("mark", { task, range, result: tr(`status.${run.status}`), started: t(`started.${started}`), why: tr(`trigger.${run.invocationSource}`) });
  };

  return (
    <div className="flex flex-col gap-4">
      {picker}
      <div data-testid="timeline-totals" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label={t("totals.runs")} value={items.length} icon={<Play />} />
        <StatTile label={t("totals.agents")} value={rows.length} icon={<Users />} />
        <StatTile label={t("totals.runTime")} value={formatSpan(runSeconds)} icon={<Clock />} />
        <StatTile label={t("totals.tokens")} value={tokens} icon={<Coins />} />
      </div>
      {runs.data.nextCursor ? <p className="text-[12px] text-muted-foreground">{t("more", { count: LIMIT })}</p> : null}
      {rows.length === 0 ? (
        <EmptyState icon={Play} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <div className="min-w-[640px] px-[21px] py-3">
            <div className="flex items-end gap-3 pb-1" aria-hidden>
              <span className="w-40 shrink-0" />
              <div className="relative h-4 flex-1">
                {ticks.map((tick) => (
                  <span key={tick} className="absolute top-0 whitespace-nowrap text-[11px] text-muted-foreground" style={{ left: `${((tick - from) / span) * 100}%` }}>
                    {formatDay(new Date(tick).toISOString())}
                  </span>
                ))}
              </div>
            </div>
            {rows.map((row) => (
              <div key={row.agentId} data-testid="timeline-row" className="flex items-center gap-3 border-t border-border/40 py-2">
                <span className="w-40 shrink-0 truncate text-[13px] text-foreground">{row.name}</span>
                <div className="relative h-6 flex-1 rounded bg-muted/50">
                  {ticks.map((tick) => (
                    <span key={tick} className="absolute inset-y-0 w-px bg-border/60" style={{ left: `${((tick - from) / span) * 100}%` }} aria-hidden />
                  ))}
                  {row.runs.map((run) => {
                    const started = runStartedBy(run.invocationSource, run.task?.fromRoutine ?? false);
                    const left = Math.min(100, Math.max(0, ((startOf(run) - from) / span) * 100));
                    const width = Math.max(0.4, ((endOf(run, now) - startOf(run)) / span) * 100);
                    const label = labelOf(run);
                    return (
                      <Link
                        key={run.id}
                        data-testid="timeline-mark"
                        data-started={started}
                        href={`/c/${company.slug}/agents/${run.agentId}/runs/${run.id}`}
                        aria-label={label}
                        title={label}
                        className={cn("absolute inset-y-1 rounded-sm opacity-80 transition-opacity hover:opacity-100", started === "automatic" ? "bg-warning" : "bg-primary", run.status === "failed" && "ring-1 ring-danger")}
                        style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%`, minWidth: "3px" }}
                      />
                    );
                  })}
                </div>
                <span className="w-12 shrink-0 text-right text-[12px] tabular-nums text-muted-foreground">{formatCount(row.runs.length)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

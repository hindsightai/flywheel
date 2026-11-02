"use client";

import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";
import { RelativeTime, RunStatusGlyph, SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useLiveRuns } from "@/lib/api/runs";
import { formatTime } from "@/lib/format";
import { useElapsed } from "@/components/runs/live-run-block";
import { useLastRunAt } from "@/components/agents/agent-overview";

/**
 * The top of the agent page: what the agent works on now.
 *
 * A running run names its task, links the task and the run, and says since when. With no running run, the
 * section says so and links the last run. The live runs are the query the rail polls, so the section changes
 * when a run starts or ends, with no reload. `agentsRoot` is where the agent pages sit, so a run link stays inside
 * a team.
 */
export function AgentNow({ agent, slug, agentsRoot }: { agent: Agent; slug: string; agentsRoot: string }) {
  const t = useTranslations("agents.now");
  const tr = useTranslations("runs.status");
  const live = useLiveRuns(agent.companyId);
  const { at, latest } = useLastRunAt(agent);
  const current = (live.data?.items ?? []).filter((item) => item.agent.id === agent.id && item.run.status === "running");

  return (
    <section className="flex flex-col gap-2" aria-labelledby="agent-now">
      <SectionLabel id="agent-now">{t("heading")}</SectionLabel>
      {current.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {current.map((item) => (
            <li key={item.run.id}>
              <Working
                slug={slug}
                runHref={`${agentsRoot}/${agent.id}/runs/${item.run.id}`}
                since={item.run.startedAt ?? item.run.createdAt}
                task={item.task ? { identifier: item.task.identifier, title: item.task.title } : null}
                status={tr("running")}
              />
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-4 py-3 text-[13px]">
          <span className="text-muted-foreground">{t("idle")}</span>
          {latest && at ? (
            <Link href={`${agentsRoot}/${agent.id}/runs/${latest.id}`} className="flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground hover:underline">
              <RunStatusGlyph status={latest.status} label={tr(latest.status)} size="sm" />
              <span>
                {t("lastRun", { status: tr(latest.status) })} <RelativeTime at={at} ago />
              </span>
            </Link>
          ) : null}
        </div>
      )}
    </section>
  );
}

/** One running run: the task it works on, since when, and the link to its transcript. */
function Working({ slug, runHref, since, task, status }: { slug: string; runHref: string; since: string; task: { identifier: string; title: string } | null; status: string }) {
  const t = useTranslations("agents.now");
  const elapsed = useElapsed(since, true);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-status-run-running/40 bg-card px-4 py-3 text-[13px]">
      <RunStatusGlyph status="running" label={status} size="sm" />
      {task ? (
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <Link href={`/c/${slug}/tasks/${task.identifier}`} className="shrink-0 font-mono text-[12px] text-primary hover:underline">
            {task.identifier}
          </Link>
          <span className="min-w-0 truncate font-medium text-foreground" title={task.title}>
            {task.title}
          </span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 text-muted-foreground">{t("noTask")}</span>
      )}
      <span className="text-[12px] tabular-nums text-muted-foreground">{t("since", { time: formatTime(since), elapsed })}</span>
      <Link href={runHref} className="text-[12px] font-medium text-primary hover:underline">
        {t("openRun")}
      </Link>
    </div>
  );
}

"use client";

import { useTranslations } from "next-intl";
import { Loader, CircleDashed, OctagonPause } from "lucide-react";
import type { Agent, Task } from "@hindsight-os/shared";
import { Card, SectionLabel, cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { flattenTasks, useTasks } from "@/lib/api/tasks";

/** The statuses that mean a task is somebody's current work rather than their backlog. */
const OPEN: readonly Task["status"][] = ["in_progress", "in_review", "todo", "blocked"];

export interface TeamAtWorkProps {
  companyId: string;
  slug: string;
  /** The Chief's own id: she has her own card on the stage, so she is not a row here. */
  chiefAgentId: string;
}

/**
 * The company, working, on the page the Boss lives on.
 *
 * The team is hired and running by the time he reads the line that says so, and until this card the only place
 * that showed it was the Agents page. He sat on the conversation watching nothing happen while five agents
 * worked. One row per hire: what it owns, what it is doing right now, and whether it is running.
 */
export function TeamAtWork({ companyId, slug, chiefAgentId }: TeamAtWorkProps) {
  const t = useTranslations("chief.teamNow");
  const agents = useAgents(companyId);
  const open = flattenTasks(useTasks(companyId, { status: [...OPEN] }).data);
  const team = (agents.data ?? []).filter((agent) => agent.id !== chiefAgentId && agent.status !== "retired");
  if (team.length === 0) return null;
  const working = team.filter((agent) => agent.runtime.runningRuns > 0).length;

  return (
    <Card aria-labelledby="team-at-work" data-testid="team-at-work" className="flex flex-col gap-3 p-[17px]">
      <SectionLabel id="team-at-work" count={team.length}>
        {t("heading")}
      </SectionLabel>
      <ul className="flex flex-col divide-y divide-border/40">
        {team.map((agent) => (
          <TeamRow key={agent.id} agent={agent} tasks={open.filter((task) => task.assignee?.kind === "agent" && task.assignee.id === agent.id)} slug={slug} />
        ))}
      </ul>
      <p className="text-[12px] leading-[17px] text-muted-foreground">{working > 0 ? t("working", { count: working }) : t("idle")}</p>
    </Card>
  );
}

function TeamRow({ agent, tasks, slug }: { agent: Agent; tasks: readonly Task[]; slug: string }) {
  const t = useTranslations("chief.teamNow");
  // What it is doing right now: the task it has in hand, else the first thing waiting for it.
  const current = tasks.find((task) => task.status === "in_progress" || task.status === "in_review") ?? tasks[0] ?? null;
  const running = agent.runtime.runningRuns > 0;
  const stopped = agent.status === "paused" || agent.runtime.blockedReason !== null;
  const Icon = running ? Loader : stopped ? OctagonPause : CircleDashed;

  return (
    <li data-testid="team-row" data-running={running || undefined} className="flex items-start gap-2 py-2 first:pt-0 last:pb-0">
      <Icon className={cn("mt-0.5 size-3.5 shrink-0", running ? "text-primary" : stopped ? "text-warning" : "text-muted-foreground", running && "animate-spin")} aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Link href={`/c/${slug}/agents/${agent.id}`} className="text-[13px] font-medium leading-[18px] hover:underline">
          {agent.name}
        </Link>
        <small className="text-[12px] leading-[17px] text-muted-foreground">
          {current ? current.title : running ? t("starting") : t("waiting")}
        </small>
      </span>
    </li>
  );
}

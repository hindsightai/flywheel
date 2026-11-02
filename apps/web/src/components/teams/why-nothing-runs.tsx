"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { isNeedsYou, type Agent, type Routine } from "@hindsight-os/shared";
import { Button, cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import type { TeamWork } from "@/lib/team-work";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { companyHref, functionHref, teamHref } from "@/components/nav-items";

export type WhyNothingRuns =
  | { key: "stopped"; agent: string; sentence: string; href: string }
  | { key: "settingUp"; fn: string; count: number; href: string }
  | { key: "allPaused"; href: string }
  | { key: "nothingToDo"; href: string }
  | { key: "paused"; fn: string; href: string }
  | { key: "stalled"; count: number; lead: string | null; href: string };

/**
 * The one reason nothing runs on this team, or null when something does.
 *
 * Paperclip says "All agents in this organization are paused: nothing will run" and offers one button. The
 * reasons are checked in the order a person would: a function that has not started, agents that cannot run,
 * a team with nothing to run, a function somebody stopped. The first that holds is the answer. Work that waits
 * on a person is not here: the cause bar says that, and only when none of these hold.
 *
 * `routines` is undefined until the routines land. The team has nothing to do only once that is known.
 * `liveAgentIds` names the agents with a run queued or running. It is undefined until the live runs land. The team
 * has stalled only once that is known.
 */
export function whyNothingRuns(slug: string, work: TeamWork, agents: readonly Agent[], routines: readonly Routine[] | undefined, liveAgentIds?: ReadonlySet<string>): WhyNothingRuns | null {
  const mine = agents.filter((agent) => work.team.agentIds.includes(agent.id));
  // A run that failed at setup, or an agent with an error, stops before anything else can be the reason.
  const stopped = stoppedAgents(work, agents)[0];
  if (stopped) return { key: "stopped", agent: stopped.name, sentence: renderBlockedSentence(stopped.runtime.blockedReason!), href: companyHref(slug, `agents/${stopped.id}`) };
  const settingUp = work.functions.find((fn) => fn.status === "setting_up");
  if (settingUp) return { key: "settingUp", fn: settingUp.name, count: work.waitingCount, href: teamHref(slug, work.team.slug, "waiting") };
  if (mine.length > 0 && mine.every((agent) => agent.status === "paused")) return { key: "allPaused", href: companyHref(slug, "agents") };
  // Before paused on purpose. A team whose only functions are paused has no running function and falls through to the paused sentence.
  if (routines && work.boardCount === 0 && work.runningCount > 0 && routinesOn(work, routines) === 0) return { key: "nothingToDo", href: companyHref(slug, "routines") };
  const paused = work.pausedFunctions[0];
  if (paused) return { key: "paused", fn: paused.name, href: functionHref(slug, paused.slug) };
  /*
   * The speed check of 2026-11-02, F1: work was open, no run was queued or running, and nothing waited on the
   * person. The dashboard showed no cause, and the team did nothing until the person pressed Wake.
   */
  const runs = liveAgentIds !== undefined && (mine.some((agent) => agent.runtime.runningRuns > 0) || work.team.agentIds.some((id) => liveAgentIds.has(id)));
  if (liveAgentIds !== undefined && !runs && work.boardCount > 0 && work.waitingCount === 0) {
    const lead = work.team.leadAgentId;
    return { key: "stalled", count: work.boardCount, lead: lead ? (work.team.leadAgentName ?? null) : null, href: lead ? companyHref(slug, `agents/${lead}`) : companyHref(slug, "agents") };
  }
  return null;
}

/**
 * The agents on this team that a blocker stops. The tile's sub-line counts them.
 *
 * Only a blocker a person must clear stops an agent. "Checked in and found nothing to do" is a blocker too, and
 * counting it called three idle agents stopped.
 */
export function stoppedAgents(work: TeamWork, agents: readonly Agent[]): Agent[] {
  return agents.filter((agent) => work.team.agentIds.includes(agent.id) && agent.runtime.blockedReason !== null && isNeedsYou(agent.runtime.blockedReason) && agent.status !== "paused");
}

/** Enabled routines in this team's functions. */
function routinesOn(work: TeamWork, routines: readonly Routine[]): number {
  const own = new Set(work.functions.map((fn) => fn.id));
  return routines.filter((routine) => routine.enabled && routine.businessFunctionId !== null && own.has(routine.businessFunctionId)).length;
}

/** The sentence and the one button that fixes it. */
export function WhyNothingRunsBar({ why }: { why: WhyNothingRuns }) {
  const t = useTranslations("teams");
  const calm = why.key === "nothingToDo";
  const sentence =
    why.key === "stalled"
      ? why.lead
        ? t("whyNothingRuns.stalled", { count: why.count, lead: why.lead })
        : t("whyNothingRuns.stalledNoLead", { count: why.count })
      : why.key === "stopped"
      ? t("whyNothingRuns.stopped", { agent: why.agent, sentence: why.sentence })
      : why.key === "settingUp" ? t("whyNothingRuns.settingUp", { fn: why.fn, count: why.count }) : why.key === "paused" ? t("whyNothingRuns.paused", { fn: why.fn }) : t(`whyNothingRuns.${why.key}`);
  return (
    // A team that finished its work is not broken, so "nothing to do" takes the calm style of the next action.
    <div
      data-testid="why-nothing-runs"
      data-tone={calm ? "calm" : "alert"}
      className={cn("flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4", calm ? "border-primary/20 bg-primary/5" : "border-danger/20 bg-danger/10")}
    >
      <div className="flex min-w-0 items-start gap-2">
        <CircleAlert className={cn("mt-0.5 size-4 shrink-0", calm ? "text-primary" : "text-danger")} aria-hidden />
        <p className="min-w-0 text-[13px] font-medium text-foreground">{sentence}</p>
      </div>
      <Button asChild size="sm">
        <Link href={why.href}>
          {why.key === "stalled" ? (why.lead ? t("whyNothingRunsAction.stalled", { lead: why.lead }) : t("whyNothingRunsAction.stalledNoLead")) : t(`whyNothingRunsAction.${why.key}`)}
        </Link>
      </Button>
    </div>
  );
}

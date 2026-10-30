"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { isNeedsYou, type Agent, type Routine } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import type { TeamWork } from "@/lib/team-work";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { companyHref, functionHref, teamHref } from "@/components/nav-items";

export type WhyNothingRuns =
  | { key: "stopped"; agent: string; sentence: string; href: string }
  | { key: "settingUp"; fn: string; count: number; href: string }
  | { key: "allPaused"; href: string }
  | { key: "nothingToDo"; href: string }
  | { key: "paused"; fn: string; href: string };

/**
 * The one reason nothing runs on this team, or null when something does.
 *
 * Paperclip says "All agents in this organization are paused: nothing will run" and offers one button. The
 * reasons are checked in the order a person would: a function that has not started, agents that cannot run,
 * a team with nothing to run, a function somebody stopped. The first that holds is the answer. Work that waits
 * on a person is not here: the cause bar says that, and only when none of these hold.
 *
 * `routines` is undefined until the routines land. The team has nothing to do only once that is known.
 */
export function whyNothingRuns(slug: string, work: TeamWork, agents: readonly Agent[], routines: readonly Routine[] | undefined): WhyNothingRuns | null {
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
  const sentence =
    why.key === "stopped"
      ? t("whyNothingRuns.stopped", { agent: why.agent, sentence: why.sentence })
      : why.key === "settingUp" ? t("whyNothingRuns.settingUp", { fn: why.fn, count: why.count }) : why.key === "paused" ? t("whyNothingRuns.paused", { fn: why.fn }) : t(`whyNothingRuns.${why.key}`);
  return (
    <div data-testid="why-nothing-runs" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/20 bg-danger/10 p-3">
      <div className="flex min-w-0 items-start gap-2">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
        <p className="min-w-0 text-[13px] font-medium text-foreground">{sentence}</p>
      </div>
      <Button asChild size="sm">
        <Link href={why.href}>{t(`whyNothingRunsAction.${why.key}`)}</Link>
      </Button>
    </div>
  );
}

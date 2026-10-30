"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import type { TeamWork } from "@/lib/team-work";
import { functionHref, teamHref } from "@/components/nav-items";

export type WhyNothingRuns =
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
 */
export function whyNothingRuns(slug: string, work: TeamWork, agents: readonly Agent[]): WhyNothingRuns | null {
  const settingUp = work.functions.find((fn) => fn.status === "setting_up");
  if (settingUp) return { key: "settingUp", fn: settingUp.name, count: work.waitingCount, href: teamHref(slug, work.team.slug, "waiting") };
  const mine = agents.filter((agent) => work.team.agentIds.includes(agent.id));
  if (mine.length > 0 && mine.every((agent) => agent.status === "paused")) return { key: "allPaused", href: `/c/${slug}/agents` };
  // A team whose only functions are paused gets the paused sentence: a routine turned on does nothing until the function runs.
  if (work.boardCount === 0 && work.runningCount > 0 && work.routinesOn === 0) return { key: "nothingToDo", href: `/c/${slug}/routines` };
  const paused = work.pausedFunctions[0];
  if (paused) return { key: "paused", fn: paused.name, href: functionHref(slug, paused.slug) };
  return null;
}

/** The sentence and the one button that fixes it. */
export function WhyNothingRunsBar({ why }: { why: WhyNothingRuns }) {
  const t = useTranslations("teams");
  const sentence =
    why.key === "settingUp" ? t("whyNothingRuns.settingUp", { fn: why.fn, count: why.count }) : why.key === "paused" ? t("whyNothingRuns.paused", { fn: why.fn }) : t(`whyNothingRuns.${why.key}`);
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

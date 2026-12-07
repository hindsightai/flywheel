"use client";

import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { isNeedsYou, type Agent, type TaskListItem } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import type { TeamWork } from "@/lib/team-work";
import { teamCapacity, type FunctionWait } from "@/lib/team-capacity";
import { formatDateTime } from "@/lib/format";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { companyHref, functionHref, teamHref } from "@/components/nav-items";

export type WhyNothingRuns =
  | { key: "capacity"; waits: FunctionWait[]; updateHref: string | null }
  | { key: "stopped"; agent: string; sentence: string; href: string }
  | { key: "settingUp"; fn: string; count: number; href: string }
  | { key: "settingUpMany"; functions: number; count: number; href: string }
  | { key: "allPaused"; href: string }
  | { key: "paused"; fn: string; href: string }
  | { key: "stalled"; count: number; waits: FunctionWait[]; lead: string | null; href: string; leadId: string | null; leadPaused: boolean };

/** Older servers stored Claude's plan message and the actual retry booking on the task. */
export function claudePlanWait(task: Pick<TaskListItem, "blockedReason" | "status" | "assignee">, agents: readonly Agent[], now: number) {
  const reason = task.blockedReason;
  if (!reason || task.status === "done" || task.status === "cancelled" ||
      (reason.code !== "provider_quota" && reason.code !== "retry_exhausted")) return null;
  const { providerPlan, detail, resetAt, retryAt } = reason.params;
  const assignee = agents.find(agent => agent.id === task.assignee?.id);
  const legacy = reason.code === "provider_quota" && assignee?.harness?.kind === "claude_local"
    && typeof detail === "string" && /hit your (weekly|session|usage) limit/i.test(detail);
  if (providerPlan !== "claude" && !legacy) return null;
  const future = (value: unknown) => typeof value === "string" && Date.parse(value) > now ? Date.parse(value) : null;
  const reset = future(resetAt);
  const retry = reason.code === "provider_quota" ? future(retryAt) : null;
  return reset || retry ? { reset, retry, weekly: typeof detail === "string" && /weekly limit/i.test(detail) } : null;
}

/**
 * The one reason nothing runs on this team, or null when something does.
 *
 * The reasons are checked in the order a person would: a function that has not started, agents that cannot run,
 * a function somebody stopped, open work that nothing runs. The first that holds is the answer. Work that waits
 * on a person is not here: the next action says that. A team that finished its work has no reason to show.
 *
 * `liveAgentIds` names the agents with a run queued or running. It is undefined until the live runs land. The team
 * has stalled only once that is known.
 */
export function whyNothingRuns(slug: string, work: TeamWork, agents: readonly Agent[], liveAgentIds?: ReadonlySet<string>, now = Date.now()): WhyNothingRuns | null {
  const mine = agents.filter((agent) => work.team.agentIds.includes(agent.id));
  // A run that failed at setup, or an agent with an error, stops before anything else can be the reason.
  const stopped = stoppedAgents(work, agents)[0];
  if (stopped) return { key: "stopped", agent: stopped.name, sentence: renderBlockedSentence(stopped.runtime.blockedReason!), href: companyHref(slug, `agents/${stopped.id}`) };
  // What waits under the functions that set up. A team with two functions counts each one's own requests.
  const settingUp = work.functions.filter((fn) => fn.status === "setting_up");
  const waitsUnder = (ids: string[]) => work.waiting.filter((group) => group.businessFunctionId !== null && ids.includes(group.businessFunctionId)).reduce((sum, group) => sum + group.questions.length + group.rules.length + group.signIns.length, 0);
  const queue = teamHref(slug, work.team.slug, "waiting");
  if (settingUp.length === 1) return { key: "settingUp", fn: settingUp[0]!.name, count: waitsUnder([settingUp[0]!.id]), href: queue };
  if (settingUp.length > 1) return { key: "settingUpMany", functions: settingUp.length, count: waitsUnder(settingUp.map((fn) => fn.id)), href: queue };
  if (mine.length > 0 && mine.every((agent) => agent.status === "paused")) return { key: "allPaused", href: companyHref(slug, "agents") };
  const paused = work.pausedFunctions[0];
  if (paused) return { key: "paused", fn: paused.name, href: functionHref(slug, paused.slug) };
  /*
   * The speed check of 2026-11-02, F1: work was open, no run was queued or running, and nothing waited on the
   * person. The dashboard showed no cause, and the team did nothing until the person pressed Wake.
   */
  const runs = liveAgentIds !== undefined && (mine.some((agent) => agent.runtime.runningRuns > 0) || work.team.agentIds.some((id) => liveAgentIds.has(id)));
  if (liveAgentIds !== undefined && !runs && work.waitingCount === 0) {
    const { stalled, waits } = teamCapacity(work, now);
    const count = stalled.length;
    const updateHref = (id: string) => companyHref(slug, `inbox?${new URLSearchParams({ team: work.team.slug, item: "compose", updateFrom: id })}`);
    if (count === 0) {
      const id = work.team.leadAgentId ?? work.functions.find(fn => waits.some(wait => wait.functionId === fn.id))?.leadAgentId;
      return waits.length ? { key: "capacity", waits, updateHref: id ? updateHref(id) : null } : null;
    }
    const lead = stalledLead(work, agents, stalled);
    return { key: "stalled", count, waits, lead: lead?.name ?? null, href: lead && !lead.paused ? updateHref(lead.id) : lead ? companyHref(slug, `agents/${lead.id}`) : companyHref(slug, "agents"), leadId: lead?.id ?? null, leadPaused: lead?.paused ?? false };
  }
  return null;
}

/**
 * The lead responsible for the stalled work. Functional teams, section 4.3.
 *
 * A team can hold several functions, and each function has its own lead. The lead is the lead of a function with
 * open work. A paused lead comes first, because a paused lead runs nothing. A function with no lead of its own
 * uses the team's lead.
 */
function stalledLead(work: TeamWork, agents: readonly Agent[], stalled: readonly TaskListItem[]): { id: string; name: string | null; paused: boolean } | null {
  const open = work.functions.filter((fn) => stalled.some(item => item.businessFunctionId === fn.id));
  const leads = open.map((fn) => fn.leadAgentId ?? work.team.leadAgentId).filter((id): id is string => id !== null);
  const id = leads.find((lead) => agents.find((agent) => agent.id === lead)?.status === "paused") ?? leads[0] ?? work.team.leadAgentId;
  if (!id) return null;
  const name = agents.find((agent) => agent.id === id)?.name ?? (id === work.team.leadAgentId ? work.team.leadAgentName : null);
  return { id, name: name ?? null, paused: agents.find((agent) => agent.id === id)?.status === "paused" };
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


function CapacityWaits({ waits, onTrack = false, updateHref }: { waits: FunctionWait[]; onTrack?: boolean; updateHref?: string | null }) {
  const t = useTranslations("teams");
  return (
    <div data-testid="capacity-wait" className="space-y-2 rounded-xl border border-border bg-card px-5 py-4">
      {onTrack && !waits.some(w => w.olderRevisions || w.limitRetries || w.retries) && <p className="text-sm font-semibold">{t("whyNothingRuns.onTrack")}</p>}
      {waits.map(({ functionId, name, queued, capacity, releaseAt, evidenceCheckAt, awaitingCheck, privateReleases, olderRevisions, retries, limitRetries }) => (
        <p key={functionId} className="text-[13px] text-foreground">
          {privateReleases > 0 && <>{t("whyNothingRuns.privateReleases", { count: privateReleases })} </>}
          {limitRetries > 0 && <>{t("whyNothingRuns.limitRetries", { count: limitRetries })} </>}
          {retries > 0 && <>{t("whyNothingRuns.uploadRetries", { count: retries })} </>}
          {olderRevisions > 0 && <>{t("whyNothingRuns.olderRevisions", { count: olderRevisions })} </>}
          {!capacity && (releaseAt || awaitingCheck) && queued > 0
            ? t("whyNothingRuns.scheduledVideos")
            : queued > 0 && t("whyNothingRuns.queued", { fn: name, count: queued })}
          {capacity && <> {t("whyNothingRuns.capacity", capacity)}</>}
          {evidenceCheckAt && <> {t("whyNothingRuns.evidenceCheck", { time: formatDateTime(evidenceCheckAt) })}</>}
          {releaseAt && <> {t("whyNothingRuns.release", { time: formatDateTime(releaseAt) })}</>}
        </p>
      ))}
      {updateHref && <Button asChild size="sm" variant="outline"><Link href={updateHref}>{t("whyNothingRuns.ask")}</Link></Button>}
    </div>
  );
}

/** The reason the team stopped, or the work it waits for. */
export function WhyNothingRunsBar({ why }: { why: WhyNothingRuns }) {
  const t = useTranslations("teams");
  if (why.key === "capacity") return <CapacityWaits waits={why.waits} onTrack updateHref={why.updateHref} />;
  if (why.key === "stalled") {
    const action = why.leadId && !why.leadPaused ? t("whyNothingRuns.ask")
      : why.lead ? t("whyNothingRunsAction.stalled", { lead: why.lead }) : t("whyNothingRunsAction.stalledNoLead");
    return <>
      <div data-testid="why-nothing-runs" role="status" className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span>{t("whyNothingRuns.stalled", { count: why.count })}</span>
        <Link href={why.href} className="underline underline-offset-4 hover:text-foreground">{action}</Link>
      </div>
      {why.waits.length > 0 && <CapacityWaits waits={why.waits} />}
    </>;
  }
  const sentence = why.key === "stopped"
      ? t("whyNothingRuns.stopped", { agent: why.agent, sentence: why.sentence })
      : why.key === "settingUp" ? t("whyNothingRuns.settingUp", { fn: why.fn, count: why.count }) : why.key === "settingUpMany" ? t("whyNothingRuns.settingUpMany", { functions: why.functions, count: why.count }) : why.key === "paused" ? t("whyNothingRuns.paused", { fn: why.fn }) : t(`whyNothingRuns.${why.key}`);
  return (
    <div data-testid="why-nothing-runs" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/20 bg-danger/10 p-4">
      <div className="flex min-w-0 items-start gap-2">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger-text" aria-hidden />
        <p className="min-w-0 text-[13px] font-medium text-foreground">{sentence}</p>
      </div>
      <Button asChild size="sm">
        <Link href={why.href}>
          {t(`whyNothingRunsAction.${why.key}`)}
        </Link>
      </Button>
    </div>
  );
}

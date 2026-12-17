"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Play } from "lucide-react";
import type { Agent, Run } from "@hindsightai/shared";
import { RelativeTime, RunStatusGlyph, SectionLabel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { useAgentRuns, usePatchAgent } from "@/lib/api/agents";
import { inheritedEnvironment, useEnvironmentCapabilities, useEnvironments } from "@/lib/api/environments";
import { useHarnesses } from "@/lib/api/harnesses";
import { useWorkingAgents } from "@/lib/api/runs";
import { AgentRoleBadge } from "@/components/agent-role-badge";
import { AgentStatusBadge } from "@/components/agent-status-badge";
import { ApiKeysRow } from "@/components/agents/api-key-reveal";
import { ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { ManagerSelect } from "@/components/manager-select";
import { Markdown } from "@/components/markdown";
import { CardSkeleton } from "@/components/page-skeleton";

/** Check-in intervals offered, in minutes; 0 is off (the agent runs only on demand). A solution sets 5. */
const CHECK_IN_MINUTES = [0, 5, 15, 30, 60, 240, 1440] as const;

/**
 * The interval in whole minutes, as the picker shows it.
 *
 * Task 6.5: an interval the picker offers shows that option. Any other interval shows its own minutes. The
 * picker snapped 5 minutes to "Off" while the agent checked in every 5 minutes, so it no longer rounds.
 */
export function checkInMinutes(intervalSec: number): number {
  return Math.max(0, Math.round(intervalSec / 60));
}

/** The options the picker lists: the offered ones, and the stored interval when it is not one of them. */
function checkInOptions(current: number): number[] {
  return (CHECK_IN_MINUTES as readonly number[]).includes(current) ? [...CHECK_IN_MINUTES] : [...CHECK_IN_MINUTES, current].sort((a, b) => a - b);
}

/**
 * Task 6.5, B13: when the agent last ran, read once.
 *
 * The latest run card read the run's finish. The "Last run" row read the agent's start time. They said 2m and
 * 3m. Both read this now: the latest run's finish, then its start, then the agent's own time with no run.
 */
export function useLastRunAt(agent: Agent): { at: string | null; latest: Run | null; isPending: boolean } {
  const runs = useAgentRuns(agent.companyId, agent.id);
  const latest = runs.data?.pages[0]?.items[0] ?? null;
  const at = latest ? (latest.finishedAt ?? latest.startedAt ?? latest.createdAt) : agent.runtime.lastRunAt;
  return { at, latest, isPending: runs.isPending };
}

const CHIP = "h-7 w-auto max-w-full justify-end gap-1 border-transparent bg-transparent px-1.5 text-[13px] shadow-none hover:border-border hover:bg-accent/60";

/** The agent's latest run: its outcome, what it was on, when, and what it said it did. */
function LatestRun({ agent, agentsRoot }: { agent: Agent; agentsRoot: string }) {
  const t = useTranslations("agents.overview");
  const tr = useTranslations("runs.status");
  const { at, latest, isPending } = useLastRunAt(agent);
  if (isPending) return <CardSkeleton className="h-24" />;
  return (
    <section className="flex flex-col gap-2" aria-labelledby="agent-latest-run">
      <SectionLabel id="agent-latest-run" action={<Link href={`${agentsRoot}/${agent.id}/runs`} className="text-muted-foreground hover:text-foreground hover:underline">{t("allRuns")}</Link>}>
        {t("latestRun")}
      </SectionLabel>
      {!latest ? (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-5 text-[13px] text-muted-foreground">
          <Play className="size-4" />
          {t("noRuns", { name: agent.name })}
        </div>
      ) : (
        // The summary can link a task, and a link must not hold a link. So the head row opens the run, and the summary sits below it.
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
          <Link href={`${agentsRoot}/${agent.id}/runs/${latest.id}`} className="-m-1 flex items-center gap-2 rounded-md p-1 text-[12px] text-muted-foreground transition-colors hover:bg-accent/60">
            <RunStatusGlyph status={latest.status} label={tr(latest.status)} size="sm" />
            <span className="font-medium text-foreground">{tr(latest.status)}</span>
            <span className="font-mono text-[11px]">{latest.id.slice(0, 8)}</span>
            {at ? <RelativeTime at={at} ago className="ml-auto" /> : null}
          </Link>
          {latest.summary ? (
            <div className="text-[13px]">
              <Markdown>{latest.summary}</Markdown>
            </div>
          ) : (
            <span className="text-[13px] text-muted-foreground">{t("noSummary")}</span>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * P9 W5: what an operator wants to know first — the latest run, who this is and who it reports to, and what runs it.
 * The manager and the check-in interval are set here as chips, as the old rail did. `agentsRoot` is where the
 * agent pages sit, so the run links and the report links stay inside a team.
 */
export function AgentOverview({ agent, agents, agentsRoot }: { agent: Agent; agents: Agent[]; agentsRoot: string }) {
  const t = useTranslations("agents.page");
  const to = useTranslations("agents.overview");
  const patch = usePatchAgent(agent.companyId, agent.id);
  const harnesses = useHarnesses(agent.companyId);
  // The rail and the page header read the same set, so all three say the same thing.
  const working = useWorkingAgents(agent.companyId).has(agent.id);
  const environments = useEnvironments(agent.companyId);
  const capabilities = useEnvironmentCapabilities(agent.companyId);
  const manager = agents.find((candidate) => candidate.id === agent.reportsToAgentId) ?? null;
  const reports = agents.filter((candidate) => candidate.reportsToAgentId === agent.id && candidate.status !== "retired");
  const harnessLabel = agent.harness ? (harnesses.data?.items.find((h) => h.kind === agent.harness?.kind)?.label ?? agent.harness.kind) : null;
  const model = typeof agent.harness?.config["model"] === "string" ? String(agent.harness.config["model"]) : null;
  const matrix = capabilities.data?.harnesses.find(harness => harness.kind === agent.harness?.kind) ?? null;
  const environment = agent.environmentId
    ? environments.data?.find(e => e.id === agent.environmentId)
    : inheritedEnvironment(environments.data ?? [], matrix);
  const locked = agent.status === "retired" || patch.isPending;
  const lastRunAt = useLastRunAt(agent).at;
  // UX fixes, Task 10: a new agent starts with its timer off. A timer that is off shows Off, whatever the interval.
  const minutes = agent.heartbeat.enabled ? checkInMinutes(agent.heartbeat.intervalSec) : 0;

  return (
    <div className="flex flex-col gap-6">
      <LatestRun agent={agent} agentsRoot={agentsRoot} />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border bg-card">
          <ContextPaneSection title={to("identity")}>
            <PropertyRow label={t("role")}>
              <AgentRoleBadge role={agent.role} />
            </PropertyRow>
            <PropertyRow label={t("title")}>{agent.title}</PropertyRow>
            <PropertyRow label={t("status")}>
              <AgentStatusBadge status={agent.status} runtime={agent.runtime} working={working} />
            </PropertyRow>
            <PropertyRow label={t("manager")}>
              <ManagerSelect value={agent.reportsToAgentId} candidates={agents} excludeId={agent.id} disabled={locked} onChange={(managerId) => patch.mutate({ reportsToAgentId: managerId }, { onSuccess: () => toast.success(t("managerUpdated")) })} className={CHIP} />
            </PropertyRow>
            <PropertyRow label={t("reports")} stacked={reports.length > 0}>
              {reports.length === 0 ? (
                <span className="text-muted-foreground">{t("noReports")}</span>
              ) : (
                <ul className="flex flex-col gap-1">
                  {reports.map((report) => (
                    <li key={report.id}>
                      <Link href={`${agentsRoot}/${report.id}`} className="font-medium text-primary hover:underline">
                        {report.name}
                      </Link>
                      <span className="text-muted-foreground"> · {report.title}</span>
                    </li>
                  ))}
                </ul>
              )}
            </PropertyRow>
            {manager ? null : null}
          </ContextPaneSection>
        </div>
        <div className="rounded-lg border border-border bg-card">
          <ContextPaneSection title={to("runtime")}>
            <PropertyRow label={to("harness")}>{harnessLabel ? <span>{harnessLabel}</span> : <span className="text-muted-foreground">{to("noHarness")}</span>}</PropertyRow>
            <PropertyRow label={to("model")}>{model ? <span className="font-mono text-[12px]">{model}</span> : <span className="text-muted-foreground">—</span>}</PropertyRow>
            <PropertyRow label={to("environment")}>{environment?.name ?? <span className="text-muted-foreground">—</span>}</PropertyRow>
            <PropertyRow label={to("lastRun")}>{lastRunAt ? <RelativeTime at={lastRunAt} ago /> : <span className="text-muted-foreground">{to("never")}</span>}</PropertyRow>
            <PropertyRow label={t("checkIns")}>
              <Select value={String(minutes)} disabled={locked} onValueChange={(minutes) => patch.mutate({ heartbeat: { intervalSec: Number(minutes) * 60, enabled: Number(minutes) > 0 } }, { onSuccess: () => toast.success(t("checkInsUpdated")) })}>
                <SelectTrigger aria-label={t("checkIns")} className={CHIP}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {checkInOptions(minutes).map((option) => (
                    <SelectItem key={option} value={String(option)}>
                      {(CHECK_IN_MINUTES as readonly number[]).includes(option) ? t(`checkInterval.${option}`) : t("checkIntervalMinutes", { count: option })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </PropertyRow>
            <PropertyRow label={t("apiKeys")}>
              <ApiKeysRow agent={agent} />
            </PropertyRow>
          </ContextPaneSection>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { onBehalfOfRun } from "@hindsight-os/shared";
import { Button, Card, CardContent } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { agentsHref } from "@/components/nav-items";
import { useAgent } from "@/lib/api/agents";
import { useRun, useRunTasks, useWatchdogDecision } from "@/lib/api/runs";
import { useTask, useTasksByIds } from "@/lib/api/tasks";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useOnBehalfOf } from "@/components/audit/agent-action-sentence";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { PageSkeleton } from "@/components/page-skeleton";
import { RunControls } from "@/components/runs/run-controls";
import { RunTranscript } from "@/components/runs/run-transcript";
import { TaskStatusBadge } from "@/components/task-status-badge";

/**
 * One run: the header with who and on what, the controls, the silent-run decision when the watchdog asks for one,
 * on whose behalf it ran, the tasks it touched, and the transcript. With `teamSlug`, the run opened from an agent
 * inside that team, and the agent link stays inside the team.
 */
export function RunPage({ agentId, runId, teamSlug }: { agentId: string; runId: string; teamSlug?: string | undefined }) {
  const company = useCompany();
  const t = useTranslations("runs");
  const tn = useTranslations("nav");
  const run = useRun(company.id, runId);
  const agent = useAgent(company.id, agentId);
  const task = useTask(company.id, run.data?.taskId ?? "", { enabled: !!run.data?.taskId });
  const decide = useWatchdogDecision(company.id, runId);
  // The audit tab says the same words for the same run. With no task, a timer run acted for the clock.
  const behalfWords = useOnBehalfOf(company.id, []);
  const behalf = run.data ? behalfWords(onBehalfOfRun(task.data?.origin ?? null, run.data.taskId !== null, run.data.invocationSource)) : null;
  if (run.isPending) return <PageSkeleton />;
  if (run.error) {
    return (
      <PageContainer>
        <ErrorState error={run.error} onRetry={() => void run.refetch()} />
      </PageContainer>
    );
  }
  const current = run.data;
  const silent = current.watchdog === "suspicious" || current.watchdog === "critical";
  return (
    <PageContainer>
      {/* P10: the same sticky header as every other page. The agent and the task are its crumbs, and the controls its actions. */}
      <PageHeader
        title={tn("agents")}
        titleHref={teamSlug ? undefined : agentsHref(company.slug)}
        crumbs={[
          { label: agent.data?.name ?? t("agent"), href: `${agentsHref(company.slug, teamSlug)}/${agentId}` },
          task.data ? { label: task.data.identifier, href: `/c/${company.slug}/tasks/${task.data.identifier}`, mono: true } : { label: t("checkIn") },
        ]}
        actions={<RunControls run={current} companyId={company.id} />}
      />
      {silent ? (
        <div role="group" aria-label={t("silentHeading")} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-[21px] text-[13px]">
          <span className="flex-1">{t("silentPrompt", { agent: agent.data?.name ?? t("agent") })}</span>
          <Button variant="outline" size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ decision: "snooze", snoozeMinutes: 30 }, { onSuccess: () => toast.success(t("snoozed")) })}>
            {t("keepWaiting")}
          </Button>
          <Button variant="ghost" size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ decision: "dismiss" }, { onSuccess: () => toast.success(t("dismissed")) })}>
            {t("thisIsFine")}
          </Button>
          <Button variant="destructive" size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ decision: "kill" }, { onSuccess: () => toast.success(t("stopped")) })}>
            {t("stopIt")}
          </Button>
        </div>
      ) : null}
      {behalf ? (
        <p data-testid="run-behalf" className="text-[13px] text-muted-foreground">
          {t("onBehalfOf", { who: behalf })}
        </p>
      ) : null}
      <TasksTouched companyId={company.id} slug={company.slug} runId={runId} />
      <RunTranscript run={current} companyId={company.id} blockedReason={task.data?.blockedReason ?? null} />
    </PageContainer>
  );
}

/** Task 8.4: every task the run touched or made, each with its status. */
function TasksTouched({ companyId, slug, runId }: { companyId: string; slug: string; runId: string }) {
  const t = useTranslations("runs");
  const ids = useRunTasks(companyId, runId);
  const tasks = useTasksByIds(companyId, ids.data?.taskIds ?? []);
  return (
    <Card role="region" aria-label={t("tasksTouched")}>
      <CardContent className="flex flex-col gap-2 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("tasksTouched")}</h2>
        {ids.isSuccess && ids.data.taskIds.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("noTasksTouched")}</p> : null}
        <ul className="flex flex-col gap-2">
          {(ids.data?.taskIds ?? []).map((taskId, index) => {
            const found = tasks[index]?.data;
            return (
              <li key={taskId} className="flex flex-wrap items-center gap-3 border-b border-border/40 pb-2 text-[13px] last:border-b-0">
                {found ? (
                  <>
                    <Link href={`/c/${slug}/tasks/${found.identifier}`} className="font-mono text-[12px] text-primary hover:underline">
                      {found.identifier}
                    </Link>
                    <span className="min-w-0 flex-1 truncate text-foreground">{found.title}</span>
                    <TaskStatusBadge status={found.status} />
                  </>
                ) : (
                  <span className="text-muted-foreground">{t("loadingTask")}</span>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

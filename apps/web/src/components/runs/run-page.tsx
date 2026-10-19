"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgent } from "@/lib/api/agents";
import { useRun, useWatchdogDecision } from "@/lib/api/runs";
import { useTask } from "@/lib/api/tasks";
import { PageContainer } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { PageSkeleton } from "@/components/page-skeleton";
import { RunControls } from "@/components/runs/run-controls";
import { RunTranscript } from "@/components/runs/run-transcript";

/** One run: who, on what, the controls, the silent-run decision when the watchdog asks for one, and the transcript. */
export function RunPage({ agentId, runId }: { agentId: string; runId: string }) {
  const company = useCompany();
  const t = useTranslations("runs");
  const run = useRun(company.id, runId);
  const agent = useAgent(company.id, agentId);
  const task = useTask(company.id, run.data?.taskId ?? "", { enabled: !!run.data?.taskId });
  const decide = useWatchdogDecision(company.id, runId);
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
      <div className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
        <Link href={`/c/${company.slug}/agents/${agentId}`} className="hover:underline">
          {agent.data?.name ?? t("agent")}
        </Link>
        <span aria-hidden>/</span>
        {task.data ? (
          <Link href={`/c/${company.slug}/tasks/${task.data.identifier}`} className="font-mono text-foreground hover:underline">
            {task.data.identifier}
          </Link>
        ) : (
          <span>{t("checkIn")}</span>
        )}
        <div className="flex-1" />
        <RunControls run={current} companyId={company.id} />
      </div>
      {silent ? (
        <div role="group" aria-label={t("silentHeading")} className="flex flex-wrap items-center gap-2 rounded-[16px] border border-border bg-card p-[21px] text-[13px]">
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
      <RunTranscript run={current} companyId={company.id} blockedReason={task.data?.blockedReason ?? null} />
    </PageContainer>
  );
}

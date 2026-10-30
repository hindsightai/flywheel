"use client";

import { useTranslations } from "next-intl";
import { SectionLabel } from "@hindsight-os/ui";
import { isLiveStatus, useTaskRuns } from "@/lib/api/runs";
import { useTask } from "@/lib/api/tasks";
import { useActorLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { TaskConversation } from "@/components/tasks/task-conversation";

/**
 * The agent on a work item: its live run, what it has said, and a box to answer it.
 *
 * `day-zero.html#queue` draws "An agent is on it". The conversation on the task page already holds the run
 * block, the thread and the composer. This is that conversation on the work item, so a person never has to
 * find the task to watch the work or to speak to the agent.
 */
export function AgentOnIt({ companyId, taskId }: { companyId: string; taskId: string }) {
  const t = useTranslations("workItem");
  const organization = useCompany();
  const task = useTask(companyId, taskId);
  const runs = useTaskRuns(companyId, taskId);
  const label = useActorLabel(companyId);
  if (task.isPending) return <CardSkeleton className="h-40" />;
  if (task.error) return <ErrorState error={task.error} onRetry={() => void task.refetch()} />;
  const live = (runs.data?.items ?? []).some((run) => isLiveStatus(run.status));
  const agentName = task.data.assignee ? label(task.data.assignee) : null;
  return (
    <section className="flex flex-col gap-3" data-testid="agent-on-it">
      <SectionLabel>{live ? t("agentIsOnIt", { agent: agentName ?? t("anAgent") }) : t("whatTheAgentDid")}</SectionLabel>
      <TaskConversation companyId={companyId} task={task.data} slug={organization.slug} />
    </section>
  );
}

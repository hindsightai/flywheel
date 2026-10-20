"use client";

import { useTranslations } from "next-intl";
import type { InboxDecision } from "@hindsight-os/shared";
import { useInbox } from "@/lib/api/inbox";
import { useTaskInteractions } from "@/lib/api/interactions";
import { ApprovalCard } from "@/components/approvals/approval-card";
import { InteractionCard } from "@/components/tasks/interaction-card";

type ApprovalDecision = Extract<InboxDecision, { kind: "approval" }>;

/**
 * The inbox, mirrored on the task it is about: everything on this task that is waiting for one answer, above the
 * description, so the operator never has to find the inbox to answer something on the task they are already reading.
 * The approvals come from the inbox the sidebar has already loaded — the same rows, the same order, one source.
 */
export function TaskDecisions({ companyId, taskId, slug }: { companyId: string; taskId: string; slug: string }) {
  const t = useTranslations("interactions");
  const interactions = useTaskInteractions(companyId, taskId);
  const inbox = useInbox(companyId);

  const pending = (interactions.data ?? []).filter((interaction) => interaction.status === "pending");
  const approvals = (inbox.data?.decisions ?? []).filter((decision): decision is ApprovalDecision => decision.kind === "approval" && decision.tasks.some((task) => task.id === taskId));
  if (pending.length === 0 && approvals.length === 0) return null;

  return (
    <section aria-labelledby="task-decisions" className="flex flex-col gap-3">
      <h2 id="task-decisions" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
        {t("heading")}
      </h2>
      {approvals.map((decision) => (
        <ApprovalCard key={decision.approval.id} approval={decision.approval} companyId={companyId} slug={slug} />
      ))}
      {pending.map((interaction) => (
        <InteractionCard key={interaction.id} interaction={interaction} companyId={companyId} />
      ))}
    </section>
  );
}

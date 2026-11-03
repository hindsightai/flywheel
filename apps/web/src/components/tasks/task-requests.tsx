"use client";

import { useTranslations } from "next-intl";
import { useTaskInteractions } from "@/lib/api/interactions";
import { reviewHref } from "@/components/nav-items";
import { InteractionCard } from "@/components/tasks/interaction-card";

/**
 * What waits on you on this task, above the description.
 *
 * Every request for the person is a request on a task. The task page shows each pending one at the top, so the person
 * answers it on the task they already read. An `approve` request that sends a deliverable out links to its review.
 * On a connect task, the connect panel holds "I connected it", so the cards draw no accept.
 */
export function TaskRequests({ companyId, taskId, identifier, slug, connectTask = false }: { companyId: string; taskId: string; identifier: string; slug: string; connectTask?: boolean }) {
  const t = useTranslations("interactions");
  const interactions = useTaskInteractions(companyId, taskId);
  const pending = (interactions.data ?? []).filter((interaction) => interaction.status === "pending");
  if (pending.length === 0) return null;

  return (
    <section aria-labelledby="task-requests" className="flex flex-col gap-3">
      <h2 id="task-requests" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
        {t("heading")}
      </h2>
      {pending.map((interaction) => (
        <InteractionCard key={interaction.id} interaction={interaction} companyId={companyId} reviewHref={reviewHref(slug, identifier)} hideAccept={connectTask} />
      ))}
    </section>
  );
}

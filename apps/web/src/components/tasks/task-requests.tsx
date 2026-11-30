"use client";

import { useTranslations } from "next-intl";
import { useTaskInteractions } from "@/lib/api/interactions";
import { reviewHref } from "@/components/nav-items";
import { InteractionCard } from "@/components/tasks/interaction-card";

/**
 * What waits on you on this task, at the end of the thread.
 *
 * Every request for the person is a request on a task. The task page opens on this section, so the person lands on
 * the form. This is the one answer surface on the page. An `approve` request that sends a deliverable out links to
 * its review. A request to read a document is answered in the page's decision bar, so it has no card here. On a connect task, the connect panel holds "I connected it", so the cards draw no accept.
 */
export function TaskRequests({ companyId, taskId, identifier, slug, connectTask = false, requestInBar = null, pageTitle = null }: { companyId: string; taskId: string; identifier: string; slug: string; connectTask?: boolean; requestInBar?: string | null; pageTitle?: string | null }) {
  const t = useTranslations("interactions");
  const interactions = useTaskInteractions(companyId, taskId);
  const pending = (interactions.data ?? []).filter((interaction) => interaction.status === "pending" && interaction.id !== requestInBar);
  if (pending.length === 0) return null;

  return (
    <section aria-labelledby="task-requests" className="flex flex-col gap-3">
      <h2 id="task-requests" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
        {t("heading")}
      </h2>
      {pending.map((interaction) => (
        <InteractionCard key={interaction.id} interaction={interaction} companyId={companyId} reviewHref={reviewHref(slug, identifier, interaction.id)} hideAccept={connectTask} pageTitle={pageTitle} />
      ))}
    </section>
  );
}

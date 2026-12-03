"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { TaskInteraction } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { reviewHref } from "@/components/nav-items";
import { InteractionCard } from "@/components/tasks/interaction-card";

/** A request the section draws. `withdrawn` is a form the person had open when the agent took it back. */
export type RequestInPlace = { interaction: TaskInteraction; withdrawn: boolean };

/**
 * The requests the section draws: each pending request, and each request the person saw pending on this visit that
 * the agent then withdrew. Issue 4: the agent withdrew a script while the person read it, the form left the page, and
 * the page jumped. A withdrawn form now stays where it was, drawn as it last was, until the person dismisses it or
 * leaves the page.
 */
export function useRequestsInPlace(interactions: readonly TaskInteraction[] | undefined, requestInBar: string | null) {
  const open = useRef(new Map<string, TaskInteraction>());
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const shown: RequestInPlace[] = [];
  for (const interaction of interactions ?? []) {
    if (interaction.status === "pending" && interaction.id !== requestInBar) {
      open.current.set(interaction.id, interaction);
      shown.push({ interaction, withdrawn: false });
      continue;
    }
    const last = open.current.get(interaction.id);
    if (interaction.status === "withdrawn" && last && !dismissed.has(interaction.id)) shown.push({ interaction: last, withdrawn: true });
  }
  const dismiss = (id: string) => setDismissed((before) => new Set(before).add(id));
  return { shown, dismiss };
}

/**
 * What waits on you on this task, at the end of the thread.
 *
 * Every request for the person is a request on a task. The task page opens on this section, so the person lands on
 * the form. This is the one answer surface on the page. An `approve` request that sends a deliverable out links to
 * its review. A request to read a document is answered in the page's decision bar, so it has no card here. On a connect task, the connect panel holds "I connected it", so the cards draw no accept.
 */
export function TaskRequests({ requests, onDismiss, identifier, slug, connectTask = false, pageTitle = null, companyId }: { requests: readonly RequestInPlace[]; onDismiss: (id: string) => void; companyId: string; identifier: string; slug: string; connectTask?: boolean; pageTitle?: string | null }) {
  const t = useTranslations("interactions");
  if (requests.length === 0) return null;

  return (
    <section aria-labelledby="task-requests" className="flex flex-col gap-3">
      {/* The heading stays when only a withdrawn form is left, so the form does not move up. Its words change. */}
      <h2 id="task-requests" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
        {requests.some((request) => !request.withdrawn) ? t("heading") : t("headingWithdrawn")}
      </h2>
      {requests.map(({ interaction, withdrawn }) => (
        // One shape for both, so the form keeps its state and its height when the agent withdraws it.
        <div key={interaction.id} data-testid={withdrawn ? "withdrawn-request" : undefined} className="flex flex-col">
          {withdrawn ? (
            // It takes no height, so the text the person reads does not move. It stays in view while the card is.
            <div className="sticky top-16 z-10 flex h-0 justify-end">
              <div role="status" className="mr-2 mt-2 flex items-center gap-2 rounded-md border border-border bg-card py-1 pl-3 pr-1 text-[12px] leading-[17px] text-foreground shadow-md">
                <span>{t("withdrawnInPlace")}</span>
                <Button type="button" variant="ghost" size="sm" className="h-6 px-2" onClick={() => onDismiss(interaction.id)}>
                  {t("dismissWithdrawn")}
                </Button>
              </div>
            </div>
          ) : null}
          {/* A withdrawn form stays as the person last saw it. Its buttons no longer answer anything. */}
          <fieldset disabled={withdrawn} className="m-0 min-w-0 border-0 p-0">
            <InteractionCard interaction={interaction} companyId={companyId} reviewHref={reviewHref(slug, identifier, interaction.id)} hideAccept={connectTask} pageTitle={pageTitle} />
          </fieldset>
        </div>
      ))}
    </section>
  );
}

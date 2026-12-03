"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { TaskInteraction } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useActorLabel } from "@/components/actor-chip";
import { reviewHref } from "@/components/nav-items";
import { useAnsweredHere } from "@/lib/api/interactions";
import { useMe } from "@/lib/api/me";
import { InteractionCard } from "@/components/tasks/interaction-card";

/**
 * A request the page draws in place. `drawn` is what the page drew for it while it waited: the request itself for a
 * form, the requested document for the decision bar. `gone` is the request as it is now, once it waits no more because
 * the agent withdrew it or someone else answered it. It is null while the request waits.
 */
export type KeptInPlace<T> = { id: string; drawn: T; gone: TaskInteraction | null };

/** A request the section draws as a form. */
export type RequestInPlace = KeptInPlace<TaskInteraction>;

/**
 * What the page draws for requests that wait, and for each request it drew on this visit that then stopped waiting
 * without the person's answer from this tab. Issue 4: the agent withdrew a script while the person read it, the form
 * left the page, and the page jumped. The same happened when someone else answered it. Such a request now stays where
 * it was, drawn as it last was, until the person dismisses it or leaves the page. An answer the person gives here
 * leaves the page as before.
 *
 * `draw` says what the page draws for a request while it waits there, or null when it draws nothing for it.
 */
export function useKeptInPlace<T>(companyId: string, interactions: readonly TaskInteraction[] | undefined, draw: (interaction: TaskInteraction) => T | null) {
  const answeredHere = useAnsweredHere(companyId);
  const seen = useRef(new Map<string, T>());
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const shown: KeptInPlace<T>[] = [];
  for (const interaction of interactions ?? []) {
    const drawn = draw(interaction);
    if (drawn !== null) {
      seen.current.set(interaction.id, drawn);
      shown.push({ id: interaction.id, drawn, gone: null });
      continue;
    }
    // The person's own answer. The page stops keeping it, so the record of the answer stays its own after a while.
    if (answeredHere.has(interaction.id)) {
      seen.current.delete(interaction.id);
      continue;
    }
    const last = seen.current.get(interaction.id);
    if (last !== undefined && interaction.status !== "pending" && !dismissed.has(interaction.id)) shown.push({ id: interaction.id, drawn: last, gone: interaction });
  }
  const dismiss = (id: string) => setDismissed((before) => new Set(before).add(id));
  return { shown, dismiss };
}

/** The forms the section draws: each pending request that is not in the decision bar, and each one kept in place. */
export function useRequestsInPlace(companyId: string, interactions: readonly TaskInteraction[] | undefined, requestInBar: string | null) {
  return useKeptInPlace(companyId, interactions, (interaction) => (interaction.status === "pending" && interaction.id !== requestInBar ? interaction : null));
}

/**
 * What the page says about a request it keeps in place: who closed it, that nothing waits on the person, and a way
 * to dismiss it. The caller places it so it takes no height.
 */
export function KeptNotice({ gone, companyId, onDismiss }: { gone: TaskInteraction; companyId: string; onDismiss: () => void }) {
  const t = useTranslations("interactions");
  const label = useActorLabel(companyId);
  const me = useMe();
  const by = gone.resolvedBy;
  const text =
    gone.status === "withdrawn"
      ? t("withdrawnInPlace")
      : by === null
        ? t("answeredInPlaceUnknown")
        : by.kind === "user"
          ? by.id === me.data?.user.id
            ? t("answeredInPlaceByYou")
            : t("answeredInPlaceBySomeone")
          : t("answeredInPlace", { name: label(by) ?? "" });
  return (
    <div role="status" className="flex items-center gap-2 rounded-md border border-border bg-card py-1 pl-3 pr-1 text-[12px] leading-[17px] text-foreground shadow-md">
      <span>{text}</span>
      <Button type="button" variant="ghost" size="sm" className="h-6 px-2" onClick={onDismiss}>
        {t("dismissInPlace")}
      </Button>
    </div>
  );
}

/** The heading over the forms when none waits any more: what happened to all of them. */
function keptHeading(requests: readonly RequestInPlace[]): "headingWithdrawn" | "headingAnswered" | "headingClosed" {
  if (requests.every((request) => request.gone?.status === "withdrawn")) return "headingWithdrawn";
  if (requests.every((request) => request.gone?.status !== "withdrawn")) return "headingAnswered";
  return "headingClosed";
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
      {/* The heading stays when only kept forms are left, so the forms do not move up. Its words change. */}
      <h2 id="task-requests" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
        {requests.some((request) => request.gone === null) ? t("heading") : t(keptHeading(requests))}
      </h2>
      {requests.map(({ drawn: interaction, gone }) => (
        // One shape for both, so the form keeps its state and its height when it stops waiting.
        <div key={interaction.id} data-testid={gone ? "kept-request" : undefined} className="flex flex-col">
          {gone ? (
            // It takes no height, so the text the person reads does not move. It stays in view while the card is.
            <div className="sticky top-16 z-10 flex h-0 justify-end">
              <div className="mr-2 mt-2">
                <KeptNotice gone={gone} companyId={companyId} onDismiss={() => onDismiss(interaction.id)} />
              </div>
            </div>
          ) : null}
          {/* A kept form stays as the person last saw it. Its buttons no longer answer anything. */}
          <fieldset disabled={gone !== null} className="m-0 min-w-0 border-0 p-0">
            <InteractionCard interaction={interaction} companyId={companyId} reviewHref={reviewHref(slug, identifier, interaction.id)} hideAccept={connectTask} pageTitle={pageTitle} />
          </fieldset>
        </div>
      ))}
    </section>
  );
}

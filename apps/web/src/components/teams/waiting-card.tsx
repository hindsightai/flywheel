"use client";

import { useTranslations } from "next-intl";
import type { Artifact, WaitingItem } from "@hindsight-os/shared";
import { Badge, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { reviewHref } from "@/components/nav-items";
import { ApprovalChain } from "@/components/teams/approval-chain";
import { DeliverableMedia } from "@/components/teams/deliverable-media";

/** Where a row opens. A deliverable opens in the review screen; everything else opens on its own work item. */
export function waitingHref(slug: string, item: WaitingItem, deliverable: boolean): string {
  return deliverable ? reviewHref(slug, item.case.id) : `/c/${slug}/cases/${item.case.id}`;
}

/** What the row asks for, in one word: decide, do it, or review. */
export function askLabel(item: WaitingItem, t: (key: string) => string): string {
  if (item.case.asks?.verb === "decide") return t("verbDecide");
  if (item.case.asks?.verb === "do") return t("verbDo");
  return t("verbReview");
}

/**
 * One work item waiting on a person.
 *
 * Deliverables and decisions sit in one grid, mixed across functions, because both are work items with an
 * ask and the person reads them in one pass. The card says which function it came from, so two numbers from
 * two platforms never read as one.
 */
export function WaitingCard({ slug, item, functionName, artifact, deliverable }: { slug: string; item: WaitingItem; functionName: string | null; artifact: Artifact | null; deliverable: boolean }) {
  const t = useTranslations("waiting");
  const href = waitingHref(slug, item, deliverable);

  return (
    <article data-testid="waiting-card" className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
      {deliverable ? <DeliverableMedia artifact={artifact} autoPlayable={false} className="aspect-video" /> : null}
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 text-[13px] font-medium text-foreground">
          <Link href={href} className="hover:underline">
            {item.case.title}
          </Link>
        </h3>
        <Badge variant={deliverable ? "default" : "warning"}>{askLabel(item, t)}</Badge>
      </div>
      <p className="truncate text-[12px] text-muted-foreground">
        {functionName ?? t("noFunction")} · <RelativeTime at={item.case.updatedAt} />
      </p>
      <ApprovalChain chain={item.chain} />
    </article>
  );
}

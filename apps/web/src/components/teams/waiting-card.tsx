"use client";

import { useTranslations } from "next-intl";
import type { Artifact, WaitingItem } from "@hindsight-os/shared";
import { Badge, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import type { WaitingOn } from "@/lib/traits";
import { reviewHref } from "@/components/nav-items";
import { ApprovalChain } from "@/components/teams/approval-chain";
import { DeliverableMedia } from "@/components/teams/deliverable-media";

/** Where a row opens. Work a person reviews opens in the review screen; everything else opens on its own work item. */
export function waitingHref(slug: string, item: WaitingItem, reviewable: boolean): string {
  return reviewable ? reviewHref(slug, item.case.id) : `/c/${slug}/cases/${item.case.id}`;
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
 *
 * `waitingOn` is set for a function whose work waits on somebody outside the company. The card then names
 * them and says since when. The team is not late on an invoice the customer holds.
 */
export function WaitingCard({
  slug,
  item,
  functionName,
  artifact,
  reviewable,
  waitingOn = null,
}: {
  slug: string;
  item: WaitingItem;
  functionName: string | null;
  artifact: Artifact | null;
  reviewable: boolean;
  waitingOn?: WaitingOn | null;
}) {
  const t = useTranslations("waiting");
  const href = waitingHref(slug, item, reviewable);

  return (
    <article data-testid="waiting-card" className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
      {reviewable ? <DeliverableMedia artifact={artifact} autoPlayable={false} className="aspect-video" /> : null}
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 text-[13px] font-medium text-foreground">
          <Link href={href} className="hover:underline">
            {item.case.title}
          </Link>
        </h3>
        <Badge variant={reviewable ? "default" : "warning"}>{askLabel(item, t)}</Badge>
      </div>
      <p className="truncate text-[12px] text-muted-foreground">
        {functionName ?? t("noFunction")} · <RelativeTime at={item.case.updatedAt} />
      </p>
      {waitingOn === null ? null : (
        <p data-testid="waits-on" className="truncate text-[12px] text-warning">
          {t("waitsOn", { who: waitingOn.who })} <RelativeTime at={waitingOn.since} prefix={t("since")} />
        </p>
      )}
      <ApprovalChain chain={item.chain} />
    </article>
  );
}

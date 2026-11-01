"use client";

import { useTranslations } from "next-intl";
import type { Artifact, WaitingItem } from "@hindsight-os/shared";
import { Badge, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import type { WaitingOn } from "@/lib/traits";
import { askKind } from "@/lib/work-item";
import { reviewHref } from "@/components/nav-items";
import { ApprovalChain } from "@/components/teams/approval-chain";
import { DeliverableMedia } from "@/components/teams/deliverable-media";

/**
 * Where a row opens: the task that does the work. A deliverable a person reviews opens in the review screen,
 * and everything else opens on its task page. A queued item names its tasks, and the work task comes first.
 */
export function waitingHref(slug: string, item: WaitingItem, reviewable: boolean): string {
  const work = item.case.tasks.find((link) => link.role === "work") ?? item.case.tasks[0];
  const identifier = work?.taskIdentifier ?? item.case.identifier;
  return reviewable ? reviewHref(slug, identifier) : `/c/${slug}/tasks/${identifier}`;
}

/** What the row asks for, in one word: decide, connect, do it, or review. */
export function askLabel(item: WaitingItem, t: (key: string) => string): string {
  const kind = askKind(item.case.asks);
  if (kind === "decide") return t("verbDecide");
  if (kind === "connect") return t("verbConnect");
  if (kind === "do") return t("verbDo");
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
  // A text deliverable shows its own words in the media slot. The line under the title would repeat them.
  const textInSlot = reviewable && artifact === null && item.case.description.trim().length > 0;

  return (
    // The title link covers the card, so the whole card opens the item. The title alone was a small target.
    <article data-testid="waiting-card" className="relative flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3 transition-colors hover:border-foreground/30">
      {reviewable ? <DeliverableMedia artifact={artifact} text={item.case.description} autoPlayable={false} className="aspect-video" /> : null}
      <div className="flex items-start justify-between gap-2">
        <h3 className="line-clamp-3 min-w-0 break-words text-[13px] font-medium text-foreground">
          <Link href={href} className="after:absolute after:inset-0 hover:underline">
            {item.case.title}
          </Link>
        </h3>
        <Badge variant={reviewable ? "default" : "warning"} className="shrink-0">
          {askLabel(item, t)}
        </Badge>
      </div>
      {/* What the item is for. The mock's cards carry it, and at day zero it is the whole reason to press one. */}
      {item.case.description && !textInSlot ? <p className="line-clamp-3 break-words text-[12px] text-muted-foreground">{item.case.description}</p> : null}
      <p className="truncate text-[12px] text-muted-foreground">
        {functionName ?? t("noFunction")} · <RelativeTime at={item.case.updatedAt} />
      </p>
      {waitingOn === null ? null : (
        <p data-testid="waits-on" className="truncate text-[12px] text-warning">
          {t("waitsOn", { who: waitingOn.who })} <RelativeTime at={waitingOn.since} prefix={t("since")} />
        </p>
      )}
      {/* A decision has no chain. A card that said so told the person nothing they could act on. */}
      {item.chain.length > 0 ? <ApprovalChain chain={item.chain} /> : null}
    </article>
  );
}

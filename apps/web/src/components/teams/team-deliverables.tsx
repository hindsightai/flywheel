"use client";

import { useTranslations } from "next-intl";
import type { WorkProductListItem } from "@hindsight-os/shared";
import { cn, RelativeTime, SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { DeliveryStatus } from "@/components/work-products/delivery-status";
import { usePreviewMedia } from "@/components/work-products/sent-out-card";
import { DeliverableMedia } from "@/components/teams/deliverable-media";
import { workProductPath } from "@/components/work-products/part-of-chip";

/**
 * What the team makes, as the object on the screen: one card per work product, its video or picture playing in the
 * card. A stopped work product is left out. Work that waits on the person comes first, then work with something to watch, then the rest, newest first.
 *
 * On 2026-11-19 the owner opened the dashboard of a video team and found text and no video. The mocks show the
 * videos first. A card with no media yet says which stage the work is in.
 *
 * A card plays the file the newest version names (`preview.mediaArtifactId`), and nothing else. On 2026-11-22 a 10 s
 * working clip, attached after the final of Short 6, played as the work (MYORGA-818).
 */
export function TeamDeliverables({ slug, companyId, items, allHref, title, fields, emptyText }: { slug: string; companyId: string; items: readonly WorkProductListItem[]; allHref: string; title?: string; fields?: ((item: WorkProductListItem) => React.ReactNode) | undefined; emptyText?: string | undefined }) {
  const t = useTranslations("teams.deliverables");
  if (items.length === 0) return emptyText ? <p className="text-sm text-muted-foreground">{emptyText}</p> : null;
  return (
    <section data-testid="team-deliverables" aria-labelledby="team-deliverables-title" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <SectionLabel id="team-deliverables-title">{title ?? t("title")}</SectionLabel>
        <Link href={allHref} className="text-[12px] font-medium text-muted-foreground hover:text-foreground hover:underline">
          {t("all")}
        </Link>
      </div>
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((item) => (
          <DeliverableCard key={item.id} slug={slug} companyId={companyId} item={item}>{fields?.(item)}</DeliverableCard>
        ))}
      </ul>
    </section>
  );
}

/** One card: the file the work product's newest version names, its title, and where it is. */
function DeliverableCard({ slug, companyId, item, children }: { slug: string; companyId: string; item: WorkProductListItem; children?: React.ReactNode }) {
  const t = useTranslations("teams.deliverables");
  const outcome = item.outcome;
  const artifact = usePreviewMedia(companyId, item.preview);
  return (
    <li data-testid="deliverable-card" className="flex min-w-0 flex-col gap-2">
      {artifact ? (
        <DeliverableMedia artifact={artifact} className="aspect-[9/16] bg-black" />
      ) : (
        <Link href={workProductPath(slug, item.id)} className="flex aspect-[9/16] w-full items-center justify-center rounded-lg border border-dashed border-border bg-muted/40 p-3 text-center text-[12px] text-muted-foreground hover:bg-muted">
          {item.preview?.text || (item.stage ? t("inStage", { stage: item.stage.name }) : t("noFile"))}
        </Link>
      )}
      <Link href={workProductPath(slug, item.id)} title={item.title} className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground hover:underline">
        {item.title}
      </Link>
      <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-muted-foreground">
        <span className={cn(item.flags.waitingOnYou && "font-medium text-warning-text")}>
          {item.flags.waitingOnYou ? t("waitsOnYou") : <DeliveryStatus item={item} fallback={item.stage?.name} />}
        </span>
        <RelativeTime at={outcome?.completedAt ?? outcome?.scheduledFor ?? outcome?.handedOverAt ?? item.updatedAt} ago />
      </p>
      {children}
    </li>
  );
}

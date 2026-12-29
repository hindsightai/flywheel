"use client";

import { documentReviewHref } from "@/lib/document-review-href";
import { useId } from "react";
import { FileText } from "lucide-react";
import { useWorkProduct } from "@/lib/api/work-products";
import { summaryOf } from "./deliverable-card";
import { useTranslations } from "next-intl";
import type { DashboardWidget, WorkProductListItem } from "@hindsightai/shared";
import { cn, RelativeTime, SectionLabel } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { formatCalendarDay, formatDay } from "@/lib/format";
import { DeliveryStatus } from "@/components/work-products/delivery-status";
import { SentOutCard, usePreviewMedia } from "@/components/work-products/sent-out-card";
import { DeliverableMedia } from "@/components/teams/deliverable-media";
import { resultPath } from "@/components/work-products/part-of-chip";

type CardLink = Extract<DashboardWidget, { kind: "inventory" }>["cardLink"];

function usesDocumentCard(item: WorkProductListItem, cardLink: CardLink) {
  const format = item.type.deliverableMedia;
  // A text preview can also be the script of a work product awaiting its final media.
  return format === "file" || (format === null && cardLink === "published_work");
}

function publishedHref(item: WorkProductListItem, cardLink: CardLink) {
  const outcome = item.outcome;
  if (cardLink !== "published_work" || outcome?.status !== "published" || !outcome.externalReference) return null;
  try {
    const url = new URL(outcome.externalReference);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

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
export function TeamDeliverables({ slug, companyId, items, allHref, title, fields, emptyText, cardLink }: { slug: string; companyId: string; items: readonly WorkProductListItem[]; allHref: string; cardLink?: CardLink; title?: string; fields?: ((item: WorkProductListItem) => React.ReactNode) | undefined; emptyText?: string | undefined }) {
  const t = useTranslations("teams.deliverables");
  const headingId = useId();
  if (items.length === 0) return emptyText ? <p className="text-sm text-muted-foreground">{emptyText}</p> : null;
  return (
    <section data-testid="team-deliverables" aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <SectionLabel id={headingId}>{title ?? t("title")}</SectionLabel>
        <Link href={allHref} aria-describedby={headingId} className="text-[12px] font-medium text-muted-foreground hover:text-foreground hover:underline">
          {t("all")}
        </Link>
      </div>
      <ul className={cn("grid gap-4", items.every(item => usesDocumentCard(item, cardLink)) ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4")}>
        {items.map((item, index) => (
          <DeliverableCard key={item.id} index={index} slug={slug} companyId={companyId} item={item} cardLink={cardLink}>{fields?.(item)}</DeliverableCard>
        ))}
      </ul>
    </section>
  );
}

/** One card: the file the work product's newest version names, its title, and where it is. */
function DeliverableCard({ index, slug, companyId, item, children, cardLink }: { index: number; cardLink?: CardLink; slug: string; companyId: string; item: WorkProductListItem; children?: React.ReactNode }) {
  const t = useTranslations("teams.deliverables");
  const outcome = item.outcome;
  const artifact = usePreviewMedia(companyId, item.preview);
  const preview = item.preview;
  const publicHref = publishedHref(item, cardLink);
  const documentTile = Boolean(publicHref || preview?.text.trim() || preview?.title || item.flags.waitingOnYou);
  const detail = useWorkProduct(companyId, !artifact && item.flags.waitingOnYou ? item.id : "");
  const review = detail.data?.pendingDocumentReview;
  const decision = useTranslations("workProduct.decision");
  const workHref = resultPath(slug, item);
  const heading = preview?.text.trimStart().match(/^#{1,6}[ \t]+([^\n]+)/)?.[1]?.trim();
  if (usesDocumentCard(item, cardLink) && !artifact?.asset?.contentType?.startsWith("video/")) {
    const datedPublication = outcome?.status === "published" && outcome.completedAt;
    const reviewHref = review ? documentReviewHref(slug, review) : null;
    return (
      <li data-testid="deliverable-card" className="grid min-w-0">
        <SentOutCard slug={slug} item={item} fn={null} index={index} href={publicHref ?? reviewHref ?? workHref} coverTitle={item.title}>
          {(review || !datedPublication || publicHref) && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {reviewHref && !publicHref ? <Link href={reviewHref} className="relative z-10 text-primary hover:underline">{decision("openReview")}</Link> : null}
            {review ? decision("awaitingVersion", { version: review.revisionNumber }) : !datedPublication && <DeliveryStatus item={item} fallback={item.stage?.name} />}
            {publicHref && <Link href={workHref} className="relative z-10 hover:underline">{t("workDetails")}</Link>}
          </div>}
          {children}
        </SentOutCard>
      </li>
    );
  }
  return (
    <li data-testid="deliverable-card" className="flex min-w-0 flex-col gap-2">
      {publicHref && artifact?.asset?.contentType?.startsWith("image/") ? (
        <a href={publicHref} aria-label={item.title}><DeliverableMedia artifact={artifact} className="aspect-[9/16] bg-black" /></a>
      ) : artifact ? (
        <DeliverableMedia artifact={artifact} className="aspect-[9/16] bg-black" />
      ) : documentTile ? (
        <Link href={publicHref ?? (review ? documentReviewHref(slug, review) : workHref)}
          className="relative block aspect-[9/16] w-full overflow-hidden rounded-lg border border-border bg-muted/40 hover:border-primary">
          <span className="absolute inset-0 flex min-w-0 flex-col items-start justify-center gap-2 overflow-hidden p-3 sm:p-4">
            <FileText aria-hidden className="size-5 shrink-0 text-muted-foreground" />
            <span className="line-clamp-1 text-xs text-muted-foreground">{item.stage?.name ?? item.type.label}</span>
            <span className="line-clamp-3 break-words text-sm font-medium leading-snug">{heading || preview?.title || summaryOf(preview?.text ?? "") || item.title}</span>
            {review && !publicHref && <span className="text-xs font-medium text-primary">{decision("openReview")}</span>}
          </span>
        </Link>
      ) : (
        <Link href={workHref} className="flex aspect-[9/16] w-full items-center justify-center rounded-lg border border-dashed border-border bg-muted/40 p-3 text-center text-[12px] text-muted-foreground hover:bg-muted">
          {item.stage ? t("inStage", { stage: item.stage.name }) : t("noFile")}
        </Link>
      )}
      <Link href={publicHref ?? workHref} title={item.title} className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground hover:underline">
        {item.title}
      </Link>
      <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-muted-foreground">
        <span className={cn(item.flags.waitingOnYou && "font-medium text-warning-text")}>
          {review ? decision("awaitingVersion", { version: review.revisionNumber }) : item.flags.waitingOnYou ? t("waitsOnYou") : <DeliveryStatus item={item} fallback={item.stage?.name} />}
        </span>
        {outcome?.publicationTimePrecision === "day" && outcome.completedAt ? formatCalendarDay(outcome.completedAt.slice(0, 10))
          : outcome?.publicationTimePrecision === "observed_by" && outcome.completedAt ? t("confirmedByDate", { date: formatDay(outcome.completedAt) })
          : <RelativeTime at={outcome?.completedAt ?? outcome?.scheduledFor ?? outcome?.handedOverAt ?? item.updatedAt} ago />}
      </p>
      {publicHref && <Link href={workHref} className="text-xs text-muted-foreground hover:underline">{t("workDetails")}</Link>}
      {children}
    </li>
  );
}

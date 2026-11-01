"use client";

import { useTranslations } from "next-intl";
import type { Artifact, BusinessFunction, Task } from "@hindsight-os/shared";
import { Badge, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { usePlatform } from "@/lib/team-work";
import { useCompany } from "@/components/company-context";
import { reviewHref } from "@/components/nav-items";
import { DeliverableMedia } from "@/components/teams/deliverable-media";

/**
 * One published deliverable in the gallery.
 *
 * Every card carries a platform chip, so two cards side by side never read as one number: a view count and
 * an impression count may sit in the same grid as long as each card says which platform reported it. The
 * gallery holds deliverables only, so no work product is ever drawn beside one.
 */
export function DeliverableCard({ slug, item, fn, artifact }: { slug: string; item: Task; fn: BusinessFunction | null; artifact: Artifact | null }) {
  const t = useTranslations("publishedWork");
  const company = useCompany();
  const platform = usePlatform(company.id, fn);

  return (
    <article data-testid="deliverable-card" className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3">
      <DeliverableMedia artifact={artifact} text={item.description} autoPlayable={false} className="aspect-[9/16]" />
      <h3 className="line-clamp-2 min-w-0 break-words text-[13px] font-medium text-foreground">
        <Link href={reviewHref(slug, item.identifier)} className="hover:underline">
          {item.title}
        </Link>
      </h3>
      <div className="flex items-center justify-between gap-2">
        {platform ? (
          <Badge variant="outline" data-testid="platform-chip">
            {platform}
          </Badge>
        ) : <span className="text-[11px] text-muted-foreground">{fn?.name ?? t("noFunction")}</span>}
        {item.completedAt ? <RelativeTime at={item.completedAt} className="shrink-0 text-[11px] text-muted-foreground" /> : null}
      </div>
    </article>
  );
}

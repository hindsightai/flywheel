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
export function DeliverableCard({
  slug,
  item,
  fn,
  artifact,
  agentName = null,
  wide = false,
}: {
  slug: string;
  item: Task;
  fn: BusinessFunction | null;
  artifact: Artifact | null;
  agentName?: string | null;
  /** The dashboard's card, as the guide of 2026-11-02 draws it: a short preview, the title, then the agent. */
  wide?: boolean;
}) {
  const t = useTranslations("publishedWork");
  const company = useCompany();
  const platform = usePlatform(company.id, fn);
  const source = platform ? (
    <Badge variant="outline" data-testid="platform-chip">
      {platform}
    </Badge>
  ) : (
    <span className="truncate text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{fn?.name ?? t("noFunction")}</span>
  );
  const when = item.completedAt ? <RelativeTime at={item.completedAt} className="shrink-0 text-[11px] text-muted-foreground" /> : null;
  const title = (
    <Link href={reviewHref(slug, item.identifier)} className="hover:underline">
      {item.title}
    </Link>
  );

  if (wide) {
    return (
      <article data-testid="deliverable-card" className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card">
        <div className="bg-muted/60 p-4 pb-0">
          <DeliverableMedia artifact={artifact} text={item.description} autoPlayable={false} className="aspect-[16/9] rounded-b-none" />
        </div>
        <div className="flex flex-1 flex-col gap-2 p-4">
          <div className="flex items-center justify-between gap-2">
            {source}
            {when}
          </div>
          <h3 className="line-clamp-2 min-w-0 break-words text-[15px] font-medium text-foreground">{title}</h3>
          {agentName ? <div className="mt-auto pt-1 text-[12px] text-muted-foreground">{agentName}</div> : null}
        </div>
      </article>
    );
  }

  return (
    <article data-testid="deliverable-card" className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3">
      <DeliverableMedia artifact={artifact} text={item.description} autoPlayable={false} className="aspect-[9/16]" />
      <h3 className="line-clamp-2 min-w-0 break-words text-[13px] font-medium text-foreground">{title}</h3>
      <div className="flex items-center justify-between gap-2">
        {source}
        {when}
      </div>
    </article>
  );
}

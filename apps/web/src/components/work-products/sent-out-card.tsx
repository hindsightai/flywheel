"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction, WorkProductListItem } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { formatDay } from "@/lib/format";
import { usePlatform } from "@/lib/team-work";
import { useCompany } from "@/components/company-context";
import { newestFacts } from "@/components/teams/work-board";
import { workProductPath } from "@/components/work-products/part-of-chip";

/**
 * One work product that went out, as the gallery draws it: its type, its title, the day it went out and its
 * newest readings. The card opens the work product's page.
 *
 * A card of a function that reads a platform carries a platform chip, so a view count and an impression count sit in
 * one grid without reading as one number.
 */
export function SentOutCard({ slug, item, fn }: { slug: string; item: WorkProductListItem; fn: BusinessFunction | null }) {
  const t = useTranslations("publishedWork");
  const company = useCompany();
  const platform = usePlatform(company.id, fn);
  const facts = newestFacts(item.latestFacts);
  return (
    <article data-testid="sent-out-card" className="relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm transition-colors hover:border-foreground/30">
      <div className="flex h-24 items-end justify-between gap-2 bg-primary/10 px-4 pb-3">
        <span className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-primary">{item.type.label}</span>
        {platform ? (
          <Badge variant="outline" data-testid="platform-chip">
            {platform}
          </Badge>
        ) : null}
      </div>
      <div className="flex flex-col gap-2 px-4 py-3.5">
        <h3 className="line-clamp-2 text-[15px] font-semibold leading-snug text-foreground">
          <Link href={workProductPath(slug, item.id)} className="after:absolute after:inset-0 hover:underline">
            {item.title}
          </Link>
        </h3>
        {item.sentOutAt ? <p className="text-[12px] text-muted-foreground">{t("sentOutOn", { date: formatDay(item.sentOutAt) })}</p> : null}
        {facts.length > 0 ? (
          <dl className="flex flex-wrap gap-x-6 gap-y-1">
            {facts.map((fact) => (
              <div key={fact.id} className="flex flex-col">
                <dt className="text-[11px] text-muted-foreground">{fact.measureName}</dt>
                <dd className="text-[14px] font-semibold tabular-nums text-foreground">{fact.value.toLocaleString("en-US")}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </article>
  );
}

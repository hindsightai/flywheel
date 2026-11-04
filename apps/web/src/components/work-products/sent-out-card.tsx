"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction, WorkProductListItem } from "@hindsight-os/shared";
import { Badge, cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useArtifact } from "@/lib/api/artifacts";
import { formatDay } from "@/lib/format";
import { usePlatform } from "@/lib/team-work";
import { useCompany } from "@/components/company-context";
import { summaryOf } from "@/components/teams/deliverable-card";
import { DeliverableMedia } from "@/components/teams/deliverable-media";
import { newestFacts } from "@/components/teams/work-board";
import { workProductPath } from "@/components/work-products/part-of-chip";

/** The tints of the card's top, in turn, so three cards side by side tell apart. */
const TINTS = ["bg-primary/10", "bg-success/10", "bg-warning/10"];

/**
 * One work product that went out, as the gallery draws it. The card opens the work product's page.
 *
 * The top is a picture of the deliverable. A picture or a video plays its own frame. A written deliverable is a small
 * page: its type, its title in large text, grey lines for the text, and its number in the gallery. The body names the
 * type, the day it went out, the title, the first two lines of the deliverable, its newest readings and the agent.
 *
 * A card of a function that reads a platform carries a platform chip, so a view count and an impression count sit in
 * one grid without reading as one number.
 */
export function SentOutCard({ slug, item, fn, index = 0 }: { slug: string; item: WorkProductListItem; fn: BusinessFunction | null; index?: number }) {
  const t = useTranslations("publishedWork");
  const company = useCompany();
  const platform = usePlatform(company.id, fn);
  const facts = newestFacts(item.latestFacts);
  const preview = item.preview;
  const media = useArtifact(company.id, preview?.mediaArtifactId ?? null);
  const playable = media.data?.asset?.contentType.startsWith("video/") || media.data?.asset?.contentType.startsWith("image/");
  const excerpt = summaryOf(preview?.text ?? "");
  return (
    <article data-testid="sent-out-card" className="relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm transition-colors hover:border-foreground/30">
      <div className={cn("relative h-44 overflow-hidden", TINTS[index % TINTS.length])} aria-hidden>
        {preview?.mediaArtifactId && media.data && playable ? (
          <div className="absolute inset-x-6 bottom-0 top-5">
            <DeliverableMedia artifact={media.data} autoPlayable={false} className="h-full rounded-b-none border-b-0" />
          </div>
        ) : (
          <div data-testid="deliverable-sheet" className="absolute inset-x-10 -bottom-2 top-6 -rotate-2 rounded-lg border border-border bg-card px-5 pt-4 shadow-md">
            <div className="truncate text-[9.5px] font-semibold uppercase tracking-[0.12em] text-primary">{item.type.label}</div>
            <div data-testid="deliverable-sheet-title" className="mt-2 line-clamp-2 text-[20px] font-semibold leading-tight text-foreground">
              {preview?.title ?? item.title}
            </div>
            <div className="mt-3 flex flex-col gap-2">
              <span className="h-1.5 w-full rounded-full bg-muted" />
              <span className="h-1.5 w-full rounded-full bg-muted" />
              <span className="h-1.5 w-2/3 rounded-full bg-muted" />
            </div>
          </div>
        )}
        <span data-testid="deliverable-number" className="absolute bottom-2 right-4 text-[34px] font-semibold tabular-nums text-foreground/15">
          {String(index + 1).padStart(2, "0")}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-5">
        <div className="flex items-center justify-between gap-2">
          {platform ? (
            <Badge variant="outline" data-testid="platform-chip">
              {platform}
            </Badge>
          ) : (
            <span className="truncate text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{item.type.label}</span>
          )}
          {item.sentOutAt ? <span className="shrink-0 text-[11px] text-muted-foreground">{t("sentOutOn", { date: formatDay(item.sentOutAt) })}</span> : null}
        </div>
        <h3 className="line-clamp-2 min-w-0 break-words text-[17px] font-medium leading-snug text-foreground">
          <Link href={workProductPath(slug, item.id)} className="after:absolute after:inset-0 hover:underline">
            {item.title}
          </Link>
        </h3>
        {excerpt ? (
          <p data-testid="deliverable-summary" className="line-clamp-2 text-[13px] leading-5 text-muted-foreground">
            {excerpt}
          </p>
        ) : null}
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
        {preview?.by ? (
          <div data-testid="deliverable-agent" className="mt-auto flex items-center gap-2.5 border-t border-border pt-4 text-[12px] text-muted-foreground">
            <span className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary" aria-hidden>
              {preview.by.charAt(0).toUpperCase()}
            </span>
            {preview.by}
          </div>
        ) : null}
      </div>
    </article>
  );
}

"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction, WorkProductListItem } from "@hindsightai/shared";
import { Badge, cn } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { useArtifact } from "@/lib/api/artifacts";
import { formatCalendarDay, formatDay, formatMeasureValue } from "@/lib/format";
import { usePlatform } from "@/lib/team-work";
import { useCompany } from "@/components/company-context";
import { summaryOf } from "@/components/teams/deliverable-card";
import { DeliverableMedia } from "@/components/teams/deliverable-media";
import { newestFacts } from "@/components/teams/work-board";
import { ReadingMark } from "@/components/work-products/reading-mark";
import { workProductPath } from "@/components/work-products/part-of-chip";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";
import { useAgents } from "@/lib/api/agents";

/** Only the artifact named by the current revision can supply a preview. */
export function usePreviewMedia(companyId: string, preview: WorkProductListItem["preview"]) {
  const {data} = useArtifact(companyId, preview?.mediaArtifactId ?? null);
  const type = data?.asset?.contentType;
  return data && (type?.startsWith("image/") || type?.startsWith("video/")) ? data : null;
}

/** The tints of the card's top, in turn, so three cards side by side tell apart. */
const TINTS = ["bg-primary/10", "bg-success/10", "bg-warning/10"];

/**
 * One work product that went out, as the gallery draws it. The card opens the work product's page.
 *
 * The top is a picture of the deliverable. A picture or a video plays its own frame. A written deliverable is a small
 * page: its type, its title in large text and grey lines for the text. The body names the
 * type, the day it went out, the title, the first two lines of the deliverable, its newest readings and the agent.
 *
 * A card of a function that reads a platform carries a platform chip, so a view count and an impression count sit in
 * one grid without reading as one number.
 */
export function SentOutCard({ slug, item, fn, index = 0, href, children, coverTitle }: { href?: string; children?: React.ReactNode; coverTitle?: string; slug: string; item: WorkProductListItem; fn: BusinessFunction | null; index?: number }) {
  const t = useTranslations("publishedWork");
  const company = useCompany();
  const platform = usePlatform(company.id, fn);
  const facts = newestFacts(item.latestFacts);
  const preview = item.preview;
  const media = usePreviewMedia(company.id, preview);
  const textPreview = !href && (item.outcome?.status === "published" || item.outcome?.status === "completed") && item.outcome.revisionId && !item.type.deliverableMedia &&
    !preview?.mediaArtifactId && preview?.text.trim();
  // Internal results can be corrected after completion. Only a publication names a fixed edition.
  const publishedRevision = textPreview && item.outcome?.status === "published" ? item.outcome.revisionId : null;
  const inline = item.outcome?.status === "completed" && !!preview?.mediaArtifactId;
  const excerpt = summaryOf(preview?.text ?? "");
  // The preview names the agent by name. The agents list gives its id, so the card shows its character.
  const agents = useAgents(company.id);
  const byAgent = preview?.by ? (agents.data ?? []).find((agent) => agent.name === preview.by) : undefined;
  return (
    <article data-testid="sent-out-card" className="relative flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card transition-colors hover:border-foreground/30">
      {inline && media && <DeliverableMedia artifact={media} autoPlayable className="relative z-10 h-auto max-h-[65dvh] w-auto max-w-full self-center rounded-none border-0 object-contain" />}
      {!inline && !textPreview && <div className={cn("relative h-28 overflow-hidden", TINTS[index % TINTS.length])} aria-hidden>
        {media ? (
          <div className="absolute inset-x-5 bottom-0 top-4">
            <DeliverableMedia artifact={media} autoPlayable={false} className="h-full rounded-b-none border-b-0" />
          </div>
        ) : (
          <div data-testid="deliverable-sheet" className="absolute inset-x-6 -bottom-2 top-4 -rotate-2 rounded-md border border-border bg-card px-3.5 pt-3 shadow-sm">
            <div className="truncate text-[9px] font-semibold uppercase tracking-[0.12em] text-primary">{item.type.label}</div>
            <div data-testid="deliverable-sheet-title" className="mt-1 line-clamp-2 text-[13px] font-semibold leading-tight text-foreground">
              {coverTitle ?? preview?.title ?? item.title}
            </div>
            <div className="mt-2 flex flex-col gap-1.5">
              <span className="h-1.5 w-full rounded-full bg-muted" />
              <span className="h-1.5 w-full rounded-full bg-muted" />
              <span className="h-1.5 w-2/3 rounded-full bg-muted" />
            </div>
          </div>
        )}
      </div>}
      <div className="flex flex-1 flex-col gap-1.5 p-3.5">
        <div className="flex items-center justify-between gap-2">
          {platform ? (
            <Badge variant="outline" data-testid="platform-chip">
              {platform}
            </Badge>
          ) : (
            <span className="truncate text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{item.type.label}</span>
          )}
          {item.outcome?.completedAt ? <span className="shrink-0 text-[11px] text-muted-foreground">{t(item.outcome.status === "completed" ? "completedOn" : item.outcome.publicationTimePrecision === "observed_by" ? "confirmedByDate" : "sentOutOn", {
            date: item.outcome.publicationTimePrecision === "day" ? formatCalendarDay(item.outcome.completedAt.slice(0, 10)) : formatDay(item.outcome.completedAt),
          })}</span> : null}
        </div>
        <h3 className="line-clamp-2 min-w-0 break-words text-[14px] font-medium leading-snug text-foreground">
          <Link href={href ?? workProductPath(slug, item.id) + (publishedRevision ? `?revision=${publishedRevision}&read=1` : "")} className={inline ? "hover:underline" : "after:absolute after:inset-0 hover:underline"}>
            {textPreview ? preview?.title?.trim() || item.title : item.title}
          </Link>
        </h3>
        {excerpt ? (
          <p data-testid="deliverable-summary" className="line-clamp-2 text-[12px] leading-[17px] text-muted-foreground">
            {excerpt}
          </p>
        ) : null}
        {facts.length > 0 ? (
          <dl className="flex flex-wrap gap-x-6 gap-y-1">
            {facts.map((fact) => (
              <div key={fact.id} className="flex flex-col">
                <dt className="text-[11px] text-muted-foreground">{fact.measureName}</dt>
                <dd className="text-[14px] font-semibold tabular-nums text-foreground">{formatMeasureValue(fact.value, fact.unit, fact.currency)}</dd>
                {fact.early ? (
                  <dd className="text-[11px] text-muted-foreground">
                    <ReadingMark fact={fact} />
                  </dd>
                ) : null}
              </div>
            ))}
          </dl>
        ) : null}
        {children}
        {preview?.by ? (
          <div data-testid="deliverable-agent" className="mt-auto flex items-center gap-2 border-t border-border pt-2.5 text-[12px] text-muted-foreground">
            {byAgent ? <AgentAvatar id={byAgent.id} name={preview.by} size="xs" /> : null}
            {preview.by}
          </div>
        ) : null}
      </div>
    </article>
  );
}

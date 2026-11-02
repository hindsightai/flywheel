"use client";

import { useTranslations } from "next-intl";
import type { Artifact, BusinessFunction, Task } from "@hindsight-os/shared";
import { Check } from "lucide-react";
import { Badge, cn, RelativeTime } from "@hindsight-os/ui";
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
  index = 0,
  typeLabel = "",
}: {
  slug: string;
  item: Task;
  fn: BusinessFunction | null;
  artifact: Artifact | null;
  agentName?: string | null;
  /** The dashboard's card, as the guide of 2026-11-02 draws it: a short preview, the title, then the agent. */
  wide?: boolean;
  /** Where the card sits in its row, from 0. The wide card prints it as 01, 02, 03. */
  index?: number;
  /** The name of the deliverable's type. The wide card prints it on the sheet. */
  typeLabel?: string;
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
    const text = artifact?.body ?? artifact?.preview ?? item.description;
    const media = artifact?.asset?.contentType.startsWith("video/") || artifact?.asset?.contentType.startsWith("image/");
    const maker = agentName ?? artifact?.producedByAgentName ?? null;
    const summary = summaryOf(text);
    return (
      <article data-testid="deliverable-card" className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <div className={cn("relative h-44 overflow-hidden", TINTS[index % TINTS.length])}>
          {media ? (
            <div className="absolute inset-x-6 bottom-0 top-5">
              <DeliverableMedia artifact={artifact} autoPlayable={false} className="h-full rounded-b-none border-b-0" />
            </div>
          ) : (
            // A written deliverable: a sheet with its type and its heading. The lines stand for the text.
            <div data-testid="deliverable-sheet" className="absolute inset-x-10 -bottom-2 top-6 -rotate-2 rounded-lg border border-border bg-card px-5 pt-4 shadow-md">
              <div className="truncate text-[9.5px] font-semibold uppercase tracking-[0.12em] text-primary">{typeLabel}</div>
              <div className="mt-2 line-clamp-2 text-[20px] font-semibold leading-tight text-foreground">{headingOf(text) ?? shortTitle(item.title)}</div>
              <div className="mt-3 flex flex-col gap-2" aria-hidden>
                <span className="h-1.5 w-full rounded-full bg-muted" />
                <span className="h-1.5 w-full rounded-full bg-muted" />
                <span className="h-1.5 w-2/3 rounded-full bg-muted" />
              </div>
              <span className="mt-3 inline-flex items-center gap-1 rounded-md bg-success/10 px-2 py-0.5 text-[10.5px] font-medium text-success">
                <Check className="size-3" aria-hidden />
                {t("published")}
              </span>
            </div>
          )}
          <span className="absolute bottom-2 right-4 text-[34px] font-semibold tabular-nums text-foreground/15">
            {String(index + 1).padStart(2, "0")}
          </span>
        </div>
        <div className="flex flex-1 flex-col gap-2 p-5">
          <div className="flex items-center justify-between gap-2">
            {platform ? source : <span className="truncate text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{typeLabel || fn?.name || t("noFunction")}</span>}
            {when}
          </div>
          <h3 className="line-clamp-2 min-w-0 break-words text-[17px] font-medium text-foreground">{title}</h3>
          {summary ? (
            <p data-testid="deliverable-summary" className="line-clamp-2 text-[13px] leading-5 text-muted-foreground">
              {summary}
            </p>
          ) : null}
          {maker ? (
            <div className="mt-auto flex items-center gap-2.5 border-t border-border pt-4 text-[12px] text-muted-foreground">
              <span className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary" aria-hidden>
                {maker.charAt(0).toUpperCase()}
              </span>
              {maker}
            </div>
          ) : null}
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

/** The tints of the wide card's top, in turn. Our own colours, so three cards side by side tell apart. */
const TINTS = ["bg-primary/10", "bg-success/10", "bg-warning/10"];

/** The first Markdown heading of a text, without its marks. Null when the text has none. */
export function headingOf(text: string): string | null {
  const line = text.split("\n").find((candidate) => /^#{1,3}\s+\S/.test(candidate.trim()));
  return line ? plain(line.trim().replace(/^#{1,3}\s+/, "")) : null;
}

/** Fewer words than this is a label, such as "Scope", and no summary. */
const SUMMARY_MIN_WORDS = 6;

/** The first paragraph of a text that is a sentence, without its Markdown marks. Headings, labels and tables are skipped. */
export function summaryOf(text: string): string {
  const paragraph = text
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => !block.startsWith("#") && !block.startsWith("|") && !block.startsWith("```"))
    .map((block) => plain(block.replace(/\n/g, " ")))
    .find((block) => block.split(" ").length >= SUMMARY_MIN_WORDS);
  return paragraph ?? "";
}

/** A title before its colon: "Hindsight against Zep: seller battlecard" gives "Hindsight against Zep". */
const shortTitle = (title: string): string => title.split(":")[0]!.trim();

/** Text without Markdown marks: links keep their words, and emphasis, code marks and list marks go. */
const plain = (text: string): string =>
  text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/^\s*([-+]|\d+\.)\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();

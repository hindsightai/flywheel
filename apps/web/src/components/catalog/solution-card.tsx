"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ANY_WORK_CATEGORY, type SolutionSummary } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { toolsOfEntry, type EntryTool } from "@/components/catalog/entry-tools";

/** One entry, inside the organization that would build it. */
export const solutionHref = (organizationSlug: string, key: string): string => `/catalog/${organizationSlug}/${key}`;

/**
 * The plate under every mark. It is light grey in light mode and white in dark mode, from `--brand-plate`. A
 * provider's logo is drawn for a white ground, so the plate keeps every logo visible in both themes.
 */
const PLATE = "flex shrink-0 items-center justify-center bg-brand-plate";

/** A battlecard: a filled card in front of a second card. */
function BattlecardGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-11">
      <rect x="8.5" y="2.5" width="12" height="15.5" rx="2.5" transform="rotate(12 14.5 10.25)" fill="currentColor" opacity="0.32" />
      <rect x="3.5" y="5.5" width="12" height="15.5" rx="2.5" fill="currentColor" />
      <rect x="6.25" y="9" width="6.5" height="1.75" rx="0.875" className="fill-brand-plate" />
      <rect x="6.25" y="12.5" width="4.5" height="1.75" rx="0.875" className="fill-brand-plate" />
    </svg>
  );
}

/** A portfolio: a pie chart with one slice pulled out. */
function PortfolioGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-10">
      <path d="M10.5 4.6v8.9h8.9a8.9 8.9 0 1 1-8.9-8.9z" fill="currentColor" />
      <path d="M13 2.2a8.9 8.9 0 0 1 8.8 8.8H13z" fill="currentColor" opacity="0.4" />
    </svg>
  );
}

/** A heavy plus, for the entry that starts from nothing. */
function PlusGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-9">
      <rect x="9.75" y="3" width="4.5" height="18" rx="2.25" fill="currentColor" />
      <rect x="3" y="9.75" width="18" height="4.5" rx="2.25" fill="currentColor" />
    </svg>
  );
}

/** The mark of an entry that names no tool. The product draws it, in one ink, on the same plate as a logo. */
const GLYPH_OF_ENTRY: Record<string, () => ReactNode> = {
  "watch-competitors": BattlecardGlyph,
  "look-for-investment-opportunities": PortfolioGlyph,
};

function ToolLogo({ tool, className }: { tool: EntryTool; className: string }) {
  return <img src={`/brands/${tool.slug}.svg`} alt="" width={40} height={40} decoding="async" className={cn("object-contain", className)} />;
}

/**
 * The mark at the top of a card: one 56px plate. The lead tool fills about 70% of it. A second tool sits on a
 * smaller plate over the bottom right corner, with a ring in the card color, so two tools read as one shape.
 */
function Marks({ summary }: { summary: SolutionSummary }) {
  const [lead, second] = toolsOfEntry(summary.key);
  if (!lead) {
    const Glyph = summary.category === ANY_WORK_CATEGORY ? PlusGlyph : (GLYPH_OF_ENTRY[summary.key] ?? BattlecardGlyph);
    return (
      <span className={cn(PLATE, "size-14 rounded-[14px] text-brand-plate-ink")}>
        <Glyph />
      </span>
    );
  }
  return (
    <span className="relative inline-flex w-fit">
      <span className={cn(PLATE, "size-14 rounded-[14px]")}>
        <ToolLogo tool={lead} className="size-[38px]" />
      </span>
      {second ? (
        <span className={cn(PLATE, "absolute -right-4 -bottom-2 size-8 rounded-[10px] ring-2 ring-card")}>
          <ToolLogo tool={second} className="size-[22px]" />
        </span>
      ) : null}
    </span>
  );
}

/** The shape of the label under a card: a small mono uppercase chip. */
const CHIP = "inline-flex h-6 items-center gap-1.5 rounded-md bg-muted px-2 font-mono text-[11px] uppercase tracking-wide text-muted-foreground";

/**
 * One entry as a card: the tools it works in, its name, its one line, and the first number the team moves.
 *
 * The name is the link, and its box stretches over the card, so a click anywhere opens the entry. The focus ring is
 * drawn on that box, so a keyboard user sees the whole card as the control. "Running here" sits in the top row, above
 * that box, and opens the team that runs the entry.
 */
export function EntryCard({ summary, organizationSlug, runningTeamHref = null }: { summary: SolutionSummary; organizationSlug: string; runningTeamHref?: string | null }) {
  const t = useTranslations("catalog");
  const anyWork = summary.category === ANY_WORK_CATEGORY;
  const measure = summary.measures[0] ?? null;
  return (
    <li
      data-testid="solution-card"
      className={cn(
        "relative flex flex-col rounded-2xl border bg-card p-5 transition-colors hover:border-foreground/20",
        anyWork ? "border-dashed border-foreground/15" : "border-border",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <Marks summary={summary} />
        {runningTeamHref ? (
          <Link
            href={runningTeamHref}
            aria-label={t("openRunningTeam", { name: summary.name })}
            className={cn(CHIP, "relative z-10 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring")}
          >
            <span aria-hidden className="size-1.5 rounded-full bg-success" />
            {t("runningHere")}
          </Link>
        ) : null}
      </div>
      <h3 className="mt-5 text-xl leading-[1.3] font-semibold tracking-[-0.01em] text-balance text-foreground">
        <Link
          href={solutionHref(organizationSlug, summary.key)}
          className="after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-ring"
        >
          {summary.name}
        </Link>
      </h3>
      <p className="mt-1.5 line-clamp-3 text-base leading-normal text-muted-foreground">{summary.oneLine}</p>
      {measure ? (
        <div className="mt-auto pt-5">
          <span className={CHIP}>{measure}</span>
        </div>
      ) : null}
    </li>
  );
}

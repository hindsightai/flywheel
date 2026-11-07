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
    <svg viewBox="0 0 24 24" aria-hidden className="size-5">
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
    <svg viewBox="0 0 24 24" aria-hidden className="size-[18px]">
      <path d="M10.5 4.6v8.9h8.9a8.9 8.9 0 1 1-8.9-8.9z" fill="currentColor" />
      <path d="M13 2.2a8.9 8.9 0 0 1 8.8 8.8H13z" fill="currentColor" opacity="0.4" />
    </svg>
  );
}

/** A heavy plus, for the entry that starts from nothing. */
function PlusGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4">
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
 * The mark at the top of a card: a 28px plate with the logo at its middle. A second tool sits on a plate of the same
 * size behind the first and to its right. A ring in the card color cuts the front plate out of the back one.
 */
function Marks({ summary }: { summary: SolutionSummary }) {
  const [lead, second] = toolsOfEntry(summary.key);
  if (!lead) {
    const Glyph = summary.category === ANY_WORK_CATEGORY ? PlusGlyph : (GLYPH_OF_ENTRY[summary.key] ?? BattlecardGlyph);
    return (
      <span className={cn(PLATE, "size-7 rounded-[7px] text-brand-plate-ink")}>
        <Glyph />
      </span>
    );
  }
  return (
    <span className="flex w-fit">
      <span className={cn(PLATE, "relative z-10 size-7 rounded-[7px]", second ? "ring-2 ring-card" : null)}>
        <ToolLogo tool={lead} className="size-4" />
      </span>
      {second ? (
        <span className={cn(PLATE, "-ml-1 size-7 rounded-[7px]")}>
          <ToolLogo tool={second} className="ml-0.5 size-4" />
        </span>
      ) : null}
    </span>
  );
}

/** The shape of the label under a card: a mono uppercase pill. */
const CHIP = "inline-flex h-5 items-center gap-1.5 rounded-full bg-muted px-2 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground";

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
        "relative flex flex-col rounded-[14px] border bg-card p-4 transition-colors hover:border-foreground/20",
        anyWork ? "border-dashed border-foreground/15" : "border-border",
      )}
    >
      <Marks summary={summary} />
      <h3 className="mt-3 text-sm leading-snug font-normal text-foreground">
        <Link
          href={solutionHref(organizationSlug, summary.key)}
          className="after:absolute after:inset-0 after:rounded-[14px] after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-ring"
        >
          {summary.name}
        </Link>
      </h3>
      <p className="mt-1 line-clamp-3 text-[13px] leading-[1.45] text-muted-foreground">{summary.oneLine}</p>
      {measure || runningTeamHref ? (
        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3">
          {measure ? <span className={CHIP}>{measure}</span> : null}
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
      ) : null}
    </li>
  );
}

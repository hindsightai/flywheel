"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ANY_WORK_CATEGORY, type SolutionSummary } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";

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

/** Logo files saved under a name other than the tool's catalogue identity. */
const LOGO_FILE: Record<string, string> = { chatgpt: "openai", perplexity: "perplexityai" };

function ToolLogo({ identity }: { identity: string }) {
  return <img src={`/brands/${LOGO_FILE[identity] ?? identity}.svg`} alt="" width={16} height={16} decoding="async" className="size-4 object-contain" />;
}

/**
 * The mark at the top of a card: a row of 28px plates, one per tool the team can use. Each plate overlaps the one
 * before it, and a ring in the card color cuts it out. Several tools of a kind say that the person's own tool works.
 */
function Marks({ summary }: { summary: SolutionSummary }) {
  const tools = summary.tools;
  if (tools.length === 0) {
    const Glyph = summary.category === ANY_WORK_CATEGORY ? PlusGlyph : (GLYPH_OF_ENTRY[summary.key] ?? BattlecardGlyph);
    return (
      <span className={cn(PLATE, "size-7 rounded-[7px] text-brand-plate-ink")}>
        <Glyph />
      </span>
    );
  }
  return (
    <span className="flex w-fit">
      {tools.map((identity, at) => (
        <span key={identity} style={{ zIndex: tools.length - at }} className={cn(PLATE, "relative size-7 rounded-[7px] ring-2 ring-card", at > 0 ? "-ml-1" : null)}>
          <ToolLogo identity={identity} />
        </span>
      ))}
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

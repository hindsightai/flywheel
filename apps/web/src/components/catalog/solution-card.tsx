"use client";

import { useTranslations } from "next-intl";
import { Plus, ScanSearch, TrendingUp, type LucideIcon } from "lucide-react";
import { ANY_WORK_CATEGORY, type SolutionSummary } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { ConnectorLogo } from "@/components/connectors/connector-logo";
import { toolsOfEntry } from "@/components/catalog/entry-tools";

/** One entry, inside the organization that would build it. */
export const solutionHref = (organizationSlug: string, key: string): string => `/catalog/${organizationSlug}/${key}`;

/** The mark for an entry that names no tool. It sits in the same tile as a logo. */
const MARK_OF_ENTRY: Record<string, LucideIcon> = {
  "watch-competitors": ScanSearch,
  "look-for-investment-opportunities": TrendingUp,
};

const TILE = 40;

/** The logos of the tools the team works in, or one plain mark when the entry names none. */
function Marks({ summary }: { summary: SolutionSummary }) {
  const tools = toolsOfEntry(summary.key);
  if (tools.length > 0)
    return (
      <div className="flex gap-1.5">
        {tools.map((tool) => (
          <ConnectorLogo key={tool.slug} slug={tool.slug} name={tool.name} logo={`/brands/${tool.slug}.svg`} size={TILE} />
        ))}
      </div>
    );
  const anyWork = summary.category === ANY_WORK_CATEGORY;
  const Mark = anyWork ? Plus : (MARK_OF_ENTRY[summary.key] ?? ScanSearch);
  return (
    <span
      style={{ width: TILE, height: TILE }}
      className={cn("flex items-center justify-center rounded-lg", anyWork ? "border border-dashed border-foreground/30 text-muted-foreground" : "bg-muted text-foreground")}
    >
      <Mark aria-hidden className="size-5" strokeWidth={1.75} />
    </span>
  );
}

/**
 * One entry as a card: the tools it works in, its name, its one line, and its category.
 *
 * The name is the link, and its box stretches over the card, so a click anywhere opens the entry. The focus ring is
 * drawn on that box, so a keyboard user sees the whole card as the control. "Running here" sits above that box and
 * opens the team that runs the entry.
 */
export function EntryCard({ summary, organizationSlug, runningTeamHref = null }: { summary: SolutionSummary; organizationSlug: string; runningTeamHref?: string | null }) {
  const t = useTranslations("catalog");
  const anyWork = summary.category === ANY_WORK_CATEGORY;
  return (
    <li
      data-testid="solution-card"
      className={cn(
        "relative flex flex-col rounded-xl border p-5 transition-colors",
        anyWork ? "border-dashed border-border hover:border-foreground/30" : "border-border bg-card hover:border-foreground/25",
      )}
    >
      <Marks summary={summary} />
      <h3 className="mt-4 text-base font-medium leading-snug text-foreground">
        <Link
          href={solutionHref(organizationSlug, summary.key)}
          className="after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-ring"
        >
          {summary.name}
        </Link>
      </h3>
      <p className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-muted-foreground">{summary.oneLine}</p>
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 pt-4">
        <span className="rounded-md bg-muted px-2 py-1 font-mono text-[11px] uppercase tracking-wide text-muted-foreground">{t(`category.${summary.category}`)}</span>
        {runningTeamHref ? (
          <Link
            href={runningTeamHref}
            className="relative z-10 inline-flex min-h-11 items-center text-xs font-medium text-success-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-0"
          >
            {t("runningHere")}
          </Link>
        ) : null}
      </div>
    </li>
  );
}

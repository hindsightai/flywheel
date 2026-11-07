"use client";

import { useTranslations } from "next-intl";
import { type SolutionSummary } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";

/** One entry, inside the organization that would build it. */
export const solutionHref = (organizationSlug: string, key: string): string => `/catalog/${organizationSlug}/${key}`;

/**
 * The link that makes a whole row or card the control.
 *
 * Its box stretches over the row, so a click anywhere opens the entry. The focus ring is drawn on that box, so a
 * keyboard user sees the whole row as the focused control.
 */
const STRETCHED_LINK =
  "after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring";

/** What the team measures, from the entry's reports. An entry that reports nothing draws no line. */
function Measures({ names, className }: { names: readonly string[] | undefined; className?: string }) {
  const t = useTranslations("catalog");
  if (!names || names.length === 0) return null;
  return (
    <p className={cn("text-sm text-foreground", className)}>
      <span className="text-muted-foreground">{t("measures")} </span>
      {names.join(" · ")}
    </p>
  );
}

/** The agent count, and "Running here" with a link to the team when the organization runs the entry. */
function Facts({ summary, runningTeamHref, className }: { summary: SolutionSummary; runningTeamHref: string | null; className?: string }) {
  const t = useTranslations("catalog");
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground", className)}>
      <span className="tabular-nums">{t("agents", { count: summary.roleCount })}</span>
      {runningTeamHref ? (
        // Above the row's own link, so a click here opens the team and not the entry.
        <Link
          href={runningTeamHref}
          className="relative z-10 inline-flex min-h-11 items-center font-medium text-success-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-0"
        >
          {t("runningHere")}
        </Link>
      ) : null}
    </div>
  );
}

/**
 * One featured entry: the name, the one line, what the team measures, and the facts.
 *
 * On a wide screen the block is six columns: the first two entries take half a row each, the next three a third
 * each. A last entry left alone in a two-column row takes the whole row.
 */
export function FeaturedEntry({ summary, organizationSlug, runningTeamHref = null, position, count }: { summary: SolutionSummary; organizationSlug: string; runningTeamHref?: string | null; position: number; count: number }) {
  const alone = count % 2 === 1 && position === count - 1;
  return (
    <li
      data-testid="solution-card"
      className={cn("relative flex flex-col gap-3 bg-card p-6 transition-colors hover:bg-accent/40", position < 2 ? "lg:col-span-3" : "lg:col-span-2", alone ? "sm:col-span-2" : null)}
    >
      <h3 className="text-xl font-semibold tracking-tight text-balance text-foreground">
        <Link href={solutionHref(organizationSlug, summary.key)} className={STRETCHED_LINK}>
          {summary.name}
        </Link>
      </h3>
      <p className="max-w-[48ch] text-sm leading-relaxed text-muted-foreground">{summary.oneLine}</p>
      <Measures names={summary.measures} className="mt-auto pt-3" />
      <Facts summary={summary} runningTeamHref={runningTeamHref} />
    </li>
  );
}

/** One entry in the list: one row, with the name and one line, what the team measures, and the facts. */
export function EntryRow({ summary, organizationSlug, runningTeamHref = null }: { summary: SolutionSummary; organizationSlug: string; runningTeamHref?: string | null }) {
  return (
    <li data-testid="solution-card" className="relative grid gap-x-8 gap-y-2 px-5 py-4 transition-colors hover:bg-accent/40 md:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_auto] md:items-baseline">
      <div className="min-w-0">
        <h3 className="text-base font-medium text-foreground">
          <Link href={solutionHref(organizationSlug, summary.key)} className={STRETCHED_LINK}>
            {summary.name}
          </Link>
        </h3>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{summary.oneLine}</p>
      </div>
      <Measures names={summary.measures} />
      <Facts summary={summary} runningTeamHref={runningTeamHref} className="md:justify-end" />
    </li>
  );
}

/** "Build your own": one quiet row after the list, with its own heading. */
export function BuildYourOwnRow({ summary, organizationSlug }: { summary: SolutionSummary; organizationSlug: string }) {
  return (
    <section data-testid="solution-card" className="relative rounded-lg border border-dashed border-border px-5 py-4 transition-colors hover:bg-accent/40">
      <h2 className="text-base font-medium text-foreground">
        <Link href={solutionHref(organizationSlug, summary.key)} className={STRETCHED_LINK}>
          {summary.name}
        </Link>
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{summary.oneLine}</p>
    </section>
  );
}

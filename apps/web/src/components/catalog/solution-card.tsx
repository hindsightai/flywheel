"use client";

import { useTranslations } from "next-intl";
import {
  ArrowRight,
  BarChart3,
  Book,
  CalendarDays,
  ClipboardList,
  Eye,
  LifeBuoy,
  Mail,
  Megaphone,
  Plus,
  Receipt,
  Search,
  Share2,
  UserCheck,
  Users,
  Video,
  Wallet,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { ANY_WORK_CATEGORY, STANDARD_GUARDRAILS, type BusinessFunction, type SolutionCategory, type SolutionSummary } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useSolution } from "@/lib/api/solutions";

/** One solution, inside the organization that would build it. */
export const solutionHref = (organizationSlug: string, key: string): string => `/catalog/${organizationSlug}/${key}`;

/**
 * The colour that stands for a part of the company.
 *
 * One identity colour per category, from the chart tokens: the colour is the category's identity, which is the
 * one use `DESIGN.md` admits beyond the semantic set. It washes the card's top corner and tints the mark.
 */
const LOOK: Record<SolutionCategory, { wash: string; tint: string; ink: string; icon: LucideIcon }> = {
  marketing: { wash: "bg-chart-1/[0.07]", tint: "bg-chart-1/10", ink: "text-chart-1", icon: Megaphone },
  sales: { wash: "bg-chart-4/[0.07]", tint: "bg-chart-4/10", ink: "text-chart-4", icon: BarChart3 },
  support: { wash: "bg-chart-2/[0.07]", tint: "bg-chart-2/10", ink: "text-chart-2", icon: LifeBuoy },
  finance: { wash: "bg-chart-3/[0.07]", tint: "bg-chart-3/10", ink: "text-chart-3", icon: Wallet },
  people: { wash: "bg-chart-5/[0.07]", tint: "bg-chart-5/10", ink: "text-chart-5", icon: Users },
  research: { wash: "bg-chart-6/[0.07]", tint: "bg-chart-6/10", ink: "text-chart-6", icon: Search },
  // Part 6: the card for any work has no category colour. The mock draws it plain, with a dashed border.
  general: { wash: "bg-transparent", tint: "bg-muted", ink: "text-muted-foreground", icon: Plus },
};

/** The mark a solution names. One per solution, so six marketing cards are six different cards. */
const MARKS: Record<string, LucideIcon> = {
  video: Video,
  search: Search,
  zap: Zap,
  calendar: CalendarDays,
  share: Share2,
  mail: Mail,
  "life-buoy": LifeBuoy,
  book: Book,
  receipt: Receipt,
  wallet: Wallet,
  clipboard: ClipboardList,
  "user-check": UserCheck,
  "bar-chart": BarChart3,
  eye: Eye,
  plus: Plus,
};

/**
 * One card in the catalog.
 *
 * The category washes the top corner behind the mark. Then the name, the one line, and what it takes to run:
 * how many agents and on what cadence. A solution that runs in this organization says so, with a link to its team.
 */
export function SolutionCard({ summary, organizationSlug, runningTeamHref = null }: { summary: SolutionSummary; organizationSlug: string; runningTeamHref?: string | null }) {
  const t = useTranslations("catalog");
  const tRules = useTranslations("rules");
  const solution = useSolution(summary.key).data;
  const look = LOOK[summary.category];
  // Part 6: the card for any work, as the mock's "Start from nothing" card draws it.
  const blank = summary.category === ANY_WORK_CATEGORY;
  const firstAsk = blank ? (solution?.startingWork.asks[0]?.title ?? null) : null;
  // The solution's own mark, else the category's. A name nothing draws falls back rather than drawing nothing.
  const Mark = (solution?.identity.icon ? MARKS[solution.identity.icon] : undefined) ?? look.icon;

  return (
    <article
      data-testid="solution-card"
      data-blank={blank ? "true" : undefined}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-lg border bg-card transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md",
        blank ? "border-dashed border-muted-foreground/40 shadow-none" : "border-border shadow-sm",
      )}
    >
      {/* The category, washed into the corner behind the mark. */}
      <span className={cn("pointer-events-none absolute -left-10 -top-16 size-44 rounded-full", look.wash)} aria-hidden />

      <div className="relative flex flex-1 flex-col p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-[10px]", look.tint, look.ink)}>
              <Mark className="size-[19px]" aria-hidden />
            </span>
            {blank ? null : <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t(`category.${summary.category}`)}</span>}
          </div>
          {/* The way in. It fills on hover, so the whole card reads as one control. */}
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground transition-colors group-hover:border-primary group-hover:bg-primary group-hover:text-primary-foreground">
            <ArrowRight className="size-4" aria-hidden />
          </span>
        </div>

        <h3 className="mt-7 text-[19px] font-semibold leading-[1.25] tracking-[-0.02em] text-foreground">
          <Link href={solutionHref(organizationSlug, summary.key)} className="after:absolute after:inset-0 focus-visible:outline-none">
            {summary.name}
          </Link>
        </h3>
        <p className="mt-2 text-[13.5px] leading-[1.55] text-muted-foreground">{summary.oneLine}</p>

        {blank ? (
          <>
            {firstAsk ? (
              <div className="mt-5">
                <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t("asksYouFirst")}</div>
                <p className="mt-1.5 text-[14.5px] font-semibold leading-[1.45] text-foreground/80">&ldquo;{firstAsk}&rdquo;</p>
              </div>
            ) : null}
            <div className="mt-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t("standardGuardrails")}</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {STANDARD_GUARDRAILS.map((guardrail) => (
                  <span key={guardrail.key} className="rounded-md bg-muted px-2 py-0.5 text-[12px] text-muted-foreground">
                    {tRules(`act.${guardrail.act}`)}
                  </span>
                ))}
              </div>
            </div>
          </>
        ) : null}

        <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-6 text-[12.5px] text-muted-foreground">
          {blank ? (
            <>
              <span className="flex items-center gap-1.5">
                <Users className="size-3.5" aria-hidden />
                {t("fromNothingStarts", { agents: summary.roleCount, guardrails: STANDARD_GUARDRAILS.length })}
              </span>
              <span>{t("fromNothingNoWork")}</span>
            </>
          ) : (
            <span className="flex items-center gap-1.5">
              <Users className="size-3.5" aria-hidden />
              {t("agents", { count: summary.roleCount })}
            </span>
          )}
          {runningTeamHref ? (
            // Above the card's own link, so a click here opens the team and not the solution.
            <Link href={runningTeamHref} className="relative z-10 rounded-md bg-success/10 px-2 py-0.5 text-[12px] font-medium text-success hover:underline">
              {t("runningHere")}
            </Link>
          ) : null}
        </div>

      </div>
    </article>
  );
}


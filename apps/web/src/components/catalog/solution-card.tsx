"use client";

import { useTranslations } from "next-intl";
import {
  ArrowRight,
  BarChart3,
  Book,
  CalendarDays,
  ClipboardList,
  Eye,
  FileText,
  LifeBuoy,
  Mail,
  Megaphone,
  Plus,
  Receipt,
  Search,
  Send,
  Share2,
  Sparkles,
  UserCheck,
  Users,
  Video,
  Wallet,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { type BusinessFunction, type SolutionCategory, type SolutionSummary } from "@hindsight-os/shared";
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
  // The card for any work is drawn as every other card, in the primary colour.
  general: { wash: "bg-primary/[0.07]", tint: "bg-primary/10", ink: "text-primary", icon: Plus },
};

/** The mark a solution names. One per solution, so six marketing cards are six different cards. */
const MARKS: Record<string, LucideIcon> = {
  video: Video,
  search: Search,
  "file-text": FileText,
  sparkles: Sparkles,
  zap: Zap,
  calendar: CalendarDays,
  share: Share2,
  send: Send,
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
  const solution = useSolution(summary.key).data;
  const look = LOOK[summary.category];
  // The solution's own mark, else the category's. A name nothing draws falls back rather than drawing nothing.
  const Mark = (solution?.identity.icon ? MARKS[solution.identity.icon] : undefined) ?? look.icon;

  return (
    <article
      data-testid="solution-card"
      className="group relative flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm transition-all duration-150 hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md"
    >
      {/* The category, washed into the corner behind the mark. */}
      <span className={cn("pointer-events-none absolute -left-10 -top-16 size-44 rounded-full", look.wash)} aria-hidden />

      <div className="relative flex flex-1 flex-col p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-[10px]", look.tint, look.ink)}>
              <Mark className="size-[19px]" aria-hidden />
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t(`category.${summary.category}`)}</span>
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

        <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-6 text-[12.5px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Users className="size-3.5" aria-hidden />
            {t("agents", { count: summary.roleCount })}
          </span>
          {runningTeamHref ? (
            // Above the card's own link, so a click here opens the team and not the solution.
            <Link href={runningTeamHref} className="relative z-10 rounded-md bg-success/10 px-2 py-0.5 text-[12px] font-medium text-success-text hover:underline">
              {t("runningHere")}
            </Link>
          ) : null}
        </div>

      </div>
    </article>
  );
}


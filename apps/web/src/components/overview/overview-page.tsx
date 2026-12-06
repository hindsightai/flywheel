"use client";

import { ChevronRight, Network } from "lucide-react";
import { useTranslations } from "next-intl";
import type { OverviewMeasure, OverviewReading, OverviewTeam } from "@hindsight-os/shared";
import { cn, SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import {useMailbox} from "@/lib/api/mailbox";
import { useWaiting } from "@/lib/api/teams";
import { useOverview } from "@/lib/api/overview";
import { formatDay, formatMeasureValue, formatMoney, formatMonthDay } from "@/lib/format";
import { useTeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { catalogHref, companyHref, teamHref } from "@/components/nav-items";
import { CardSkeleton } from "@/components/page-skeleton";
import { ageText, NextAction, waitingRows, waitingSplit } from "@/components/teams/next-action";

/**
 * The organization overview: what needs the person, and whether each team moves.
 *
 * The brief of 2026-11-07 sets the order. The top band holds the organization's Waiting on you total, the oldest
 * wait and the same Next for you as Home. Under it is one row per team: its status, its waiting count, its main
 * measure with the change and a trend line, its spend this month, and a link to open it. Runs and activity are in
 * Audit, so one link goes there.
 */
export function OverviewPage() {
  const company = useCompany();
  const t = useTranslations("overview");
  const mailbox=useMailbox(company.id);
  const overview = useOverview(company.id);

  if (overview.isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <CardSkeleton className="h-[120px]" />
        <div className="flex flex-col gap-2">
          <CardSkeleton className="h-[76px]" />
          <CardSkeleton className="h-[76px]" />
          <CardSkeleton className="h-[76px]" />
        </div>
      </PageContainer>
    );
  }
  if (overview.error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      </PageContainer>
    );
  }
  const data = overview.data;

  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <WaitingBand count={mailbox.data?.needsActionCount??data.waitingCount} oldestSince={mailbox.data?.rows.find(row=>row.view==="required")?.since??data.oldestWaitingSince} />
      <section aria-labelledby="overview-teams" className="flex flex-col gap-3">
        <SectionLabel
          id="overview-teams"
          count={data.teams.length}
          action={
            <Link href={companyHref(company.slug, "audit")} className="text-muted-foreground hover:text-foreground hover:underline">
              {t("allActivity")}
            </Link>
          }
        >
          {t("teamsHeading")}
        </SectionLabel>
        {data.teams.length === 0 ? (
          <EmptyState
            icon={Network}
            title={t("noTeams")}
            description={t("noTeamsHint")}
            action={
              <Link href={catalogHref(company.slug)} className="text-[13px] font-medium text-primary hover:underline">
                {t("openCatalog")}
              </Link>
            }
          />
        ) : (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            {/* The column names, for a sighted reader on a wide screen. Each cell carries its own words for a screen reader. */}
            <div aria-hidden className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1.7fr)_minmax(0,0.9fr)_auto] gap-4 border-b border-border px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground md:grid">
              <span>{t("columns.team")}</span>
              <span>{t("columns.waiting")}</span>
              <span>{t("columns.measure")}</span>
              <span>{t("columns.spend")}</span>
              <span className="w-[92px]" />
            </div>
            <ul aria-label={t("teamsHeading")} className="flex flex-col">
              {data.teams.map((team) => (
                <TeamRow key={team.id} slug={company.slug} team={team} />
              ))}
            </ul>
          </div>
        )}
      </section>
    </PageContainer>
  );
}

/** The top band: the organization's Waiting on you total, the oldest wait, and the one thing to do next. */
function WaitingBand({ count, oldestSince }: { count: number; oldestSince: string | null }) {
  const company = useCompany();
  const t = useTranslations("overview");
  const tt = useTranslations("teams");
  const queue = useWaiting(company.id);
  const { tasks } = useTeamWork(company.id);
  const rows = waitingRows(queue.data?.groups ?? []);
  const first = rows[0];
  const toApprove = rows.filter((row) => row.kind === "request" && row.request.verb === "approve").length;
  // A sign-in is not approved and not answered, so the split by verb leaves it out.
  const toDecide = rows.filter((row) => row.kind !== "signIn").length;
  // The split by verb shows only when it holds the same items as the total, so the two never disagree.
  const sub =
    count === 0 || oldestSince === null
      ? tt("waitingNone")
      : toDecide === count
        ? waitingSplit(tt, toApprove, toDecide - toApprove, oldestSince)
        : t("waitingOldest", { age: ageText(tt, oldestSince) });
  const workProduct = first?.kind === "request" ? (tasks.find((item) => item.id === first.request.taskId)?.workProduct ?? null) : null;
  const waitingPath = companyHref(company.slug, "inbox");

  return (
    <section aria-labelledby="overview-waiting" className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2 id="overview-waiting" className="text-[13px] font-semibold text-muted-foreground">
            {t("waitingHeading")}
          </h2>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className={cn("text-[32px] font-semibold leading-none tracking-[-0.02em] tabular-nums", count > 0 ? "text-warning-text" : "text-foreground")}>{count}</span>
            <span className="text-[13px] text-muted-foreground">{sub}</span>
          </p>
        </div>
        <Link href={waitingPath} className="text-[13px] font-medium text-primary hover:underline">
          {t("openWaiting")}
        </Link>
      </div>
      {count > 0 && first ? <NextAction slug={company.slug} moreHref={waitingPath} row={first} workProduct={workProduct} more={rows.length - 1} /> : null}
    </section>
  );
}

/**
 * One team. The whole row opens the team, through the team's name link. The waiting count is a link of its own,
 * above the row's link, so a click on it opens the team's Waiting on you.
 */
function TeamRow({ slug, team }: { slug: string; team: OverviewTeam }) {
  const t = useTranslations("overview");
  // On a phone each cell names itself in a line above it. From md up the column names say it, so a screen reader alone reads these.
  const label = (text: string) => <span className="block text-[12px] text-muted-foreground md:sr-only">{text}</span>;
  return (
    <li className="relative grid grid-cols-2 gap-x-4 gap-y-3 border-b border-border px-4 py-3.5 last:border-b-0 hover:bg-muted/40 has-[a[data-row-link]:focus-visible]:bg-muted/40 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1.7fr)_minmax(0,0.9fr)_auto] md:items-center md:gap-4">
      <div className="col-span-2 min-w-0 md:col-span-1">
        <Link
          href={teamHref(slug, team.slug)}
          data-row-link
          aria-label={t("openTeamName", { team: team.name })}
          className="break-words text-[14px] font-semibold text-foreground outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring hover:underline"
        >
          {team.name}
        </Link>
        <p className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <span aria-hidden className={cn("inline-block size-1.5 rounded-full", team.status === "working" ? "bg-success" : team.status === "paused" ? "bg-warning" : "bg-muted-foreground")} />
          {t(`status.${team.status}`)}
        </p>
      </div>
      <div className="min-w-0">
        {label(t("columns.waiting"))}
        {team.waitingCount > 0 ? (
          <Link
            href={teamHref(slug, team.slug, "waiting")}
            aria-label={t("teamWaitingName", { count: team.waitingCount, team: team.name })}
            className="relative z-10 block w-fit rounded-sm text-[13px] font-medium text-warning-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="tabular-nums">{t("teamWaiting", { count: team.waitingCount })}</span>
          </Link>
        ) : (
          <p className="text-[13px] text-muted-foreground">{t("nothingWaits")}</p>
        )}
      </div>
      {/* On a phone the measure takes the last full line, so the waiting count and the spend sit side by side. No cell after the team's links is focusable, so the keyboard order stays the reading order. */}
      <div className="col-span-2 min-w-0 max-md:order-last md:col-span-1">
        {label(t("columns.measure"))}
        <MeasureCell measure={team.mainMeasure} />
      </div>
      <div className="min-w-0">
        {label(t("columns.spend"))}
        <p className="text-[13px] font-medium tabular-nums text-foreground">{formatMoney(team.spendMonthCents)}</p>
        {team.unpricedRunsMonth > 0 ? (
          <p className="text-[12px] text-warning-text">{t("spendUnpriced", { count: team.unpricedRunsMonth })}</p>
        ) : team.includedRunsMonth > 0 ? (
          <p className="text-[12px] text-muted-foreground">{t("spendIncluded", { count: team.includedRunsMonth })}</p>
        ) : null}
      </div>
      <span aria-hidden className="hidden w-[92px] items-center justify-end gap-1 text-[12px] font-medium text-primary md:flex">
        {t("openTeam")}
        <ChevronRight className="size-3.5" />
      </span>
    </li>
  );
}

function MeasureCell({ measure }: { measure: OverviewMeasure | null }) {
  const t = useTranslations("overview");
  const metricText = useTranslations("progress");
  if (measure === null) return <p className="text-[13px] text-muted-foreground">{t("noMeasure")}</p>;
  const { latest, previous, trend } = measure;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
      <div className="min-w-0">
        <p className="break-words text-[12px] text-muted-foreground">{measure.name}</p>
        {latest === null ? (
          <p className="text-[13px] text-muted-foreground">{measure.metric ? measure.metric.reason ?? metricText(`metricState.${measure.metric.status}`) : t("noReading")}</p>
        ) : (
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span title={t("readOn", { date: formatDay(latest.readAt) })} className="text-[15px] font-semibold tabular-nums text-foreground">
              {formatMeasureValue(latest.value, measure.unit, measure.metric?.currency)}
            </span>
            <span className="text-[12px] text-muted-foreground">{changeText(t, measure.unit, latest, previous, measure.metric?.currency)}</span>
          </p>
        )}
      </div>
      {trend.length >= 2 ? (
        <div className="flex items-center gap-2">
          <TrendLine points={trend} calendarDays={Boolean(measure.metric)} />
          <span className="text-[12px] text-muted-foreground">{trendText(t, measure.unit, trend)}</span>
        </div>
      ) : null}
    </div>
  );
}

type OverviewT = ReturnType<typeof useTranslations<"overview">>;

/** The latest reading against the one before: "Up from 1,190". */
function changeText(t: OverviewT, unit: OverviewMeasure["unit"], latest: OverviewReading, previous: OverviewReading | null, currency?: string | null): string {
  if (previous === null) return t("firstReading", { date: formatMonthDay(latest.readAt) });
  const value = formatMeasureValue(previous.value, unit, currency);
  if (latest.value > previous.value) return t("upFrom", { value });
  if (latest.value < previous.value) return t("downFrom", { value });
  return t("sameAs");
}

/** What the trend line shows, in words: the change from its first day to its last. A percent changes by points. */
function trendText(t: OverviewT, unit: OverviewMeasure["unit"], trend: readonly OverviewReading[]): string {
  const from = trend[0]!;
  const to = trend[trend.length - 1]!;
  const date = formatMonthDay(from.readAt);
  if (to.value === from.value) return t("trendFlat", { date });
  if (unit === "percent") {
    const points = Math.round(Math.abs(to.value - from.value) * 10) / 10;
    return to.value > from.value ? t("trendUpPoints", { count: points, date }) : t("trendDownPoints", { count: points, date });
  }
  if (from.value === 0) return t("trendFromZero", { date });
  const percent = `${Math.round((Math.abs(to.value - from.value) / Math.abs(from.value)) * 100)}%`;
  return to.value > from.value ? t("trendUp", { percent, date }) : t("trendDown", { percent, date });
}

const LINE_WIDTH = 72;
const LINE_HEIGHT = 24;

/** A small line of the trend's days. The text beside it says the same thing, so a screen reader skips it. */
function TrendLine({ points, calendarDays }: { points: readonly OverviewReading[]; calendarDays: boolean }) {
  const values = points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 3;
  const days = points.map(point => Date.parse(point.readAt.slice(0, 10)) / 86_400_000);
  const xy = values.map((value, i) => {
    const fraction = calendarDays ? (days[i]! - days[0]!) / (days.at(-1)! - days[0]! || 1) : i / (values.length - 1);
    const x = pad + fraction * (LINE_WIDTH - pad * 2);
    const y = max === min ? LINE_HEIGHT / 2 : pad + ((max - value) * (LINE_HEIGHT - pad * 2)) / span;
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10] as const;
  });
  const segments: (typeof xy)[] = [];
  xy.forEach((point, index) => {
    if (index === 0 || (calendarDays && days[index]! - days[index - 1]! > 1)) segments.push([]);
    segments.at(-1)!.push(point);
  });
  const last = xy[xy.length - 1]!;
  return (
    <svg data-trend aria-hidden="true" width={LINE_WIDTH} height={LINE_HEIGHT} viewBox={`0 0 ${LINE_WIDTH} ${LINE_HEIGHT}`} className="shrink-0 text-muted-foreground">
      {segments.map((segment, index) => segment.length === 1 ? <circle key={index} cx={segment[0]![0]} cy={segment[0]![1]} r={2} fill="currentColor" /> : <polyline key={index} points={segment.map(([x, y]) => `${x},${y}`).join(" ")} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />)}
      <circle cx={last[0]} cy={last[1]} r={2.25} fill="currentColor" />
    </svg>
  );
}

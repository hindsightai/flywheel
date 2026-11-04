"use client";

import { useState } from "react";
import { ChevronRight, Plus, Users, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import type { TeamWork } from "@/lib/team-work";
import { catalogHref, functionHref, teamHref, TEAM_ITEMS, type TeamNavCount } from "@/components/nav-items";
import { navRowClass } from "@/components/shell/nav-row";

const labelClass = "px-2.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground";

/** The line between two blocks of the rail. */
export function RailSeparator() {
  return <div role="separator" className="mx-2.5 my-1 border-t border-border" />;
}

/** The dot beside a team name: green while a function runs, amber while one is still being set up, grey otherwise. */
function statusDotClass(work: TeamWork): string {
  if (work.runningCount > 0) return "bg-success";
  if (work.functions.some((fn) => fn.status === "setting_up")) return "bg-warning";
  return "bg-muted-foreground/40";
}

/**
 * The teams block of the rail: one row per team, then Add a team.
 *
 * The rail never changes menu. A team row opens in place and shows the team's pages and its business
 * functions. The team the page is inside is open. With one team, that team is open. The caret opens and
 * closes a team, and the rail keeps that choice while the person moves between pages. The team's agents and
 * its settings are on the team dashboard.
 */
export function TeamRail({
  slug,
  work,
  current,
  collapsed,
  workCounts,
  publishedCounts,
}: {
  slug: string;
  work: readonly TeamWork[];
  current: string | null;
  collapsed: boolean;
  /** The open work products of each team, by team id. A team left out counts none. */
  workCounts?: ReadonlyMap<string, number> | undefined;
  /** The work products of PRODUCES types each team sent out, by team id. A team left out counts none. */
  publishedCounts?: ReadonlyMap<string, number> | undefined;
}) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  // The teams the person opened or closed with the caret. A team not in the map takes the default.
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());

  if (collapsed) {
    return (
      <ul className="flex flex-col gap-0.5">
        {work.map(({ team }) => (
          <li key={team.id}>
            <Link href={teamHref(slug, team.slug)} title={team.name} aria-label={team.name} className={navRowClass(team.slug === current, true)}>
              <Users className="size-4 shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  const isOpen = (teamSlug: string) => toggled.get(teamSlug) ?? (teamSlug === current || work.length === 1);
  const toggle = (teamSlug: string) => setToggled((before) => new Map(before).set(teamSlug, !isOpen(teamSlug)));
  const catalog = catalogHref(slug);

  return (
    <div className="hidden flex-col gap-0.5 md:flex">
      <div className={labelClass}>{t("teamsSection")}</div>
      <ul className="flex flex-col gap-0.5">
        {work.map((team) => {
          const open = isOpen(team.team.slug);
          const dashboard = teamHref(slug, team.team.slug);
          return (
            <li key={team.team.id}>
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => toggle(team.team.slug)}
                  aria-expanded={open}
                  aria-label={t(open ? "closeTeam" : "openTeam", { name: team.team.name })}
                  className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                >
                  <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} aria-hidden />
                </button>
                {/* The row truncates a long name. The title carries the whole of it. */}
                <Link href={dashboard} title={team.team.name} className={cn(navRowClass(false, false), "pl-1 md:pl-1", team.team.slug === current && "font-medium text-foreground")}>
                  <span className={cn("size-1.5 shrink-0 rounded-full", statusDotClass(team))} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{team.team.name}</span>
                </Link>
              </div>
              {open ? <TeamRows slug={slug} work={team} pathname={pathname} workCount={workCounts?.get(team.team.id) ?? 0} publishedCount={publishedCounts?.get(team.team.id) ?? 0} /> : null}
            </li>
          );
        })}
        {/*
         * The last row of the teams block. It opens the catalog, because picking a solution is what makes a team.
         * Nothing else in the product reaches the catalog.
         */}
        <li>
          <Link href={catalog} aria-current={pathname === catalog ? "page" : undefined} className={navRowClass(pathname === catalog, false)}>
            <Plus className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{t("addTeam")}</span>
          </Link>
        </li>
      </ul>
    </div>
  );
}

/**
 * The rows under an open team: Dashboard, Work, Task Board, Published work, then one row per business function.
 *
 * The person's own queue is the Waiting on you row at the top of the rail, so the team has no row for it.
 * Published work is dropped when the traits say no function in the team draws a gallery. A function page
 * leads with its plan, so the plan has no row of its own.
 */
function TeamRows({ slug, work, pathname, workCount, publishedCount }: { slug: string; work: TeamWork; pathname: string; workCount: number; publishedCount: number }) {
  const t = useTranslations("nav");
  const counts: Record<TeamNavCount, number> = { work: workCount, waiting: work.waitingCount, board: work.boardCount, published: publishedCount };
  const rows = TEAM_ITEMS.filter((item) => item.id !== "teamWaiting" && (!item.needsGallery || work.showsGallery));
  // A function named after its team reads the team's words twice under the team's name. The row keeps the rest.
  // The prefix ends at a space, so team "Video" leaves "Videos weekly" whole.
  const prefix = `${work.team.name} `;

  return (
    <ul className="my-0.5 ml-4 flex flex-col gap-0.5 border-l border-border pl-1.5">
      {rows.map((item) => {
        const href = teamHref(slug, work.team.slug, item.segment);
        const active = pathname === href;
        const label = t(item.id);
        const count = item.count === null ? 0 : counts[item.count];
        const Icon = item.icon;
        return (
          <li key={item.id}>
            <Link href={href} aria-current={active ? "page" : undefined} title={label} className={navRowClass(active, false)}>
              <Icon className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {count > 0 ? <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{count}</span> : null}
            </Link>
          </li>
        );
      })}
      {work.functions.map((fn) => {
        const href = functionHref(slug, fn.slug);
        const active = pathname === href || pathname.startsWith(`${href}/`);
        const label = fn.name.startsWith(prefix) ? fn.name.slice(prefix.length) : fn.name;
        return (
          <li key={fn.id}>
            <Link href={href} aria-current={active ? "page" : undefined} title={fn.name} className={navRowClass(active, false)}>
              <Workflow className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {fn.status === "paused" ? <span className="shrink-0 text-[11px] text-muted-foreground">{t("paused")}</span> : null}
              {fn.status === "setting_up" ? <span className="shrink-0 text-[11px] text-muted-foreground">{t("settingUp")}</span> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

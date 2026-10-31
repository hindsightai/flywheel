"use client";

import { Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { useRoutines } from "@/lib/api/routines";
import { lateRoutinesOf } from "@/lib/late-routines";
import { useTeamWork, type TeamWork } from "@/lib/team-work";
import { catalogHref, functionHref, teamHref, teamNavHref, TEAM_ITEMS, type TeamNavCount, type TeamNavItem } from "@/components/nav-items";
import { navRowClass } from "@/components/shell/nav-row";

/**
 * The teams block of the rail, and the business functions under each team.
 *
 * UX spec section 4: every row under a team uses one font size and one indent. So there is one row class
 * here and one left padding, and the business functions sit under a plain label rather than inside a group
 * that opens and shuts. Agents and connections are not here; they are on the business function page.
 */
export function TeamRail({ slug, companyId, collapsed }: { slug: string; companyId: string; collapsed: boolean }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const { work } = useTeamWork(companyId);
  const routines = useRoutines(companyId);

  if (collapsed) {
    return (
      <ul className="flex flex-col gap-0.5">
        {work.map(({ team }) => (
          <li key={team.id}>
            <Link href={teamHref(slug, team.slug)} title={team.name} className={navRowClass(pathname.startsWith(teamHref(slug, team.slug)), true)}>
              <Users className="size-4 shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="hidden flex-col gap-0.5 md:flex">
      <RailLabel>{t("teamsSection")}</RailLabel>
      {work.map((team) => (
        <TeamBlock key={team.team.id} slug={slug} work={team} pathname={pathname} lateCount={lateRoutinesOf(routines.data?.items ?? [], team.functions).length} />
      ))}
      {/*
       * The last row of the teams block, as the UX spec's rail draws it.
       *
       * It opens the catalog, because picking a solution is what makes a team. Nothing else in the product
       * reached the catalog, so without this row a person who already runs something could never add a second
       * function.
       */}
      <ul className="flex flex-col gap-0.5">
        <li>
          <Link href={catalogHref(slug)} aria-current={pathname === catalogHref(slug) ? "page" : undefined} className={navRowClass(pathname === catalogHref(slug), false)}>
            <span className="min-w-0 flex-1 truncate">{t("addTeam")}</span>
          </Link>
        </li>
      </ul>
    </div>
  );
}

function RailLabel({ children }: { children: React.ReactNode }) {
  return <div className="px-2.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{children}</div>;
}

/** The dot beside a team name: green while a function runs, amber while one is still being set up, grey otherwise. */
function statusDotClass(work: TeamWork): string {
  if (work.runningCount > 0) return "bg-success";
  if (work.functions.some((fn) => fn.status === "setting_up")) return "bg-warning";
  return "bg-muted-foreground/40";
}

function TeamBlock({ slug, work, pathname, lateCount }: { slug: string; work: TeamWork; pathname: string; lateCount: number }) {
  const t = useTranslations("nav");
  const counts: Record<TeamNavCount, number> = { waiting: work.waitingCount, board: work.boardCount, published: work.published.length, late: lateCount };
  // The rail hides a page the traits say is absent. A function that reviews no output fills no gallery.
  const rows = TEAM_ITEMS.filter((item) => !item.needsGallery || work.showsGallery);
  const teamPath = teamHref(slug, work.team.slug);

  return (
    <div className="flex flex-col gap-0.5">
      {/* The row truncates a long name. The title carries the whole of it. */}
      <Link href={teamPath} title={work.team.name} className={navRowClass(pathname === teamPath, false)}>
        <span className={cn("size-1.5 shrink-0 rounded-full", statusDotClass(work))} aria-hidden />
        <span className="min-w-0 flex-1 truncate">{work.team.name}</span>
      </Link>
      <ul className="flex flex-col gap-0.5 pl-4">
        {rows.map((item) => (
          <TeamRow key={item.id} slug={slug} teamSlug={work.team.slug} item={item} count={item.count === null ? null : counts[item.count]} pathname={pathname} label={t(item.id)} warn={item.count === "late"} />
        ))}
        {work.functions.length > 0 ? (
          <li>
            <div className="px-2.5 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("businessFunctions")}</div>
          </li>
        ) : null}
        {work.functions.map((fn) => {
          const href = functionHref(slug, fn.slug);
          // A function named after its team reads the team's words twice under the team row. The row keeps the rest.
          // The prefix ends at a space, so team "Video" leaves "Videos weekly" whole.
          const prefix = `${work.team.name} `;
          const label = fn.name.startsWith(prefix) ? fn.name.slice(prefix.length) : fn.name;
          return (
            <li key={fn.id}>
              <Link href={href} aria-current={pathname === href ? "page" : undefined} className={navRowClass(pathname === href, false)}>
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {fn.status === "paused" ? <span className="shrink-0 text-[11px] text-muted-foreground">{t("paused")}</span> : null}
                {fn.status === "setting_up" ? <span className="shrink-0 text-[11px] text-muted-foreground">{t("settingUp")}</span> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function TeamRow({ slug, teamSlug, item, count, pathname, label, warn }: { slug: string; teamSlug: string; item: TeamNavItem; count: number | null; pathname: string; label: string; warn: boolean }) {
  const href = teamNavHref(slug, teamSlug, item);
  const active = pathname === href;
  return (
    <li>
      <Link href={href} aria-current={active ? "page" : undefined} className={navRowClass(active, false)}>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count !== null && count > 0 ? <span className={cn("shrink-0 text-[11px] tabular-nums", warn ? "text-warning" : "text-muted-foreground")}>{count}</span> : null}
      </Link>
    </li>
  );
}

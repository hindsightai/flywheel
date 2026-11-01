"use client";

import { Search, Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { setPaletteOpen } from "@/lib/palette-store";
import { useWaiting } from "@/lib/api/teams";
import { useTeamWork, waitingOnPerson } from "@/lib/team-work";
import { useCompanyMaybe } from "@/components/company-context";
import { companyHref, RAIL_ITEMS, teamOfPath, type NavItem } from "@/components/nav-items";
import { RailSeparator, TeamMenu, TeamRail } from "@/components/shell/team-rail";
import { RunningSignal } from "@/components/running-signal";
import { SidebarAccount } from "@/components/shell/sidebar-account";
import { SidebarCompany } from "@/components/shell/sidebar-company";
import { navRowClass } from "@/components/shell/nav-row";
import { useShell } from "@/components/shell/shell-context";

/**
 * The rail, as UX spec section 4 draws it. It has two menus.
 *
 * The top-level menu: the organization and its switcher, Search, Home, Waiting on you, the teams by name, Add
 * a team, then Settings and the viewer. Inside a team, or on a business function page of a team, the rail
 * shows the team menu and nothing else. Agents, Connectors, Audit and the plugin pages are in the settings
 * nav. 240px expanded, 56px as the icon rail, the icon rail always below `md`.
 */
export function Sidebar({ slug, runningCount = 0 }: { slug: string; runningCount?: number | undefined }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const { collapsed } = useShell();
  const company = useCompanyMaybe();
  const { work } = useTeamWork(company?.id ?? "");
  // What the person owes, counted from the list the Waiting on you row opens. The two can never disagree.
  const queue = useWaiting(company?.id ?? "");
  const needsYou = waitingOnPerson(queue.data, { kind: "organization" }).count;

  // The team the path is inside. A function page names its function, and the team that holds it owns the menu.
  const place = teamOfPath(slug, pathname);
  const team =
    place === null ? null : "teamSlug" in place ? (work.find((candidate) => candidate.team.slug === place.teamSlug) ?? null) : (work.find((candidate) => candidate.functions.some((fn) => fn.slug === place.functionSlug)) ?? null);
  const teamSlug = place !== null && "teamSlug" in place ? place.teamSlug : (team?.team.slug ?? null);

  const renderItem = (item: NavItem) => {
    const href = companyHref(slug, item.segment);
    const active = pathname === href || (item.segment !== "" && pathname.startsWith(`${href}/`));
    const Icon = item.icon;
    const label = t(item.id);
    return (
      <li key={item.id}>
        <Link href={href} aria-current={active ? "page" : undefined} title={label} className={navRowClass(active, collapsed)}>
          <Icon className="size-4 shrink-0" />
          {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate md:block">{label}</span>}
          {!collapsed && item.id === "needsYou" && needsYou > 0 ? (
            <span className="hidden rounded-full bg-primary/10 px-1.5 text-[11px] font-medium tabular-nums text-primary md:block">{needsYou}</span>
          ) : null}
        </Link>
      </li>
    );
  };

  const settingsHref = companyHref(slug, "settings");

  return (
    <aside className={cn("flex h-full shrink-0 flex-col border-r border-border bg-card transition-all duration-300", collapsed ? "w-14" : "w-14 md:w-60")}>
      <div className="px-2 pt-2">
        <SidebarCompany slug={slug} collapsed={collapsed} />
      </div>
      <nav aria-label={t("sidebar")} className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2 pt-1">
        {teamSlug !== null ? (
          <TeamMenu slug={slug} teamSlug={teamSlug} work={team} collapsed={collapsed} />
        ) : (
          <>
            <ul className="flex flex-col gap-0.5">
              <li>
                <button type="button" onClick={() => setPaletteOpen(true)} title={t("search")} aria-label={t("search")} className={navRowClass(false, collapsed)}>
                  <Search className="size-4 shrink-0" />
                  {collapsed ? null : (
                    <>
                      <span className="hidden min-w-0 flex-1 truncate text-left md:block">{t("search")}</span>
                      <kbd className="hidden rounded-[4px] border border-border bg-muted px-1 font-mono text-[10px] text-muted-foreground md:block">⌘K</kbd>
                    </>
                  )}
                </button>
              </li>
              {RAIL_ITEMS.map(renderItem)}
            </ul>
            {company ? (
              <>
                <RailSeparator />
                <TeamRail slug={slug} work={work} collapsed={collapsed} />
              </>
            ) : null}
          </>
        )}
        <div className="flex-1" />
        {/* The state of the organization, pinned where the eye rests after reading the list; gone when nothing is running. */}
        <RunningSignal slug={slug} count={runningCount} collapsed={collapsed} />
        {teamSlug === null ? (
          <ul className="flex flex-col gap-0.5">
            <li>
              <Link href={settingsHref} aria-current={pathname === settingsHref ? "page" : undefined} title={t("settings")} className={navRowClass(pathname === settingsHref, collapsed)}>
                <Settings className="size-4 shrink-0" />
                {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate md:block">{t("settings")}</span>}
              </Link>
            </li>
          </ul>
        ) : null}
      </nav>
      <div className="border-t border-border px-2 py-2">
        <SidebarAccount slug={slug} collapsed={collapsed} />
      </div>
    </aside>
  );
}

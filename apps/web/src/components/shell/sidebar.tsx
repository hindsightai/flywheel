"use client";

import { useMemo } from "react";
import { Search, Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { setPaletteOpen } from "@/lib/palette-store";
import { useWaiting } from "@/lib/api/teams";
import { useWorkProduct, useWorkProducts } from "@/lib/api/work-products";
import { isPublishedWork, useTeamWork, waitingOnPerson } from "@/lib/team-work";
import { useCompanyMaybe } from "@/components/company-context";
import { companyHref, RAIL_ITEMS, teamOfPath, type NavItem } from "@/components/nav-items";
import { RailSeparator, TeamRail } from "@/components/shell/team-rail";
import { RunningSignal } from "@/components/running-signal";
import { SidebarAccount } from "@/components/shell/sidebar-account";
import { SidebarCompany } from "@/components/shell/sidebar-company";
import { navRowClass } from "@/components/shell/nav-row";
import { useShell } from "@/components/shell/shell-context";

/**
 * The rail.
 *
 * One menu on every page: the organization and its switcher, Search, Home, Waiting on you, Organization
 * settings, then one team: its dropdown, its work rows, its business functions, its agents and its settings.
 * The organization's Agents, Connectors, Audit and the plugin pages are in the settings nav. 240px expanded,
 * 56px as the icon rail, the icon rail always below `md`.
 */
export function Sidebar({ slug, runningCount = 0 }: { slug: string; runningCount?: number | undefined }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const { collapsed } = useShell();
  const company = useCompanyMaybe();
  const { work, isPending: teamsLoading } = useTeamWork(company?.id ?? "");
  // What the person owes, counted from the list the Waiting on you row opens. The two can never disagree.
  const queue = useWaiting(company?.id ?? "");
  const needsYou = waitingOnPerson(queue.data, { kind: "organization" }).count;
  // The Work row of each team counts its open work products. One request for the organization, split by function.
  const openWork = useWorkProducts(company?.id ?? "", { open: true, limit: 500 }, company !== null);
  // The Published work row counts the work products of PRODUCES types that went out, split the same way.
  const sentOut = useWorkProducts(company?.id ?? "", { sentOut: true, limit: 500 }, company !== null);
  const teamOfFunction = useMemo(() => new Map(work.flatMap((entry) => entry.functions.map((fn) => [fn.id, entry.team.id] as const))), [work]);
  const workCounts = useMemo(() => countByTeam(openWork.data?.items ?? [], teamOfFunction), [openWork.data, teamOfFunction]);
  const publishedCounts = useMemo(() => countByTeam((sentOut.data?.items ?? []).filter(isPublishedWork), teamOfFunction), [sentOut.data, teamOfFunction]);

  // The team the path is inside. A function page names its function, and the rail shows the team that holds it. A work
  // product page names its work product, whose function names the team.
  const place = teamOfPath(slug, pathname);
  const workProductId = place !== null && "workProductId" in place ? place.workProductId : "";
  const workProduct = useWorkProduct(company?.id ?? "", workProductId);
  const teamSlug =
    place === null
      ? null
      : "teamSlug" in place
        ? place.teamSlug
        : "functionSlug" in place
          ? (work.find((candidate) => candidate.functions.some((fn) => fn.slug === place.functionSlug))?.team.slug ?? null)
          : (work.find((candidate) => candidate.functions.some((fn) => fn.id === workProduct.data?.function.id))?.team.slug ?? null);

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
          <li>
            <Link href={settingsHref} aria-current={pathname === settingsHref ? "page" : undefined} title={t("organizationSettings")} className={navRowClass(pathname === settingsHref, collapsed)}>
              <Settings className="size-4 shrink-0" />
              {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate md:block">{t("organizationSettings")}</span>}
            </Link>
          </li>
        </ul>
        {company ? (
          <>
            <RailSeparator />
            <TeamRail slug={slug} work={work} current={teamSlug} collapsed={collapsed} loading={teamsLoading} workCounts={workCounts} publishedCounts={publishedCounts} />
          </>
        ) : null}
        <div className="flex-1" />
        {/* The state of the organization, pinned where the eye rests after reading the list; gone when nothing is running. */}
        <RunningSignal slug={slug} count={runningCount} collapsed={collapsed} />
      </nav>
      <div className="border-t border-border px-2 py-2">
        <SidebarAccount slug={slug} collapsed={collapsed} />
      </div>
    </aside>
  );
}

/** Work products counted by the team of their function. A work product of a function in no team is left out. */
function countByTeam(items: readonly { function: { id: string } }[], teamOfFunction: ReadonlyMap<string, string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const teamId = teamOfFunction.get(item.function.id);
    if (teamId) counts.set(teamId, (counts.get(teamId) ?? 0) + 1);
  }
  return counts;
}

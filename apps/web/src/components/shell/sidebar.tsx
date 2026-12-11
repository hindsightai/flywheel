"use client";

import { useEffect, useMemo } from "react";
import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { setPaletteOpen } from "@/lib/palette-store";
import { inboxActionIds } from "@/lib/inbox-actions";
import { useAccessRequests } from "@/lib/api/access-requests";
import { useConversations, useMailbox } from "@/lib/api/mailbox";
import { useWorkingAgents } from "@/lib/api/runs";
import { readLastTeam } from "@/lib/last-team";
import { readRailOrigin, rememberRailOrigin } from "@/lib/rail-origin";
import { useWorkProduct, useWorkProducts } from "@/lib/api/work-products";
import { isPublishedWork, useTeamWork } from "@/lib/team-work";
import { useCompanyMaybe } from "@/components/company-context";
import { companyHref, functionHref, RAIL_ITEMS, TEAM_ITEMS, teamHref, teamOfPath, type NavItem } from "@/components/nav-items";
import { RailSeparator, TeamRail } from "@/components/shell/team-rail";
import { RunningSignal } from "@/components/running-signal";
import { SidebarAccount } from "@/components/shell/sidebar-account";
import { UpdateNotice } from "@/components/shell/update-notice";
import { RailSwitcher } from "@/components/shell/rail-switcher";
import { navRowClass, wideOnly, type RailLayout } from "@/components/shell/nav-row";
import { RailCount } from "@/components/shell/rail-count";
import { useShell } from "@/components/shell/shell-context";

/**
 * The rail.
 *
 * One menu on every page. At the top, the organization's name opens the organization overview, and the switcher
 * under it names the team and changes it.
 * Then come Search, Home and Waiting on you, which are the shown team's. Then the rest of that team: its work rows,
 * its business functions, its agents and its settings. The account menu at the foot holds Organization settings.
 * The organization's Agents, Connectors, Audit and plugin pages are in the settings sections.
 *
 * The rail is 240px wide, or 56px as the icon rail. Below `md` it is the icon rail, and the page header opens the
 * full rail as a drawer. `drawer` draws the full rail at every width.
 */
export function Sidebar({ slug, runningCount = 0, drawer = false }: { slug: string; runningCount?: number | undefined; drawer?: boolean }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const { collapsed, inboxTeam } = useShell();
  const layout: RailLayout = drawer ? "full" : collapsed ? "icon" : "responsive";
  const icon = layout === "icon";
  const company = useCompanyMaybe();
  const { work, tasks, isPending: teamsLoading } = useTeamWork(company?.id ?? "");
  // The agents that work now. The team dot and the agent rows read the same set, so they agree.
  const working = useWorkingAgents(company?.id ?? "", { enabled: company !== null });
  const conversations = useConversations(company?.id ?? "");
  // The Work row of each team counts its open work products. One request for the organization, split by function.
  const openWork = useWorkProducts(company?.id ?? "", { open: true, limit: 500 }, company !== null);
  // The Published work row counts the work products of PRODUCES types that went out, split the same way.
  const sentOut = useWorkProducts(company?.id ?? "", { published: true, limit: 500 }, company !== null);
  const teamOfFunction = useMemo(() => new Map(work.flatMap((entry) => entry.functions.map((fn) => [fn.id, entry.team.id] as const))), [work]);
  const workCounts = useMemo(() => countByTeam(openWork.data?.items ?? [], teamOfFunction), [openWork.data, teamOfFunction]);
  const publishedCounts = useMemo(() => countByTeam((sentOut.data?.items ?? []).filter(isPublishedWork), teamOfFunction), [sentOut.data, teamOfFunction]);

  // The team the path is inside. A function page names its function, and the rail shows the team that holds it. A work
  // product page names its work product, and a task page names its task. The function of each names the team.
  const place = teamOfPath(slug, pathname);
  const workProductId = place !== null && "workProductId" in place ? place.workProductId : "";
  const workProduct = useWorkProduct(company?.id ?? "", workProductId);
  const teamOfFunctionId = (functionId: string | null | undefined) => (functionId ? (work.find((candidate) => candidate.functions.some((fn) => fn.id === functionId))?.team.slug ?? null) : null);
  const teamSlug =
    place === null
      ? null
      : "teamSlug" in place
        ? place.teamSlug
        : "functionSlug" in place
          ? (work.find((candidate) => candidate.functions.some((fn) => fn.slug === place.functionSlug))?.team.slug ?? null)
          : "taskIdentifier" in place
            ? teamOfFunctionId(tasks.find((task) => task.identifier === place.taskIdentifier)?.businessFunctionId)
            : teamOfFunctionId(workProduct.data?.function.id);
  // On a page outside a team, the rail shows the last team the person was inside. If that team is gone, it shows the first.
  const last = teamSlug === null ? readLastTeam(slug) : null;
  const shown = work.find((entry) => entry.team.slug === (teamSlug ?? last)) ?? work[0] ?? null;

  // A task page or a work product page sits under no row. The rail marks the row the person came from, when the
  // rail shows it, and the team's Work row otherwise.
  const detail = place !== null && ("taskIdentifier" in place || "workProductId" in place);
  // Home and Waiting on you are the shown team's. The organization's name in the switcher opens the overview of every
  // team. With no team, they open the organization root and the organization's list.
  const homeHref = shown ? teamHref(slug, shown.team.slug) : companyHref(slug, "");
  const waitingHref = companyHref(slug, "inbox");
  const badgeTeam = inboxTeam ?? shown?.team.slug;
  const mailbox = useMailbox(company?.id ?? "");
  const accessThreads = new Set(Object.entries(conversations.data?.aliases ?? {})
    .filter(([key]) => key.startsWith("access_request:"))
    .map(([, id]) => id));
  const hasAccess = conversations.data?.items.some((item) => item.kind === "request" && item.needsAction &&
    (!badgeTeam || item.teamSlug === badgeTeam) && accessThreads.has(item.id)) ?? false;
  const accesses = useAccessRequests(company?.id ?? "", { enabled: hasAccess, poll: hasAccess });
  const badgeIds = inboxActionIds(badgeTeam, conversations.data, mailbox.data?.rows ?? [], accesses.data?.items ?? []);
  for (const item of conversations.data?.items ?? []) {
    if (item.unread && (!badgeTeam || item.teamSlug === badgeTeam)) badgeIds.add(item.id);
  }
  const inboxCount = badgeIds.size;
  useEffect(() => {
    if (!detail) rememberRailOrigin(slug, pathname);
  }, [detail, slug, pathname]);
  const locationHref = useMemo(() => {
    if (!detail || shown === null) return null;
    const origin = readRailOrigin(slug);
    const exact = [homeHref, waitingHref, ...TEAM_ITEMS.map((item) => teamHref(slug, shown.team.slug, item.segment))];
    const functions = shown.functions.map((fn) => functionHref(slug, fn.slug));
    const fromOrigin = origin === null ? undefined : (exact.find((href) => href === origin) ?? functions.find((href) => origin === href || origin.startsWith(`${href}/`)));
    return fromOrigin ?? teamHref(slug, shown.team.slug, "work");
  }, [detail, shown, slug, homeHref, waitingHref]);

  const renderItem = (item: NavItem) => {
    const href = item.id === "home" ? homeHref : item.id === "needsYou" ? waitingHref : companyHref(slug, item.segment);
    const page = pathname === href || (item.id !== "home" && pathname.startsWith(`${href}/`));
    const location = !page && href === locationHref;
    const Icon = item.icon;
    const label = t(item.id);
    const showInboxCount = item.id === "needsYou" && inboxCount > 0;
    return (
      <li key={item.id}>
        <Link
          href={item.id === "needsYou" && badgeTeam != null ? `${href}?team=${encodeURIComponent(badgeTeam)}` : href}
          aria-current={page ? "page" : location ? "location" : undefined}
          aria-label={showInboxCount ? t("inboxBadge", { count: inboxCount }) : undefined}
          title={label}
          className={navRowClass(page || location, layout)}
        >
          <Icon className="size-4 shrink-0" />
          {icon ? null : <span className={cn("min-w-0 flex-1 truncate", wideOnly(layout))}>{label}</span>}
          {showInboxCount && layout !== "full" ? (
            // The icon rail keeps the number. It sits on the icon's corner.
            <span aria-hidden className={cn("absolute left-1/2 top-0.5 ml-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-card", layout === "responsive" && "md:hidden")}>
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full border border-warning/40 bg-warning/10 px-1 text-[10px] font-semibold tabular-nums text-warning-text">{inboxCount > 99 ? "99+" : inboxCount}</span>
            </span>
          ) : null}
          {showInboxCount && !icon ? <RailCount count={inboxCount} tone="waiting" className={wideOnly(layout)} /> : null}
        </Link>
      </li>
    );
  };

  return (
    <aside className={cn("flex h-full shrink-0 flex-col bg-card transition-all duration-300", layout === "full" ? "w-full" : "border-r border-border", layout === "icon" ? "w-14" : layout === "responsive" && "w-14 md:w-60")}>
      {/* In the drawer the close button sits at the top right, so the switcher leaves room for it. */}
      <div className={cn("px-2 pt-2", layout === "full" && "pr-12")}>
        <RailSwitcher slug={slug} work={work} shown={shown} working={working} loading={teamsLoading} layout={layout} />
      </div>
      <nav aria-label={t("sidebar")} className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2 pt-1">
        <ul className="flex flex-col gap-0.5">
          <li>
            <button type="button" onClick={() => setPaletteOpen(true)} title={t("search")} aria-label={t("search")} className={navRowClass(false, layout)}>
              <Search className="size-4 shrink-0" />
              {icon ? null : (
                <>
                  <span className={cn("min-w-0 flex-1 truncate text-left", wideOnly(layout))}>{t("search")}</span>
                  <kbd className={cn("rounded-[4px] border border-border bg-muted px-1 font-mono text-[11px] text-muted-foreground", layout === "full" ? "hidden" : "hidden md:block")}>⌘K</kbd>
                </>
              )}
            </button>
          </li>
          {RAIL_ITEMS.map(renderItem)}
        </ul>
        {company ? (
          <>
            <RailSeparator />
            <TeamRail
              slug={slug}
              work={work}
              shown={shown}
              current={teamSlug}
              layout={layout}
              loading={teamsLoading}
              working={working}
              locationHref={locationHref}
              workCounts={workCounts}
              publishedCounts={publishedCounts}
            />
          </>
        ) : null}
        <div className="flex-1" />
        {/* The state of the organization, pinned where the eye rests after reading the list; gone when nothing is running. */}
        <RunningSignal slug={slug} count={runningCount} layout={layout} />
      </nav>
      <div className="border-t border-border px-2 py-2">
        <UpdateNotice slug={slug} layout={layout} />
        <SidebarAccount slug={slug} layout={layout} />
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

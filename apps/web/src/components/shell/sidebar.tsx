"use client";

import { useEffect, useState } from "react";
import { PenLine, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { useRecentTasks } from "@/lib/recent-tasks";
import { setPaletteOpen } from "@/lib/palette-store";
import { useWaiting } from "@/lib/api/teams";
import { waitingOnPerson } from "@/lib/team-work";
import { useCompanyMaybe } from "@/components/company-context";
import { companyHref, COMPANY_ITEMS, RAIL_ITEMS, type NavItem } from "@/components/nav-items";
import { TeamRail } from "@/components/shell/team-rail";
import { PluginNav } from "@/components/plugins/plugin-nav";
import { RunningSignal } from "@/components/running-signal";
import { SidebarAccount } from "@/components/shell/sidebar-account";
import { SidebarCompany } from "@/components/shell/sidebar-company";
import { navRowClass } from "@/components/shell/nav-row";
import { useShell } from "@/components/shell/shell-context";
import { QuickTask } from "@/components/shell/quick-task";

/**
 * The rail, top to bottom, as UX spec section 4 draws it.
 *
 * The company and its switcher; New task and Search; Home and Waiting on you; the teams, each with its own rows
 * and its business functions flat under a label; the company block; the viewer's recent tasks; the running
 * signal; the viewer. 240px expanded, 56px as the icon rail, the icon rail always below `md`.
 */
export function Sidebar({ slug, runningCount = 0 }: { slug: string; runningCount?: number | undefined }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const { collapsed } = useShell();
  const company = useCompanyMaybe();
  const recents = useRecentTasks(company?.id ?? null);
  const [taskOpen, setTaskOpen] = useState(false);
  // What the person owes, counted from the list the Waiting on you row opens. The two can never disagree.
  const queue = useWaiting(company?.id ?? "");
  const needsYou = waitingOnPerson(queue.data, { kind: "organization" }).count;

  // ⌘⇧N / Ctrl+Shift+N from anywhere in the company opens the quick composer.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        setTaskOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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

  const group = (items: readonly NavItem[], label: string) => (
    <div className="flex flex-col gap-0.5">
      {collapsed ? null : <div className="hidden px-2.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground md:block">{label}</div>}
      <ul className="flex flex-col gap-0.5">{items.map(renderItem)}</ul>
    </div>
  );

  return (
    <aside className={cn("flex h-full shrink-0 flex-col border-r border-border bg-card transition-all duration-300", collapsed ? "w-14" : "w-14 md:w-60")}>
      <div className="px-2 pt-2">
        <SidebarCompany slug={slug} collapsed={collapsed} />
      </div>
      <nav aria-label={t("sidebar")} className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2 pt-1">
        <ul className="flex flex-col gap-0.5">
          <li>
            <button type="button" onClick={() => setTaskOpen(true)} title={t("newTask")} aria-label={t("newTask")} className={navRowClass(false, collapsed)}>
              <PenLine className="size-4 shrink-0" />
              {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate text-left md:block">{t("newTask")}</span>}
            </button>
          </li>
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
        {company ? <TeamRail slug={slug} companyId={company.id} collapsed={collapsed} /> : null}
        {group(COMPANY_ITEMS, t("companySection"))}
        {/* P6b W13: the pages plugins add, below the product's own, for this company only. */}
        <PluginNav slug={slug} collapsed={collapsed} />
        {recents.length > 0 && !collapsed ? (
          <div className="hidden flex-col gap-0.5 md:flex" data-testid="recent-tasks">
            <div className="px-2.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("recentSection")}</div>
            <ul className="flex flex-col gap-0.5">
              {recents.map((task) => {
                const href = `/c/${slug}/tasks/${task.identifier}`;
                return (
                  <li key={task.identifier}>
                    <Link href={href} title={`${task.identifier} ${task.title}`} aria-current={pathname === href ? "page" : undefined} className={cn(navRowClass(pathname === href, false), "h-7 text-[12px]")}>
                      <span className="min-w-0 flex-1 truncate">{task.title}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        <div className="flex-1" />
        {/* The state of the company, pinned where the eye rests after reading the list; gone when nothing is running. */}
        <RunningSignal slug={slug} count={runningCount} collapsed={collapsed} />
      </nav>
      <div className="border-t border-border px-2 py-2">
        <SidebarAccount slug={slug} collapsed={collapsed} />
      </div>
      {company ? <QuickTask open={taskOpen} onOpenChange={setTaskOpen} companyId={company.id} /> : null}
    </aside>
  );
}

"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { companyHref, NAV_ITEMS, type NavGroup, type NavItem } from "@/components/nav-items";
import { RunningSignal } from "@/components/running-signal";
import { PluginNav } from "@/components/plugins/plugin-nav";

const STORAGE_KEY = "hos-sidebar";

/**
 * Navigation rail, matching the shipped Hindsight Cloud sidebar: card surface with a hairline
 * border, 64px collapsed / 256px expanded (remembered per viewer), the active item on the brand gradient.
 *
 * Below `md` the rail is always the 64px icon rail: 256px of a 390px screen would leave the page 134px of content.
 * Every section is still a link and names itself through its `title`; the expanded labels, the group headings and the
 * collapse control appear at the widths where the preference can change anything.
 */
export function AppSidebar({ slug, inboxCount, runningCount = 0 }: { slug: string; inboxCount?: number | undefined; runningCount?: number | undefined }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  // Read after mount: the server cannot know the viewer's preference, and reading during render would mismatch.
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(STORAGE_KEY) === "collapsed");
    } catch {}
  }, []);

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? "collapsed" : "expanded");
    } catch {}
  };

  const renderItem = (item: NavItem) => {
    const href = companyHref(slug, item.segment);
    const active = pathname === href || pathname.startsWith(`${href}/`);
    const Icon = item.icon;
    return (
      <li key={item.id}>
        <Link
          href={href}
          aria-current={active ? "page" : undefined}
          title={t(item.id)}
          className={cn(
            "flex w-full items-center gap-3 rounded-lg py-3 text-sm font-medium transition-all",
            active ? "bg-primary-gradient text-white shadow-sm" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            collapsed ? "justify-center px-0" : "justify-center px-0 md:justify-start md:px-4",
          )}
        >
          <Icon className="size-5 shrink-0" />
          {collapsed ? null : <span className="hidden min-w-0 flex-1 truncate md:block">{t(item.id)}</span>}
          {!collapsed && item.id === "inbox" && inboxCount !== undefined && inboxCount > 0 ? <span className="hidden text-[11px] tabular-nums opacity-80 md:block">{inboxCount}</span> : null}
        </Link>
      </li>
    );
  };

  const group = (name: NavGroup, label?: string) => (
    <div className="flex flex-col gap-1">
      {label && !collapsed ? <div className="hidden px-4 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground md:block">{label}</div> : null}
      <ul className="space-y-1">{NAV_ITEMS.filter((item) => item.group === name).map(renderItem)}</ul>
    </div>
  );

  return (
    <aside aria-label={t("sidebar")} className={cn("flex h-full shrink-0 flex-col border-r border-border bg-card transition-all duration-300", collapsed ? "w-16" : "w-16 md:w-64")}>
      {/*
        The nav is a fixed 857px of items and it used to neither shrink nor scroll, so on any window shorter than
        that it simply hung out of the sidebar: at a 620px viewport the collapse control sat 293 pixels below the
        sidebar's own bottom edge, on the page background rather than the sidebar's. `min-h-0` lets it shrink inside
        the flex column and `overflow-y-auto` gives it somewhere to put the rest.
      */}
      <nav className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3 pt-4">
        {group("work")}
        {group("company", t("companySection"))}
        {/* P6b W13: the pages plugins add, below the product's own, for this company only. */}
        <PluginNav slug={slug} collapsed={collapsed} />
        <div className="flex-1" />
        {/*
          Above the system group rather than beside a nav item: it is not a place to go, it is the state of the
          company, and pinning it to the bottom of the nav puts it where the eye already rests after reading the
          list. It disappears entirely when nothing is running.
        */}
        <RunningSignal slug={slug} count={runningCount} collapsed={collapsed} />
        {group("system")}
      </nav>
      {/* The preference only changes anything from `md` up, so the control that sets it lives there. */}
      <div className="hidden border-t border-border p-3 md:block">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? t("expand") : t("collapse")}
          className={cn(
            "flex w-full items-center gap-3 rounded-lg px-4 py-2 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
            collapsed && "justify-center px-0",
          )}
        >
          {collapsed ? <ChevronRight className="size-4" /> : <ChevronLeft className="size-4" />}
          {collapsed ? null : <span>{t("collapse")}</span>}
        </button>
      </div>
    </aside>
  );
}

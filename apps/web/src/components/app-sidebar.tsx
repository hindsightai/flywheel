"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  Inbox,
  LayoutDashboard,
  ListChecks,
  Network,
  Settings,
  Target,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";

export const NAV_SECTIONS = ["inbox", "agents", "org", "tasks", "projects", "goals", "settings"] as const;
export type NavSection = (typeof NAV_SECTIONS)[number];

const ICONS: Record<"overview" | NavSection, LucideIcon> = {
  inbox: Inbox,
  overview: LayoutDashboard,
  agents: Bot,
  org: Network,
  tasks: ListChecks,
  projects: FolderKanban,
  goals: Target,
  settings: Settings,
};

const STORAGE_KEY = "hos-sidebar";

/**
 * Navigation rail, matching the shipped Hindsight Cloud sidebar: card surface with a hairline
 * border, 64px collapsed / 256px expanded, the active item on the brand gradient.
 */
export function AppSidebar() {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(STORAGE_KEY) === "collapsed");
    } catch {}
  }, []);

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem(STORAGE_KEY, next ? "collapsed" : "expanded"); } catch {}
  };

  const items: { id: "overview" | NavSection; href: string; group: "work" | "company" | "system" }[] = [
    { id: "inbox", href: "/inbox", group: "work" },
    { id: "overview", href: "/", group: "work" },
    { id: "agents", href: "/agents", group: "company" },
    { id: "org", href: "/org", group: "company" },
    { id: "tasks", href: "/tasks", group: "company" },
    { id: "projects", href: "/projects", group: "company" },
    { id: "goals", href: "/goals", group: "company" },
    { id: "settings", href: "/settings", group: "system" },
  ];

  const renderItem = (item: (typeof items)[number]) => {
    const Icon = ICONS[item.id];
    const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
    return (
      <li key={item.id}>
        <Link
          href={item.href}
          aria-current={active ? "page" : undefined}
          title={collapsed ? t(item.id) : undefined}
          className={cn(
            "flex w-full items-center gap-3 rounded-lg px-4 py-3 text-sm font-medium transition-all",
            active ? "bg-primary-gradient text-white shadow-sm" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            collapsed && "justify-center px-0",
          )}
        >
          <Icon className="size-5 shrink-0" />
          {collapsed ? null : <span>{t(item.id)}</span>}
        </Link>
      </li>
    );
  };

  const group = (name: "work" | "company" | "system", label?: string) => (
    <div className="flex flex-col gap-1">
      {label && !collapsed ? (
        <div className="px-4 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{label}</div>
      ) : null}
      <ul className="space-y-1">{items.filter((i) => i.group === name).map(renderItem)}</ul>
    </div>
  );

  return (
    <aside
      aria-label={t("sidebar")}
      className={cn("flex h-full shrink-0 flex-col border-r border-border bg-card transition-all duration-300", collapsed ? "w-16" : "w-64")}
    >
      <nav className="flex flex-1 flex-col gap-2 p-3 pt-4">
        {group("work")}
        {group("company", t("companySection"))}
        <div className="flex-1" />
        {group("system")}
      </nav>
      <div className="border-t border-border p-3">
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

import { cn } from "@hindsight-os/ui";
import { AnnouncementsBanner } from "@/components/announcements-banner";
import { AppHeader } from "@/components/app-header";
import { CommandPalette } from "@/components/command-palette";
import { HindsightBanner } from "@/components/hindsight-banner";
import { BareOnRoot } from "@/components/shell/bare-on-root";
import { ShellProvider } from "@/components/shell/shell-context";
import { SidebarWithInbox } from "@/components/sidebar-with-inbox";

export { PageHeader, type Crumb, type PageHeaderProps } from "@/components/shell/page-header";

/**
 * P9 W1. Inside a company: the sidebar on the left (it carries the company, the navigation and the viewer), the two
 * banners, and a scrolling main area; no global header — each page brings its own 48px one. Outside a company
 * (onboarding, the instance pages, /companies/new): a bare header with the wordmark and the theme toggle over the page.
 *
 * P10a-ui: with `bareOnRoot`, the company's root (`/c/[slug]` exactly) renders the children alone in a full-viewport
 * container, because the home is a game screen that brings its own world; every deeper route keeps the shell.
 */
export function AppShell({ slug, bare = false, bareOnRoot = false, children }: { slug?: string | undefined; bare?: boolean; bareOnRoot?: boolean; children: React.ReactNode }) {
  if (!slug) {
    return (
      <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
        <AppHeader bare={bare || true} />
        <AnnouncementsBanner />
        <HindsightBanner />
        <main className="relative min-w-0 flex-1 overflow-y-auto">{children}</main>
      </div>
    );
  }
  const shell = (
    /*
      `overflow-hidden` so the window itself never scrolls. The shell is exactly one viewport tall and `main` below
      does the scrolling; without this, anything that outgrows its box makes the document taller than the viewport
      and the page gets a second scrollbar.
    */
    <ShellProvider>
      <div className="flex h-dvh overflow-hidden bg-background text-foreground">
        <SidebarWithInbox slug={slug} />
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Above the outage banner: one is about the instance's plans, the other about its health right now. */}
          <AnnouncementsBanner />
          <HindsightBanner />
          {/*
            `relative` is load-bearing. Tailwind's `sr-only` is `position: absolute`, and this app has several — the
            hidden labels on the comment boxes and markdown fields. Without a positioned ancestor their containing
            block is the page itself and a label far down a long thread grows the document past the viewport.
          */}
          <main className="relative min-w-0 flex-1 overflow-y-auto">{children}</main>
        </div>
        {/* One palette for the company, opened by ⌘K or the sidebar's Search; it renders no button of its own here. */}
        <CommandPalette slug={slug} trigger={false} />
      </div>
    </ShellProvider>
  );
  if (!bareOnRoot) return shell;
  // The game paints its own ground; the document scrolls as a page does, since there is no `main` to scroll inside.
  const bareHome = <div className="min-h-dvh w-full bg-[var(--game-night)] text-[var(--game-ink)]">{children}</div>;
  return <BareOnRoot slug={slug} bare={bareHome} shell={shell} />;
}

/** Content width staircase (1024 / 1280 / 1440) with 24px side padding; the page header pulls itself to the edges. */
export function PageContainer({ children, className }: { children: React.ReactNode; className?: string | undefined }) {
  return <div className={cn("mx-auto flex w-full max-w-[1024px] flex-col gap-6 px-6 py-6 xl:max-w-[1280px] 2xl:max-w-[1440px]", className)}>{children}</div>;
}

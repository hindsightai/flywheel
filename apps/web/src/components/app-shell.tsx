import { cn } from "@hindsight-os/ui";
import { AnnouncementsBanner } from "@/components/announcements-banner";
import { AppHeader } from "@/components/app-header";
import { CommandPalette } from "@/components/command-palette";
import { HindsightBanner } from "@/components/hindsight-banner";
import { ShellProvider } from "@/components/shell/shell-context";
import { MAIN_CONTENT_ID, SkipLink } from "@/components/shell/skip-link";
import { SidebarWithInbox } from "@/components/sidebar-with-inbox";

export { PageHeader } from "@/components/shell/page-header";

/**
 * P9 W1. Inside an organization: the rail on the left, the two banners, and a scrolling main area. The rail
 * carries the organization, the navigation and the viewer. There is no global header. Each page brings its own
 * 48px header. Outside an organization, on onboarding and the instance pages, a bare header with the wordmark and
 * the theme toggle sits over the page.
 */
export function AppShell({ slug, bare = false, children }: { slug?: string | undefined; bare?: boolean; children: React.ReactNode }) {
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
  return (
    /*
      `overflow-hidden` so the window itself never scrolls. The shell is exactly one viewport tall and `main` below
      does the scrolling; without this, anything that outgrows its box makes the document taller than the viewport
      and the page gets a second scrollbar.
    */
    <ShellProvider>
      <div className="flex h-dvh overflow-hidden bg-background text-foreground">
        <SkipLink />
        <SidebarWithInbox slug={slug} />
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Above the outage banner: one is about the instance's plans, the other about its health right now. */}
          <AnnouncementsBanner />
          <HindsightBanner slug={slug} />
          {/*
            Keep `relative`. Tailwind's `sr-only` is `position: absolute`, and the app uses it for the hidden labels
            on the comment boxes, the markdown fields and the rail counts. Without a positioned ancestor, a label far
            down a long thread makes the document taller than the viewport.
          */}
          <main id={MAIN_CONTENT_ID} tabIndex={-1} className="relative min-w-0 flex-1 flex-col overflow-y-auto outline-none has-[>.inbox-layout]:flex">
            {children}
          </main>
        </div>
        {/* One palette for the organization. ⌘K or the rail's Search opens it. It draws no button of its own here. */}
        <CommandPalette slug={slug} trigger={false} />
      </div>
    </ShellProvider>
  );
}

/** Content width staircase (1024 / 1280 / 1440) with 24px side padding; the page header pulls itself to the edges. */
/** One column at one reading width, inside a page container. A line at the full width of a wide screen is too long to read. */
export const READING_COLUMN = "mx-auto flex w-full min-w-0 max-w-4xl flex-col";

export function PageContainer({ children, className }: { children: React.ReactNode; className?: string | undefined }) {
  return <div className={cn("mx-auto flex w-full max-w-[1024px] flex-col gap-6 px-6 py-6 xl:max-w-[1280px] 2xl:max-w-[1440px]", className)}>{children}</div>;
}

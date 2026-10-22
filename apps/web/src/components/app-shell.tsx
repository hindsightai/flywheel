import { cn } from "@hindsight-os/ui";
import { AnnouncementsBanner } from "@/components/announcements-banner";
import { AppHeader } from "@/components/app-header";
import { HindsightBanner } from "@/components/hindsight-banner";
import { SidebarWithInbox } from "@/components/sidebar-with-inbox";

/**
 * Header on top, the outage banner under it, the sidebar on the left when a company is open, a scrolling main area.
 * `bare`: the wordmark and the theme toggle only, for onboarding — a company switcher and a search box over an
 * instance with no company yet are controls that cannot do anything, and they are the first thing a new user sees.
 */
export function AppShell({ slug, bare = false, children }: { slug?: string | undefined; bare?: boolean; children: React.ReactNode }) {
  return (
    /*
      `overflow-hidden` so the window itself never scrolls. The shell is exactly one viewport tall and `main` below
      does the scrolling; without this, anything that outgrows its box — the sidebar's own nav was doing it — makes
      the document taller than the viewport and the page gets a second scrollbar. Dragging that one moves the whole
      shell up and leaves bare page background underneath, which is what "a ton of empty space at the bottom" was.
    */
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <AppHeader slug={slug} bare={bare} />
      {/* Above the outage banner: one is about the instance's plans, the other about its health right now. */}
      <AnnouncementsBanner />
      <HindsightBanner />
      <div className="flex min-h-0 flex-1">
        {slug ? <SidebarWithInbox slug={slug} /> : null}
        {/*
          `relative` is load-bearing. Tailwind's `sr-only` is `position: absolute`, and this app has several — the
          hidden labels on the comment boxes and markdown fields. Without a positioned ancestor their containing
          block is the page itself, so one sitting far down a long thread was laid out at y=2973 in *document*
          coordinates, outside this scroller's clip, and the document grew to about three thousand pixels for the
          sake of a one-pixel label nobody can see. That is the second scrollbar, and the empty background you
          reach by dragging it. Positioned here, they resolve against this box and are clipped with everything else.
        */}
        <main className="relative min-w-0 flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}

/** Content width staircase from DESIGN.md (1024 / 1280 / 1440) with 24px side padding. */
export function PageContainer({ children, className }: { children: React.ReactNode; className?: string | undefined }) {
  return <div className={cn("mx-auto flex w-full max-w-[1024px] flex-col gap-6 px-6 py-8 xl:max-w-[1280px] 2xl:max-w-[1440px]", className)}>{children}</div>;
}

/** Page heading per DESIGN.md: 18px semibold, tight tracking, with optional supporting copy and actions. */
export function PageHeader({ title, description, actions }: { title: string; description?: string | undefined; actions?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{title}</h1>
        {description ? <p className="text-[13px] leading-[19px] text-muted-foreground">{description}</p> : null}
      </div>
      {actions}
    </div>
  );
}

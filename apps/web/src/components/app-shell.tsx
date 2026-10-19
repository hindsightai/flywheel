import { AppHeader } from "@/components/app-header";
import { AppSidebar } from "@/components/app-sidebar";

/** Header on top, sidebar on the left, a scrolling content area that owns the page padding. */
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <AppHeader />
      <div className="flex min-h-0 flex-1">
        <AppSidebar />
        <div className="min-w-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

/** Content width staircase from DESIGN.md (1024 / 1280 / 1440) with 24px side padding. */
export function PageContainer({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={["mx-auto flex w-full max-w-[1024px] flex-col gap-6 px-6 py-8 xl:max-w-[1280px] 2xl:max-w-[1440px]", className].filter(Boolean).join(" ")}>
      {children}
    </div>
  );
}

/** Page heading per DESIGN.md: 18px semibold, tight tracking, with optional supporting copy and actions. */
export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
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

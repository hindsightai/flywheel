import { cn } from "@hindsight-os/ui";

/**
 * P9: the rail beside a page's main column. 300px from `lg` up; below `lg` it stacks under the content at full width
 * rather than disappearing (the properties must stay reachable). Sections separate by a hairline, not by cards, and
 * each is a small-caps label over its rows.
 * Use inside `<div className="flex flex-col gap-6 lg:flex-row lg:items-start">` next to a `min-w-0 flex-1` main column.
 */
export function ContextPane({ children, label, className }: { children: React.ReactNode; label?: string | undefined; className?: string | undefined }) {
  return (
    <aside aria-label={label} className={cn("flex w-full shrink-0 flex-col divide-y divide-border rounded-lg border border-border bg-card lg:w-[300px]", className)}>
      {children}
    </aside>
  );
}

export function ContextPaneSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 p-4">
      <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h2>
      <dl className="flex flex-col gap-2.5">{children}</dl>
    </section>
  );
}

/** A label on the left, the value (a chip-styled control, a link, text) on the right; stacks when the value is wide. */
export function PropertyRow({ label, children, stacked = false }: { label: string; children: React.ReactNode; stacked?: boolean | undefined }) {
  return (
    <div className={cn("flex gap-2", stacked ? "flex-col" : "items-center justify-between")}>
      <dt className="w-[84px] shrink-0 text-[12px] text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 text-[13px] leading-[19px] text-foreground", stacked ? "w-full" : "flex flex-1 justify-end [&>*]:min-w-0")}>{children}</dd>
    </div>
  );
}

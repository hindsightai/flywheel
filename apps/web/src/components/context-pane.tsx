/**
 * Spec §8 context pane: w-80 beside the main column from `lg` up; below `lg` it stacks under
 * the content at full width rather than disappearing (the memory scope card must stay reachable).
 * Use inside `<div className="flex flex-col gap-6 lg:flex-row lg:items-start">` next to a `min-w-0 flex-1` main column.
 */
export function ContextPane({ children, label }: { children: React.ReactNode; label?: string | undefined }) {
  return (
    <aside aria-label={label} className="flex w-full shrink-0 flex-col gap-4 lg:w-80">
      {children}
    </aside>
  );
}

export function ContextPaneSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-[16px] border border-border bg-card p-[21px]">
      <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{title}</h2>
      <dl className="flex flex-col gap-3">{children}</dl>
    </section>
  );
}

export function PropertyRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className="text-[13px] leading-[19px] text-foreground">{children}</dd>
    </div>
  );
}

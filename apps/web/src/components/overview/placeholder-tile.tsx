/** The StatTile chrome with a dash where a number will be once phase 5 ships the overview endpoint. */
export function PlaceholderTile({ label, hint }: { label: string; hint: string }) {
  return (
    <div className="flex items-center gap-3 rounded-[16px] border border-dashed border-border bg-card p-[21px]">
      <div className="min-w-0">
        <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
        <div className="flex items-baseline gap-2">
          <span className="text-[22px] font-semibold leading-[22px] tracking-[-0.55px] tabular-nums text-muted-foreground">—</span>
          <span className="text-[11px] font-medium text-muted-foreground">{hint}</span>
        </div>
      </div>
    </div>
  );
}

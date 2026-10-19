import type { LucideIcon } from "lucide-react";

/** Empty states say what to do first (DESIGN.md "Copy"). */
export function EmptyState({ icon: Icon, title, description, action }: { icon: LucideIcon; title: string; description: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-[16px] border border-border bg-card px-6 py-12 text-center">
      <span className="flex size-10 items-center justify-center rounded-[12px] bg-primary/10 text-primary">
        <Icon className="size-[18px]" />
      </span>
      <div className="text-[16px] font-semibold tracking-tight">{title}</div>
      <p className="max-w-md text-[13px] leading-[19px] text-muted-foreground">{description}</p>
      {action}
    </div>
  );
}

import { cn } from "@hindsight-os/ui";

/** The shared sidebar row: 32px, icon, label, something on the right. Active is a quiet fill (P9 rule 7: no gradient). */
export function navRowClass(active: boolean, collapsed: boolean): string {
  return cn(
    "flex h-8 w-full items-center gap-2.5 rounded-md text-[13px] transition-colors",
    active ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
    collapsed ? "justify-center px-0" : "justify-center px-0 md:justify-start md:px-2.5",
  );
}

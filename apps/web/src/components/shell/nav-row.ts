import { cn } from "@hindsight-os/ui";

/**
 * How the rail draws.
 *
 * `icon` is the 56px icon rail the person chose with the collapse button. `responsive` is the icon rail below `md`
 * and the 240px rail above it. `full` is the 240px rail at every width, as the phone drawer draws it.
 */
export type RailLayout = "icon" | "responsive" | "full";

/** The shared sidebar row: 32px, icon, label, something on the right. Active is a quiet fill (P9 rule 7: no gradient). */
export function navRowClass(active: boolean, layout: RailLayout): string {
  return cn(
    "relative flex h-8 w-full items-center gap-2.5 rounded-md text-[13px] transition-colors",
    active ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
    layout === "icon" ? "justify-center px-0" : layout === "full" ? "justify-start px-2.5" : "justify-center px-0 md:justify-start md:px-2.5",
  );
}

/** The display class of a part that shows only on the full rail: a label, a count, a block of rows. */
export function wideOnly(layout: RailLayout, display: "block" | "flex" = "block"): string {
  if (layout === "full") return display;
  return display === "flex" ? "hidden md:flex" : "hidden md:block";
}

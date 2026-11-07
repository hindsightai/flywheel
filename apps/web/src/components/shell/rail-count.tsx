"use client";

import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";

/**
 * A number on a rail row or a menu item.
 *
 * `waiting` is a count of what waits on the person. It takes the warning colour, the colour of every waiting
 * count on the team page. `plain` is any other count. A screen reader hears the number with its own words,
 * ", 2 items", so the number never joins the row's name. Pass `label` to say something else than "items".
 */
export function RailCount({ count, tone, label, className }: { count: number; tone: "waiting" | "plain"; label?: string | undefined; className?: string | undefined }) {
  const t = useTranslations("nav");
  return (
    <span className={cn("shrink-0 text-[11px] tabular-nums", tone === "waiting" ? "rounded-full bg-warning/10 px-1.5 font-medium text-warning-text" : "text-muted-foreground", className)}>
      <span aria-hidden>{count}</span>
      <span className="sr-only">, {label ?? t("countItems", { count })}</span>
    </span>
  );
}

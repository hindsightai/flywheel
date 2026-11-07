"use client";

import { useTranslations } from "next-intl";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import type { RailLayout } from "@/components/shell/nav-row";

/**
 * A standing signal that something is running, on every page.
 *
 * The live-run list exists on the Overview and nowhere else, so from any other page the product looked idle
 * while agents worked — which is the opposite of the thing this product is for. An operator should never have to
 * navigate somewhere to find out whether anything is happening.
 *
 * It is a link rather than an indicator, because "something is running" immediately raises "what?" and the
 * answer is one click away on the Overview. And it renders nothing at all when nothing is running: a permanent
 * "0 running" is a thing to learn to ignore, and then a real one is missed.
 */
export function RunningSignal({ slug, count, layout }: { slug: string; count: number; layout: RailLayout }) {
  const t = useTranslations("nav");
  if (count === 0) return null;
  return (
    <Link
      href={`/c/${slug}`}
      data-testid="running-signal"
      /* `title` on the collapsed form because the label is hidden there and the dot alone would say nothing. */
      title={t("runningTitle", { count })}
      className={cn(
        "flex items-center gap-2 rounded-lg py-2 text-[12px] text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
        layout === "icon" ? "justify-center px-0" : layout === "full" ? "justify-start px-4" : "justify-center px-0 md:justify-start md:px-4",
      )}
    >
      {/*
        Two spans: one that pulses and one that does not. A single animated dot disappears for anybody who has
        asked their system for less motion, and this is the one element on the page whose entire job is to be
        noticed — so the solid dot is the signal and the pulse is decoration on top of it.
      */}
      <span className="relative flex size-2 shrink-0 items-center justify-center">
        <span aria-hidden className="absolute inline-flex size-2 animate-ping rounded-full bg-success opacity-75 motion-reduce:hidden" />
        <span aria-hidden className="relative inline-flex size-2 rounded-full bg-success" />
      </span>
      {layout === "icon" ? <span className="sr-only">{t("runningTitle", { count })}</span> : <span className={cn("tabular-nums", layout === "full" ? "block" : "hidden md:block")}>{t("running", { count })}</span>}
    </Link>
  );
}

"use client";

import { useTranslations } from "next-intl";
import type { TaskWorkProduct, WorkProductListItem } from "@hindsightai/shared";
import { cn } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";

/** The path of one work product's page. */
export const workProductPath = (slug: string, workProductId: string): string => `/c/${slug}/work/${workProductId}`;

/** Completed documents follow corrections. External publications keep their pinned edition. */
export function resultPath(slug: string, item: WorkProductListItem) {
  const path = workProductPath(slug, item.id);
  return item.outcome?.status === "completed" && item.outcome.revisionId && !item.flags.waitingOnYou &&
    !item.preview?.mediaArtifactId && item.preview?.text.trim() ? path + "?read=1" : path;
}

/** The type of a work product as a small chip: "Article", "A/B test". */
export function TypeChip({ label, className }: { label: string; className?: string }) {
  return (
    <span data-testid="type-chip" className={cn("shrink-0 rounded-[4px] bg-primary/10 px-1.5 py-px text-[11px] font-semibold uppercase tracking-[0.04em] text-primary", className)}>
      {label}
    </span>
  );
}

/**
 * What a task is part of: the type chip and the work product's title, which opens the work product. A task with no
 * work product says "One-off".
 *
 * The link sits above a card's own link, so a press on it opens the work product and a press elsewhere opens the task.
 */
export function PartOf({ workProduct, slug, className }: { workProduct: TaskWorkProduct | null; slug: string; className?: string }) {
  const t = useTranslations("taskBoard");
  if (workProduct === null) {
    return (
      <span data-testid="part-of" className={cn("text-[11.5px] text-muted-foreground", className)}>
        {t("oneOff")}
      </span>
    );
  }
  return (
    <Link
      href={workProductPath(slug, workProduct.id)}
      data-testid="part-of"
      draggable={false}
      title={workProduct.title}
      className={cn("relative z-10 flex min-w-0 items-center gap-1.5 text-[11.5px] text-foreground hover:underline", className)}
    >
      <TypeChip label={workProduct.typeLabel} />
      <span className="min-w-0 truncate">{workProduct.title}</span>
    </Link>
  );
}

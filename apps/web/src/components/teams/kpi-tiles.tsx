"use client";

import { useTranslations } from "next-intl";
import type { SolutionReport } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";

/**
 * The numbers a function reports.
 *
 * Spec section 6.2 rule 1: a tile shows a real number with the date it was read, or it shows nothing and
 * names the connection that would fill it. There is no fact store yet, so every tile here shows nothing and
 * names its source. A tile never shows a number a person typed, and this one cannot: it has no number to
 * show. P3 writes the facts and fills them.
 */
export function KpiTiles({ reports, className }: { reports: readonly SolutionReport[]; className?: string }) {
  const t = useTranslations("businessFunction");
  if (reports.length === 0) return null;
  return (
    <div className={cn("grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3", className)} data-testid="kpi-tiles">
      {reports.map((report) => (
        <div key={report.name} className="bg-card p-3">
          <div className="truncate text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{report.name}</div>
          {/* The dash is the number this tile does not have. The line under it says what would fill it. */}
          <div className="mt-1 text-[22px] font-semibold leading-[22px] text-muted-foreground">&mdash;</div>
          <div className="mt-1 text-[11px] text-muted-foreground">
            {report.source === "connector" ? (report.readAt ? t("readFromAt", { from: report.from, at: report.readAt }) : t("readFrom", { from: report.from })) : t("countedFrom", { from: report.from })}
          </div>
        </div>
      ))}
    </div>
  );
}

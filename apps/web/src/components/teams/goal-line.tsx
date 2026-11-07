"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction, OverviewMeasure } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { useMeasures } from "@/lib/api/kpis";
import { formatDay, formatMeasureValue, formatMonthDay } from "@/lib/format";
import { isBetter, useBetter } from "@/lib/measure-better";
import { useCompany } from "@/components/company-context";

/**
 * The team's main measure in one line: its name, the latest reading, the change from the reading before, and
 * whether that change is better or worse.
 *
 * The main measure is the one the organization overview shows: the first measure of the team's first function.
 * The server picks it, so the two screens never name different numbers. The direction comes from the REPORTS line
 * of the function's solution. On a measure where lower is better, a fall is better and the line says so.
 */
export function GoalLine({ measure, functions, several }: { measure: OverviewMeasure | null; functions: readonly BusinessFunction[]; several: boolean }) {
  const t = useTranslations("teams.goal");
  const company = useCompany();
  const measures = useMeasures(company.id, measure?.businessFunctionId ?? "");
  const key = measures.data?.items.find((candidate) => candidate.id === measure?.id)?.key ?? null;
  const better = useBetter(functions.find((fn) => fn.id === measure?.businessFunctionId), key);
  if (measure === null) {
    return (
      <p data-testid="goal-line" className="px-4 text-[13px] text-muted-foreground">
        {t("noMeasure")}
      </p>
    );
  }
  const { latest, previous } = measure;
  const verdict = latest && previous ? isBetter(better, latest.value, previous.value) : null;
  return (
    <p data-testid="goal-line" className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-4 text-[13px]">
      <span className="text-muted-foreground">{several ? t("nameOf", { name: measure.name, fn: measure.businessFunctionName }) : measure.name}</span>
      {latest === null ? (
        <span className="text-muted-foreground">{t("noReading")}</span>
      ) : (
        <>
          <span title={t("readOn", { date: formatDay(latest.readAt) })} className="text-[15px] font-semibold tabular-nums text-foreground">
            {formatMeasureValue(latest.value, measure.unit)}
          </span>
          <span className="text-muted-foreground">
            {previous === null
              ? t("first", { date: formatMonthDay(latest.readAt) })
              : latest.value === previous.value
                ? t("same")
                : t(latest.value > previous.value ? "up" : "down", {
                    change: formatMeasureValue(Math.abs(latest.value - previous.value), measure.unit),
                    previous: formatMeasureValue(previous.value, measure.unit),
                  })}
          </span>
          {verdict === null ? null : <span className={cn("font-medium", verdict ? "text-success-text" : "text-danger-text")}>{verdict ? t("better") : t("worse")}</span>}
        </>
      )}
      {better === "lower" ? <span className="text-muted-foreground">{t("lowerIsBetter")}</span> : null}
    </p>
  );
}

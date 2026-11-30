"use client";

import { useTranslations } from "next-intl";
import type { MeasureUnit, ProgressNorthStar } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";
import { formatCalendarDay, formatMeasureValue } from "@/lib/format";
import { Markdown } from "@/components/markdown";

/** A change a day, with its sign. */
const signed = (value: number, unit: MeasureUnit): string => `${value > 0 ? "+" : ""}${formatMeasureValue(value, unit)}`;

/**
 * PRD 5.2: the north star of one function. It shows the statement, the fuller text, and each measure with its value
 * now and its trend. The done value, with the day the trend reaches it, is of the first measure. With no north star,
 * the tile links to the function's settings.
 */
export function NorthStarTile({ northStar, measures, setHref }: { northStar: ProgressNorthStar | null; measures: ReadonlyMap<string, { name: string; unit: MeasureUnit }>; setHref: string }) {
  const t = useTranslations("outcome.northStar");
  if (!northStar) {
    return (
      <div data-testid="north-star-tile" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border bg-card px-4 py-3">
        <p className="text-[12px] text-muted-foreground">{t("setDetail")}</p>
        <Link href={setHref} className="text-[13px] font-medium text-info-text hover:underline">
          {t("set")}
        </Link>
      </div>
    );
  }
  const values = new Map(northStar.values?.measures.map((value) => [value.measureKey, value]));
  const done = northStar.doneValue;
  const doneUnit = measures.get(northStar.measureKeys[0]!)?.unit ?? "count";
  return (
    <div data-testid="north-star-tile" className="rounded-lg border border-border bg-card p-4">
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t("title")}</div>
      <p className="mt-1 text-[15px] font-medium text-foreground">{northStar.statement}</p>
      {northStar.body ? <Markdown className="mt-2 text-[13px] leading-[19px]">{northStar.body}</Markdown> : null}
      <ul className="mt-3 flex flex-col gap-2">
        {northStar.measureKeys.map((key) => {
          const unit = measures.get(key)?.unit ?? "count";
          const value = values.get(key);
          return (
            <li key={key} data-testid="north-star-measure" className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-[12px] text-muted-foreground">{measures.get(key)?.name ?? key}</span>
              {value?.current == null ? (
                <span className="text-[22px] font-semibold leading-[22px] text-muted-foreground">{t("notRead")}</span>
              ) : (
                <span className="text-[22px] font-semibold leading-[22px] tabular-nums text-foreground">{formatMeasureValue(value.current, unit)}</span>
              )}
              <span className="text-[12px] tabular-nums text-muted-foreground">{value?.trend == null ? t("noTrend") : t("trend", { value: signed(value.trend, unit) })}</span>
            </li>
          );
        })}
      </ul>
      {done === null ? null : (
        <p className="mt-1 text-[12px] text-muted-foreground">
          {northStar.values?.projectedDoneOn ? t("doneAt", { value: formatMeasureValue(done, doneUnit), day: formatCalendarDay(northStar.values.projectedDoneOn) }) : t("doneAtNoDay", { value: formatMeasureValue(done, doneUnit) })}
        </p>
      )}
    </div>
  );
}

"use client";

import { useQueries } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { BusinessFunction, DecisionList, MeasureUnit } from "@hindsight-os/shared";
import { cn, SectionLabel } from "@hindsight-os/ui";
import { decisionsQuery, progressQuery } from "@/lib/api/business-functions";
import { formatCalendarDay, formatMeasureValue } from "@/lib/format";
import { useCompany } from "@/components/company-context";

const EFFECT_TONE: Record<string, string> = { helped: "text-success-text", hurt: "text-danger-text", "no-change": "text-muted-foreground" };

/**
 * PRD 4.11: the decisions of one function from its results, newest first. Each row has the date, the kind, the
 * decision, and the north star's value before and after it. A row says "Not settled" until the days after it settle.
 */
export function DecisionsList({ list, northStarName, unit }: { list: DecisionList; northStarName: string | null; unit: MeasureUnit }) {
  const t = useTranslations("outcome.decisions");
  const value = (n: number | null) => (n === null ? t("noValue") : formatMeasureValue(n, unit));
  return (
    <div data-testid="decisions" className="flex flex-col gap-2">
      {list.items.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{t("none")}</p>
      ) : (
        <>
          <p data-testid="decision-counts" className="text-[12px] text-muted-foreground">
            {t("counts", { gains: list.gains, decisions: list.decisions })}
          </p>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {list.items.map((row) => (
              <li key={`${row.kind}-${row.subjectId}`} data-testid="decision-row" className="flex flex-col gap-0.5 px-3 py-2">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="w-24 shrink-0 text-[12px] tabular-nums text-muted-foreground">{formatCalendarDay(row.decidedOn)}</span>
                  <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t(`kind.${row.kind}`)}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground" title={row.title}>
                    {row.title}
                  </span>
                  <span data-testid="decision-effect" className={cn("text-[12px] font-medium", row.settled && row.effect ? EFFECT_TONE[row.effect] : "text-muted-foreground")}>
                    {!row.settled ? t("notSettled") : row.effect ? t(`effect.${row.effect}`) : !northStarName ? null : row.before !== null && row.after !== null ? t("noDirection") : t("tooFewReadings")}
                  </span>
                </div>
                <p className="text-[12px] text-foreground">{row.decision}</p>
                <p className="text-[12px] tabular-nums text-muted-foreground">{northStarName ? t("beforeAfter", { measure: northStarName, before: value(row.before), after: value(row.after), days: list.windowDays }) : t("noNorthStar")}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** "Decisions from results" for each function of the team, on the team page. */
export function DecisionsFromResults({ functions }: { functions: readonly BusinessFunction[] }) {
  const company = useCompany();
  const t = useTranslations("outcome.decisions");
  const decisions = useQueries({ queries: functions.map((fn) => decisionsQuery(company.id, fn.id)) });
  const progress = useQueries({ queries: functions.map((fn) => progressQuery(company.id, fn.id)) });
  if (functions.length === 0) return null;
  return (
    <section data-testid="decisions-from-results" aria-labelledby="decisions-title" className="flex min-w-0 flex-col gap-3">
      <SectionLabel id="decisions-title">{t("title")}</SectionLabel>
      {functions.map((fn, index) => {
        const list = decisions[index]?.data;
        if (!list) return null;
        const data = progress[index]?.data;
        const measure = data?.northStar ? data.measures.find((item) => item.key === data.northStar!.measureKeys[0]) : undefined;
        return (
          <div key={fn.id} className="flex flex-col gap-2">
            {functions.length > 1 ? <h3 className="text-[13px] font-medium text-foreground">{fn.name}</h3> : null}
            <DecisionsList list={list} northStarName={data?.northStar ? (measure?.name ?? data.northStar.measureKeys[0]!) : null} unit={measure?.unit ?? "count"} />
          </div>
        );
      })}
    </section>
  );
}

"use client";

import { useTranslations } from "next-intl";
import type { MeasureUnit, ProgressGoal } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { formatCalendarDay, formatDay, formatMeasureValue } from "@/lib/format";
import { useCompany } from "@/components/company-context";

/** Written out in full so Tailwind finds each class. */
const COLUMNS: Record<number, string> = { 1: "sm:grid-cols-1", 2: "sm:grid-cols-2", 3: "sm:grid-cols-3" };

/**
 * PRD 5.2: one tile for each active or proposed goal. A tile shows the measure, the value now against the target, the
 * end day, the latest reading with its day and the goal's hypothesis. The tile does not judge the goal. A proposed goal
 * links to the request that waits for the person.
 */
export function GoalTiles({ goals, measures }: { goals: readonly ProgressGoal[]; measures: ReadonlyMap<string, { name: string; unit: MeasureUnit; currency?: string | null }> }) {
  const company = useCompany();
  const t = useTranslations("outcome.goals");
  if (goals.length === 0) return <p className="text-[12px] text-muted-foreground">{t("none")}</p>;
  return (
    <div className={cn("grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border", COLUMNS[Math.min(goals.length, 3)])}>
      {goals.map((goal) => {
        const measure = measures.get(goal.measureKey);
        const unit = measure?.unit ?? "count";
        const current = goal.current;
        const latest = goal.latestReading;
        return (
          <div key={goal.id} data-testid="goal-tile" className="flex flex-col gap-1 bg-card p-3">
            <div className="truncate text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{measure?.name ?? goal.measureKey}</div>
            <div className="text-[18px] font-semibold tabular-nums text-foreground">{t("progress", { current: current === null ? "—" : formatMeasureValue(current, unit, measure?.currency), target: formatMeasureValue(goal.target, unit, measure?.currency) })}</div>
            <div className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
              {current === null && <span>{t("baseline", { value: formatMeasureValue(goal.startValue, unit, measure?.currency) })}</span>}
            {goal.status === "proposed" ? (
                goal.request ? (
                  <Link href={`/c/${company.slug}/tasks/${goal.request.taskIdentifier}`} className="font-medium text-warning-text hover:underline">
                    {t("waits")}
                  </Link>
                ) : (
                  <span className="font-medium text-warning-text">{t("waits")}</span>
                )
              ) : null}
              <span className="text-muted-foreground">{t("ends", { day: formatCalendarDay(goal.endOn) })}</span>
              {goal.status === "active" ? (
                <span data-testid="goal-latest-reading" className="text-muted-foreground">
                  {latest ? t(latest.early ? "latestEarlyReading" : "latestReading", { value: formatMeasureValue(latest.value, unit, measure?.currency), day: formatDay(latest.readAt) }) : t("noReading")}
                </span>
              ) : null}
            </div>
            {goal.hypothesisTitle ? <p className="truncate text-[12px] text-muted-foreground">{t("hypothesis", { title: goal.hypothesisTitle })}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

"use client";

import { useTranslations } from "next-intl";
import type { MeasureUnit, ProgressGoal } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { formatCalendarDay, formatMeasureValue } from "@/lib/format";
import { useCompany } from "@/components/company-context";

/** Written out in full so Tailwind finds each class. */
const COLUMNS: Record<number, string> = { 1: "sm:grid-cols-1", 2: "sm:grid-cols-2", 3: "sm:grid-cols-3" };
const STATUS_TONE: Record<string, string> = { "on-pace": "text-success-text", behind: "text-warning-text", "far-behind": "text-danger-text", "no-data": "text-muted-foreground" };

/**
 * PRD 5.2: one tile for each active or proposed goal. A tile shows the measure, the value now against the target, the
 * end day, the pace in words and the goal's hypothesis. A proposed goal links to the request that waits for the person.
 */
export function GoalTiles({ goals, measures }: { goals: readonly ProgressGoal[]; measures: ReadonlyMap<string, { name: string; unit: MeasureUnit }> }) {
  const company = useCompany();
  const t = useTranslations("outcome.goals");
  if (goals.length === 0) return <p className="text-[12px] text-muted-foreground">{t("none")}</p>;
  return (
    <div className={cn("grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border", COLUMNS[Math.min(goals.length, 3)])}>
      {goals.map((goal) => {
        const measure = measures.get(goal.measureKey);
        const unit = measure?.unit ?? "count";
        const current = goal.pace?.current ?? goal.startValue;
        return (
          <div key={goal.id} data-testid="goal-tile" className="flex flex-col gap-1 bg-card p-3">
            <div className="truncate text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{measure?.name ?? goal.measureKey}</div>
            <div className="text-[18px] font-semibold tabular-nums text-foreground">{t("progress", { current: formatMeasureValue(current, unit), target: formatMeasureValue(goal.target, unit) })}</div>
            <div className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
              {goal.status === "proposed" ? (
                goal.request ? (
                  <Link href={`/c/${company.slug}/tasks/${goal.request.taskIdentifier}`} className="font-medium text-warning-text hover:underline">
                    {t("waits")}
                  </Link>
                ) : (
                  <span className="font-medium text-warning-text">{t("waits")}</span>
                )
              ) : goal.pace ? (
                <span data-testid="goal-status" className={cn("font-medium", STATUS_TONE[goal.pace.status])}>
                  {t(`status.${goal.pace.status}`)}
                </span>
              ) : null}
              <span className="text-muted-foreground">{t("ends", { day: formatCalendarDay(goal.endOn) })}</span>
            </div>
            {goal.hypothesisTitle ? <p className="truncate text-[12px] text-muted-foreground">{t("hypothesis", { title: goal.hypothesisTitle })}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

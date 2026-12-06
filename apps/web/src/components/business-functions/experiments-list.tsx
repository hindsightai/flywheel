"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction, ExperimentRead } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { useExperiments } from "@/lib/api/experiments";
import { formatCalendarDay } from "@/lib/format";
import { useCompany } from "@/components/company-context";

/** The calendar day of an instant. `updatedAt` is UTC, as the server reads a test's day. */
const dayOf = (iso: string): string => iso.slice(0, 10);

/**
 * The tests of one function, under its numbers.
 *
 * Each test shows its question, its two values with the median and the sample size of each, and one line that says
 * when it is read or what the team decided. A kept test names the value that won. The list draws nothing for a function that does not test, and nothing
 * for a function with no test. A decided test shows its result in the team's words.
 */
export function ExperimentsList({ fn, omitLinked = false }: { fn: BusinessFunction; omitLinked?: boolean }) {
  const company = useCompany();
  const tests = fn.traits.hasArms === true;
  const experiments = useExperiments(company.id, fn.id, tests);
  const items = tests ? (experiments.data?.items ?? []).filter(item => !omitLinked || !item.hypothesisId) : [];
  return <ExperimentResults items={items} />;
}

export function ExperimentResults({ items }: { items: readonly ExperimentRead[] }) {
  const t = useTranslations("businessFunction.experiments");
  if (items.length === 0) return null;

  const closing = (item: ExperimentRead): string => {
    if (item.status === "running") return t("readOn", { date: formatCalendarDay(item.reviewOn) });
    const date = formatCalendarDay(dayOf(item.updatedAt));
    return item.status === "kept" ? t("keptOn", { date, value: item.keptValue ?? "" }) : t("droppedOn", { date });
  };

  return (
    <section className="flex flex-col gap-3" data-testid="experiments">
      <h3 className="text-[15px] font-semibold text-foreground">{t("heading")}</h3>
      <ul className="flex flex-col gap-px overflow-hidden rounded-lg border border-border bg-border">
        {items.map((item) => (
          <li key={item.id} className="flex flex-col gap-2 bg-card p-3" data-testid="experiment">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 text-[13px] font-medium text-foreground">{item.question}</p>
              <Badge variant={item.status === "running" ? "outline" : "neutral"}>{t(item.status)}</Badge>
            </div>
            <dl className="grid gap-2 sm:grid-cols-2">
              {item.readout.map((side) => (
                <div key={side.value} data-testid="experiment-value">
                  <dt className="truncate text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{side.value}</dt>
                  <dd className="mt-0.5 text-[12.5px] tabular-nums text-foreground">{side.median === null ? t("noReading") : t("value", { median: side.median, count: side.sampleSize })}</dd>
                </div>
              ))}
            </dl>
            <p className="text-[11px] text-muted-foreground">{closing(item)}</p>
            {item.status !== "running" && item.result ? <p className="text-[12px] text-muted-foreground">{item.result}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

"use client";

import { useQueries } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { BusinessFunction, MeasureUnit } from "@hindsight-os/shared";
import { SectionLabel, Skeleton } from "@hindsight-os/ui";
import { progressQuery } from "@/lib/api/business-functions";
import { useCompany } from "@/components/company-context";
import { GoalTiles } from "@/components/teams/goal-tiles";
import { HypothesesList } from "@/components/teams/hypotheses-list";
import { NorthStarTile } from "@/components/teams/north-star-tile";

/**
 * PRD 5.2: what each function of the team works toward. For each function: the north star, the active and proposed
 * goals, and the hypotheses. The values come from the function's progress, which the chart under it reads too.
 */
export function TeamOutcome({ functions, settingsHref, numbersOnly = false }: { functions: readonly BusinessFunction[]; settingsHref: string; numbersOnly?: boolean }) {
  const company = useCompany();
  const t = useTranslations("outcome");
  const progress = useQueries({ queries: functions.map((fn) => progressQuery(company.id, fn.id)) });
  if (functions.length === 0) return null;
  const several = functions.length > 1;
  return (
    <section data-testid="team-outcome" aria-label={t("northStar.title")} className="flex min-w-0 flex-col gap-6">
      {functions.map((fn, index) => {
        const query = progress[index];
        if (!query?.data) return query?.isPending ? <Skeleton key={fn.id} className="h-24 w-full rounded-lg" /> : null;
        const measures = new Map<string, { name: string; unit: MeasureUnit }>(query.data.measures.map((measure) => [measure.key, { name: measure.name, unit: measure.unit }]));
        const { northStar, goals, hypotheses } = query.data;
        return (
          <div key={fn.id} className="flex min-w-0 flex-col gap-3">
            {several ? <h3 className="text-[13px] font-medium text-foreground">{fn.name}</h3> : null}
            <NorthStarTile northStar={northStar} measure={northStar ? (measures.get(northStar.measureKey) ?? null) : null} setHref={settingsHref} />
            {northStar || goals.length > 0 ? (
              <div className="flex flex-col gap-2">
                <SectionLabel>{t("goals.title")}</SectionLabel>
                <GoalTiles goals={goals} measures={measures} />
              </div>
            ) : null}
            {numbersOnly ? null : (
              <div className="flex flex-col gap-2">
                <SectionLabel>{t("hypotheses.title")}</SectionLabel>
                <HypothesesList hypotheses={hypotheses} />
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** The hypotheses of one function, as the function page lists them. */
export function FunctionHypotheses({ fn }: { fn: BusinessFunction }) {
  const company = useCompany();
  const t = useTranslations("outcome");
  const [progress] = useQueries({ queries: [progressQuery(company.id, fn.id)] });
  if (!progress?.data) return progress?.isPending ? <Skeleton className="h-24 w-full rounded-lg" /> : null;
  return (
    <section data-testid="function-hypotheses" className="flex flex-col gap-2">
      <SectionLabel>{t("hypotheses.title")}</SectionLabel>
      <HypothesesList hypotheses={progress.data.hypotheses} />
    </section>
  );
}

"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction } from "@hindsight-os/shared";
import { SectionLabel } from "@hindsight-os/ui";
import { PlanBlock } from "@/components/business-functions/plan";

/**
 * The plan of each business function of a team, on the team's settings page: UX spec section 5.9 block 2.
 *
 * One block per function: the summary, whether the person accepted it, the last revision and a link to the plan
 * page. The plan page holds the sections and the history, so this block holds no second copy.
 */
export function TeamPlans({ functions }: { functions: readonly BusinessFunction[] }) {
  const t = useTranslations("plan");
  if (functions.length === 0) return null;
  return (
    <section id="plan" className="flex scroll-mt-4 flex-col gap-3" data-testid="team-plans">
      <SectionLabel>{t("title")}</SectionLabel>
      <p className="-mt-1 text-[12px] text-muted-foreground">{t("settingsNote")}</p>
      {functions.map((fn) => (
        <div key={fn.id} className="flex flex-col gap-2">
          {functions.length > 1 ? <h3 className="text-[13px] font-semibold text-foreground">{fn.name}</h3> : null}
          <PlanBlock fn={fn} label={false} />
        </div>
      ))}
    </section>
  );
}

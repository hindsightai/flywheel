"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useSolution } from "@/lib/api/solutions";
import { usePlatform } from "@/lib/team-work";
import { useCompany } from "@/components/company-context";
import { PlanLine } from "@/components/business-functions/plan";
import { rateLine } from "@/components/catalog/solution-lines";
import { functionHref } from "@/components/nav-items";
import { KpiTiles } from "@/components/teams/kpi-tiles";

/**
 * What a function promises, in one line: four slots a day, ten a week, or an answer within an hour.
 *
 * One shape with a kind, so one component reads all three. The fields a kind does not use are null, and a
 * function that promises nothing renders the fallback rather than an empty line.
 */
export function CommitmentLine({ fn }: { fn: BusinessFunction }) {
  const t = useTranslations("businessFunction");
  const promise = fn.commitment;
  if (!promises(fn) || !promise) return null;
  if (promise.kind === "clock_slot") return <>{t("slotsADay", { count: promise.times.length, times: promise.times.join(", ") })}</>;
  if (promise.kind === "rate") return <>{rateLine(t, promise.count!, promise.periodMinutes!)}</>;
  return <>{t("windowPromise", { minutes: promise.withinMinutes! })}</>;
}

/** True when the function makes a promise a sentence can name. A screen shows no promise block without one. */
export function promises(fn: BusinessFunction): boolean {
  const promise = fn.commitment;
  if (!promise) return false;
  if (promise.kind === "clock_slot") return true;
  if (promise.kind === "rate") return promise.count !== null && promise.periodMinutes !== null;
  if (promise.kind === "response_window") return promise.withinMinutes !== null;
  return false;
}

/** The deliverable types a function produces, named. Empty for a function that produces nothing. */
export const deliverableLabels = (fn: BusinessFunction): string[] => fn.deliverableTypes.filter((type) => type.isDeliverable).map((type) => type.label);

/**
 * One business function, as the team dashboard draws it.
 *
 * Four of these side by side, each with its own numbers, its own kind of deliverable and its own approver, is
 * what makes the model legible. So every line on the card comes from the function rather than from the team.
 */
export function FunctionCard({ slug, fn, published, waitingCount, approver }: { slug: string; fn: BusinessFunction; published: number; waitingCount: number; approver: string }) {
  const t = useTranslations("businessFunction");
  const solution = useSolution(fn.solutionKey);
  const company = useCompany();
  const platform = usePlatform(company.id, fn);
  const deliverables = deliverableLabels(fn);

  return (
    <article data-testid="function-card" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {platform ? (
            <Badge variant="outline" data-testid="platform-chip">
              {platform}
            </Badge>
          ) : null}
          <h3 className="mt-2 truncate text-[15px] font-semibold text-foreground">
            <Link href={functionHref(slug, fn.slug)} className="hover:underline">
              {fn.name}
            </Link>
          </h3>
          <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
            {deliverables.join(", ")}
            {promises(fn) ? (
              <>
                {deliverables.length > 0 ? " · " : null}
                <CommitmentLine fn={fn} />
              </>
            ) : null}
          </p>
        </div>
        <div className="shrink-0 text-right">
          {fn.status === "paused" ? <Badge variant="neutral">{t("paused")}</Badge> : null}
          {fn.status === "setting_up" ? <Badge variant="warning">{t("settingUp")}</Badge> : null}
          {fn.status === "running" && waitingCount > 0 ? <Badge variant="warning">{t("waitForYou", { count: waitingCount })}</Badge> : null}
        </div>
      </div>

      {/* Task 9.5: the plan in one line, with a link to it. */}
      <PlanLine fn={fn} />

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-border pt-3 text-[12px]">
        <dt className="text-muted-foreground">{t("deliverable")}</dt>
        <dd className="min-w-0 truncate text-foreground">{deliverables.length > 0 ? deliverables.join(", ") : t("noDeliverable")}</dd>
        <dt className="text-muted-foreground">{t("approves")}</dt>
        <dd className="min-w-0 truncate text-foreground">{approver}</dd>
      </dl>

      {/* This function's own numbers. Four cards side by side keep four rows of tiles, and nothing adds them. Task 9: only the numbers that have a reading. */}
      <KpiTiles functionId={fn.id} published={published} onlyRead />

      <p className="text-[12px] text-muted-foreground">{t("publishedCount", { count: published })}</p>
      {published === 0 && solution.data?.firstOutputWithin ? <p className="text-[12px] text-muted-foreground">{t("firstOutput", { when: solution.data.firstOutputWithin })}</p> : null}
    </article>
  );
}

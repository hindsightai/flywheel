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
 *
 * The guide of 2026-11-02 orders it: the name and status, the plan in a box, how many deliverables are out of
 * all the function filed, then the deliverable, the approver and the link to the function.
 */
export function FunctionCard({ slug, fn, published, filed, waitingCount, approver }: { slug: string; fn: BusinessFunction; published: number; filed: number; waitingCount: number; approver: string }) {
  const t = useTranslations("businessFunction");
  const solution = useSolution(fn.solutionKey);
  const company = useCompany();
  const platform = usePlatform(company.id, fn);
  const deliverables = deliverableLabels(fn);

  return (
    <article data-testid="function-card" className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("cardEyebrow")}</span>
            {platform ? (
              <Badge variant="outline" data-testid="platform-chip">
                {platform}
              </Badge>
            ) : null}
          </div>
          <h3 className="mt-1 truncate text-[18px] font-semibold text-foreground">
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
          {fn.status === "running" && waitingCount === 0 ? (
            <Badge variant="success">
              <span className="mr-1 inline-block size-1.5 rounded-full bg-current" aria-hidden />
              {t("running")}
            </Badge>
          ) : null}
        </div>
      </div>

      {/* Task 9.5: the plan in one line, with a link to it. */}
      <div className="rounded-lg bg-muted/60 px-3 py-2.5">
        <PlanLine fn={fn} />
      </div>

      {/* How many deliverables went out of all the function started. No bar before the function starts one. */}
      {filed > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div className="text-right text-[12px] font-medium text-foreground">{t("delivered", { done: published, total: filed })}</div>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={filed} aria-valuenow={published} aria-label={t("delivered", { done: published, total: filed })} className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (published / filed) * 100)}%` }} />
          </div>
        </div>
      ) : null}

      {/* This function's own numbers. Four cards side by side keep four rows of tiles, and nothing adds them. Task 9: only the numbers that have a reading. */}
      <KpiTiles functionId={fn.id} published={published} onlyRead />

      {published === 0 && solution.data?.firstOutputWithin ? <p className="text-[12px] text-muted-foreground">{t("firstOutput", { when: solution.data.firstOutputWithin })}</p> : null}

      <div className="mt-auto flex flex-wrap items-end justify-between gap-3 border-t border-border pt-4 text-[12px]">
        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          <div className="min-w-0">
            <dt className="text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("deliverable")}</dt>
            <dd className="mt-0.5 truncate font-medium text-foreground">{deliverables.length > 0 ? deliverables.join(", ") : t("noDeliverable")}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{t("approves")}</dt>
            <dd className="mt-0.5 truncate font-medium text-foreground">{approver}</dd>
          </div>
        </dl>
        <Link href={functionHref(slug, fn.slug)} className="shrink-0 font-medium text-primary hover:underline">
          {t("viewFunction")}
        </Link>
      </div>
    </article>
  );
}

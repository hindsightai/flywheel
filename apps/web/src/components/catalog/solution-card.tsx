"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction, SolutionSummary } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useSolution } from "@/lib/api/solutions";
import { functionHref } from "@/components/nav-items";
import { cadenceLine, deliverableLabels, reportNames } from "@/components/catalog/solution-lines";

/** Where one entry of the catalog opens. */
/** The catalog is a page of its own, so a solution is addressed without an organization in the path. */
export const solutionHref = (key: string): string => `/catalog/${key}`;

/**
 * One card in the catalog.
 *
 * The list route carries the name, the one line and the agent count. The numbers, the stages, the cadence and
 * the deliverable are in the solution itself, so the card reads it. The answer never changes, so one read
 * serves the card and the detail view the person opens next.
 *
 * `running` is the business function this company already made from the solution. The server refuses a second
 * pick of it, so the card names that function and links to it instead of offering the pick.
 */
export function SolutionCard({ summary, running, organizationSlug }: { summary: SolutionSummary; running: BusinessFunction | null; organizationSlug: string | null }) {
  const t = useTranslations("catalog");
  const solution = useSolution(summary.key).data;
  const numbers = solution ? reportNames(solution) : [];
  const stages = solution ? solution.steps.map((step) => step.name) : [];
  const facts = [solution ? cadenceLine(t, solution.promises) : null, t("agents", { count: summary.roleCount }), ...(solution ? deliverableLabels(solution) : [])].filter(
    (part): part is string => part !== null,
  );

  return (
    <article data-testid="solution-card" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 text-[15px] font-semibold text-foreground">
          <Link href={solutionHref(summary.key)} className="hover:underline">
            {summary.name}
          </Link>
        </h3>
        {running ? <Badge variant="neutral">{t("running")}</Badge> : null}
      </div>

      <p className="text-[13px] leading-[19px] text-muted-foreground">{summary.oneLine}</p>

      {stages.length > 0 ? (
        <div>
          <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t("stages")}</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {stages.map((stage) => (
              <Badge key={stage} variant="outline">
                {stage}
              </Badge>
            ))}
          </div>
        </div>
      ) : null}

      <div className="mt-auto flex flex-col gap-1 border-t border-border pt-3 text-[12px]">
        {/* The names of the numbers and no value: no function runs this solution yet, so nothing has read one. */}
        <p className="text-muted-foreground">
          {numbers.length === 0 ? (
            t("reportsNothing")
          ) : (
            <>
              {t("optimizesFor")} <span className="text-foreground">{numbers.join(", ")}</span>
            </>
          )}
        </p>
        {numbers.length === 0 ? null : <p className="text-muted-foreground">{t("noNumbersYet")}</p>}
        {facts.length > 0 ? <p className="text-muted-foreground">{facts.join(" · ")}</p> : null}
      </div>

      {running ? (
        <p className="text-[12px] text-muted-foreground">
          {t("alreadyRunning", { name: running.name })}{" "}
          <Link href={functionHref(organizationSlug ?? "", running.slug)} className="text-primary hover:underline">
            {t("openFunction", { name: running.name })}
          </Link>
        </p>
      ) : null}
    </article>
  );
}

"use client";

import { useTranslations } from "next-intl";
import { ProjectStatus } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import type { ObjectiveStructure } from "@/lib/api/structure";
import { formatDate } from "@/lib/format";
import { GoalStatusBadge } from "@/components/goal-status-badge";

/** One figure in the header's row: a small-caps label, the number, and the line that says what the number is made of. */
function Count({ id, label, value, sub }: { id: string; label: string; value: number; sub?: string | undefined }) {
  return (
    <div data-testid={`count-${id}`} className="min-w-0">
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-[17px] font-semibold leading-[22px] tabular-nums text-foreground">{value}</div>
      {sub ? <div className="mt-0.5 text-[11px] leading-[15px] text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

/**
 * P10c §8.1 part 1. The short answer to the question the page exists for: the Boss's objective in his own words,
 * what the Chief did with those words and the note she owes him for it, the date it is for, and the size of the
 * plan underneath.
 *
 * Nothing here is drawn from a value that is not set. A goal with no target date shows no horizon rather than a
 * dash, and a goal the Chief never decided on shows no decision badge — the badge is her claim, and a default
 * would be putting words in her mouth.
 */
export function ObjectiveHeader({ structure }: { structure: ObjectiveStructure }) {
  const t = useTranslations("goals.objective");
  const { objective, decision, counts } = structure;
  const guesses = counts.keyResults - counts.keyResultsOnFindings;
  const projects = ProjectStatus.options.reduce((sum, status) => sum + counts.projectsByStatus[status], 0);
  const projectSplit = ProjectStatus.options.filter((status) => counts.projectsByStatus[status] > 0).map((status) => t(`projectStatus.${status}`, { count: counts.projectsByStatus[status] }));

  return (
    <section data-testid="objective-header" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[21px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t("eyebrow")}</span>
        <GoalStatusBadge status={objective.status} />
        {decision ? (
          <Badge variant="outline" data-testid="objective-decision" data-decision={decision.decision} title={t(`decisionMeans.${decision.decision}`)}>
            {t(`decision.${decision.decision}`)}
          </Badge>
        ) : null}
        {objective.targetDate ? (
          <Badge variant="neutral" data-testid="objective-horizon">
            {t("horizon", { date: formatDate(objective.targetDate) })}
          </Badge>
        ) : null}
      </div>
      <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{objective.title}</h1>
      {decision?.note ? (
        <p data-testid="objective-decision-note" className="max-w-[72ch] border-l-2 border-border pl-3 text-[13px] leading-[19px] text-muted-foreground">
          {decision.note}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-x-8 gap-y-4 border-t border-border/60 pt-3">
        <Count id="subObjectives" label={t("stat.subObjectives")} value={counts.subObjectives} />
        <Count id="keyResults" label={t("stat.keyResults")} value={counts.keyResults} sub={t("basisSplit", { facts: counts.keyResultsOnFindings, guesses })} />
        <Count id="projects" label={t("stat.projects")} value={projects} {...(projectSplit.length > 0 ? { sub: projectSplit.join(" · ") } : {})} />
        <Count id="openWithBoss" label={t("stat.openWithBoss")} value={counts.openWithBoss} />
      </div>
    </section>
  );
}

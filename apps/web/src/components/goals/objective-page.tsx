"use client";

import { Target } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, SectionLabel } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { isApiError } from "@/lib/api/client";
import { useGoalBySlug } from "@/lib/api/goals";
import { useObjectiveStructure, type ObjectiveStructure } from "@/lib/api/structure";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { KeyResultRow } from "@/components/goals/key-result-row";
import { ObjectiveHeader } from "@/components/goals/objective-header";
import { ObjectiveNode } from "@/components/goals/objective-node";
import { ObjectivePanel } from "@/components/goals/objective-panel";
import { ProjectRow } from "@/components/goals/project-row";
import { PageSkeleton } from "@/components/page-skeleton";

/**
 * P10c R33; spec §8.1. The objective page, and the only page that renders an objective.
 *
 * It answers one question — how will this company achieve this objective — and it answers it without a click. The
 * parts, top to bottom: the objective and the size of the plan; the work that serves the objective itself; one
 * section per sub-objective with its numbers and its work; and a rail holding what is waiting for the Boss, what
 * is moving now, and the box he answers the Chief in.
 *
 * Two reads, not one: the route carries the goal's slug and the structure endpoint is addressed by its id (§7.2),
 * so the slug is resolved first and the structure is asked for second. The alternative — a slug on the structure
 * route — would make the aggregate the only goal route that does not take an id.
 */
export function ObjectivePage({ goalSlug }: { goalSlug: string }) {
  const company = useCompany();
  const t = useTranslations("goals.objective");
  const tn = useTranslations("nav");
  const goal = useGoalBySlug(company.id, goalSlug);
  const structure = useObjectiveStructure(company.id, goal.data?.id ?? null);

  if (isApiError(goal.error, "not_found")) {
    return (
      <PageContainer>
        <PageHeader title={tn("goals")} />
        <EmptyState
          icon={Target}
          title={t("notFound")}
          description={t("notFoundHint", { slug: goalSlug })}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/goals`}>{t("backToObjectives")}</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  if (goal.error || structure.error) {
    const failed = goal.error ? goal : structure;
    return (
      <PageContainer>
        <PageHeader title={tn("goals")} titleHref={`/c/${company.slug}/goals`} />
        <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />
      </PageContainer>
    );
  }
  if (!structure.data) return <PageSkeleton />;

  return <ObjectivePageContent structure={structure.data} companyId={company.id} slug={company.slug} />;
}

function ObjectivePageContent({ structure, companyId, slug }: { structure: ObjectiveStructure; companyId: string; slug: string }) {
  const t = useTranslations("goals.objective");
  const tk = useTranslations("goals.keyResults");
  const tn = useTranslations("nav");

  return (
    <PageContainer>
      <PageHeader title={tn("goals")} titleHref={`/c/${slug}/goals`} crumbs={[{ label: structure.objective.title }]} />
      <ObjectiveHeader companyId={companyId} structure={structure} />

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-8">
          {/*
            The objective's own numbers, first, because they are the objective.

            The page counted them in the header and never showed them. "Make the guide legal and reusable" read
            "Numbers 2, 1 on facts, 1 on guesses or your own words" and then drew sub-objectives, work, and an
            empty state. Both of its numbers were missing from the page named after them. A number hangs off a
            leaf, and an objective with no children is a leaf, so every one-level objective lost all of its.
          */}
          {structure.objective.keyResults.length > 0 ? (
            <section data-testid="objective-own-key-results" aria-labelledby="objective-own-numbers-heading" className="flex flex-col gap-3">
              <SectionLabel id="objective-own-numbers-heading" count={structure.objective.keyResults.length}>
                {tk("heading")}
              </SectionLabel>
              <ul className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
                {structure.objective.keyResults.map((kr) => (
                  <KeyResultRow key={kr.id} kr={kr} companyId={companyId} />
                ))}
              </ul>
            </section>
          ) : null}

          {/*
            R28: the projects that serve the objective itself and carry no number. They go first because they are
            the ones that answer a question before it costs a season — and because under a sub-objective they have
            nowhere to live, which is how they vanished on the walk.
          */}
          {structure.objectiveProjects.length > 0 ? (
            <section data-testid="objective-own-projects" aria-labelledby="objective-own-projects-heading" className="flex flex-col gap-3">
              <SectionLabel id="objective-own-projects-heading" count={structure.objectiveProjects.length}>
                {t("ownWork")}
              </SectionLabel>
              <p className="max-w-[78ch] text-[13px] leading-[19px] text-muted-foreground">{t("ownWorkHint")}</p>
              <ul className="flex flex-col gap-2">
                {structure.objectiveProjects.map((project) => (
                  <ProjectRow key={project.id} project={project} slug={slug} />
                ))}
              </ul>
            </section>
          ) : null}

          {structure.nodes.length === 0 ? (
            <EmptyState icon={Target} title={t("noNodes")} description={t("noNodesHint")} />
          ) : (
            structure.nodes.map((node) => <ObjectiveNode key={node.goal.id} node={node} companyId={companyId} slug={slug} />)
          )}
        </div>

        <ObjectivePanel companyId={companyId} slug={slug} openWithBoss={structure.openWithBoss} inFlight={structure.inFlight} />
      </div>
    </PageContainer>
  );
}

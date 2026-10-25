"use client";

import { useTranslations } from "next-intl";
import { Badge, SectionLabel } from "@hindsight-os/ui";
import type { StructureNode } from "@/lib/api/structure";
import { formatDate } from "@/lib/format";
import { GoalStatusBadge } from "@/components/goal-status-badge";
import { KeyResultRow } from "@/components/goals/key-result-row";
import { ProjectRow } from "@/components/goals/project-row";

/**
 * P10c §8.1 part 4. One sub-objective: its title, the sentence that says why it is on the tree, the numbers that
 * prove it, and the work pointed at it.
 *
 * The numbers and the work are together on purpose. The question the Boss could not answer on the walk was not
 * "what are the numbers" — the board told him that — it was "and what is anybody doing about this one". A section
 * that shows a number with nothing under it says so by being visibly empty, which is the point.
 */
export function ObjectiveNode({ node, companyId, slug }: { node: StructureNode; companyId: string; slug: string }) {
  const t = useTranslations("goals.objective");
  const tk = useTranslations("goals.keyResults");
  const headingId = `objective-node-${node.goal.id}`;

  return (
    <section data-testid="objective-node" aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={headingId} className="min-w-0 text-[15px] font-semibold leading-[20px] tracking-[-0.01em] text-foreground">
            {node.goal.title}
          </h2>
          <GoalStatusBadge status={node.goal.status} />
          {node.goal.targetDate ? <Badge variant="neutral">{t("by", { date: formatDate(node.goal.targetDate) })}</Badge> : null}
          {node.goal.ownerName ? <span className="text-[12px] text-muted-foreground">{node.goal.ownerName}</span> : null}
        </div>
        {/* A sub-objective's description is its `why`, as plain text — the one sentence saying why it is on the tree. */}
        {node.goal.description ? <p className="max-w-[78ch] text-[13px] leading-[19px] text-muted-foreground">{node.goal.description}</p> : null}
      </div>

      <SectionLabel as="h3" count={node.keyResults.length}>
        {tk("heading")}
      </SectionLabel>
      {node.keyResults.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{tk("none")}</p>
      ) : (
        <ul className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
          {node.keyResults.map((kr) => (
            <KeyResultRow key={kr.id} kr={kr} companyId={companyId} />
          ))}
        </ul>
      )}

      <SectionLabel as="h3" count={node.projects.length}>
        {t("work")}
      </SectionLabel>
      {node.projects.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("noWork")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {node.projects.map((project) => (
            <ProjectRow key={project.id} project={project} slug={slug} />
          ))}
        </ul>
      )}
    </section>
  );
}

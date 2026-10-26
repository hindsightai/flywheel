"use client";

import { useTranslations } from "next-intl";
import type { Goal, Project } from "@hindsight-os/shared";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { formatDate } from "@/lib/format";
import { ActorChip } from "@/components/actor-chip";
import { ProjectStatusBadge } from "@/components/project-status-badge";

export function ProjectsTable({ projects, goals, goalsPending = false, slug, companyId }: { projects: Project[]; goals: Goal[]; goalsPending?: boolean | undefined; slug: string; companyId: string }) {
  const t = useTranslations("projects");
  const goalById = new Map(goals.map((goal) => [goal.id, goal]));
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-28">{t("columns.key")}</TableHead>
          <TableHead>{t("columns.name")}</TableHead>
          <TableHead>{t("columns.status")}</TableHead>
          <TableHead>{t("columns.goal")}</TableHead>
          <TableHead>{t("columns.lead")}</TableHead>
          <TableHead className="text-right">{t("columns.targetDate")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {projects.map((project) => {
          const href = `/c/${slug}/projects/${project.id}`;
          const goal = project.goalId ? goalById.get(project.goalId) : undefined;
          return (
            <TableRow key={project.id}>
              <TableCell>
                <Link href={href} className="font-mono text-[12px] font-medium text-foreground hover:underline">
                  {project.key}
                </Link>
              </TableCell>
              <TableCell>
                <Link href={href} className="text-[13px] font-medium text-foreground hover:underline">
                  {project.name}
                </Link>
              </TableCell>
              <TableCell>
                <ProjectStatusBadge status={project.status} />
              </TableCell>
              <TableCell className="text-[13px]">
                {goal ? (
                  <Link href={`/c/${slug}/goals/${goal.slug}`} className="text-primary hover:underline">
                    {goal.title}
                  </Link>
                ) : goalsPending ? (
                  <span className="text-muted-foreground">—</span>
                ) : (
                  <span className="text-muted-foreground">{t("noGoal")}</span>
                )}
              </TableCell>
              <TableCell>{project.lead ? <ActorChip actor={project.lead} companyId={companyId} slug={slug} /> : <span className="text-[13px] text-muted-foreground">{t("noLead")}</span>}</TableCell>
              <TableCell className="text-right text-[13px] tabular-nums text-muted-foreground">{project.targetDate ? formatDate(project.targetDate) : "—"}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

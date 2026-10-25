"use client";

import { useTranslations } from "next-intl";
import { TaskStatus } from "@hindsight-os/shared";
import { Badge, Identity } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import type { StructureProject } from "@/lib/api/structure";
import { formatDate } from "@/lib/format";
import { ProjectStatusBadge } from "@/components/project-status-badge";

/**
 * P10c §8.3. One project on the objective page: what it hands over, when it starts and ends, who is on it, and
 * how its tasks stand.
 *
 * This row is the phase's argument in one place. The Boss walked into four projects named after metrics, with no
 * dates, no deliverable and twenty-eight tasks between them, and could not tell which of them would ever finish.
 * So the row leads with the deliverable, and where a bound is missing it says it is missing — "No dates set",
 * "Nothing named as the deliverable yet" — rather than drawing an em dash, which looks like data and is not.
 */
export function ProjectRow({ project, slug }: { project: StructureProject; slug: string }) {
  const t = useTranslations("goals.objective");
  const ts = useTranslations("tasks.status");

  /** Only the dates that exist. A project with one bound says which one it has; a project with none says so. */
  const when = project.startDate
    ? project.targetDate
      ? t("dateRange", { start: formatDate(project.startDate), target: formatDate(project.targetDate) })
      : t("startsOn", { date: formatDate(project.startDate) })
    : project.targetDate
      ? t("dueOn", { date: formatDate(project.targetDate) })
      : t("noDates");

  // Only the statuses that have tasks in them: "0 triage" is noise in a row somebody has to scan.
  const counts = TaskStatus.options.filter((status) => project.tasksByStatus[status] > 0);

  return (
    <li data-testid="objective-project" className="flex flex-col gap-2 rounded-lg border border-border bg-card px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Link href={`/c/${slug}/projects/${project.id}`} className="min-w-0 truncate text-[13px] font-semibold text-foreground hover:underline">
          {project.name}
        </Link>
        <ProjectStatusBadge status={project.status} />
        <span className="ml-auto whitespace-nowrap text-[12px] tabular-nums text-muted-foreground">{when}</span>
      </div>
      <p className="text-[12px] leading-[17px] text-muted-foreground">
        {project.deliverable ? (
          <>
            <span className="font-medium text-foreground">{t("delivers")}</span> {project.deliverable}
          </>
        ) : (
          t("noDeliverable")
        )}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {project.agents.map((agent) => (
          <span key={agent.id} className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
            <Identity id={agent.id} name={agent.name} size="xs" />
            <span className="truncate">{agent.name}</span>
            {agent.temporary ? (
              <Badge variant="info" data-testid="project-temp" title={t("tempMeans")}>
                {t("temp")}
              </Badge>
            ) : null}
          </span>
        ))}
        <span className="ml-auto whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">
          {counts.length === 0 ? t("noTasks") : counts.map((status) => t("taskCount", { count: project.tasksByStatus[status], status: ts(status) })).join(" · ")}
        </span>
      </div>
    </li>
  );
}

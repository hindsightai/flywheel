"use client";

import { useState } from "react";
import { FolderKanban, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ProjectScheduleKind, ProjectStatus, type Project, type ProjectPatch } from "@hindsight-os/shared";
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { isApiError } from "@/lib/api/client";
import { useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { usePatchProject, useProject } from "@/lib/api/projects";
import { ActorSelect } from "@/components/actor-select";
import { PageContainer } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { BudgetSection } from "@/components/budgets/budget-section";
import { ContextPane, ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { DeliverableCard } from "@/components/projects/deliverable-card";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { MarkdownField } from "@/components/markdown-field";
import { PageSkeleton } from "@/components/page-skeleton";
import { ProjectStatusBadge } from "@/components/project-status-badge";
import { TaskListView } from "@/components/task-list-view";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";

const NONE = "none";

/** Spec §8 project page: the project's tasks and its goal, with editable fields in the context pane. */
export function ProjectPage({ projectId }: { projectId: string }) {
  const company = useCompany();
  const t = useTranslations("projects.page");
  const project = useProject(company.id, projectId);

  if (project.isPending) return <PageSkeleton />;
  if (isApiError(project.error, "not_found")) {
    return (
      <PageContainer>
        <EmptyState
          icon={FolderKanban}
          title={t("notFound")}
          description={t("notFoundHint")}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/projects`}>{t("backToProjects")}</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  if (project.error) {
    return (
      <PageContainer>
        <ErrorState error={project.error} onRetry={() => void project.refetch()} />
      </PageContainer>
    );
  }
  return <ProjectPageContent project={project.data} companyId={company.id} slug={company.slug} />;
}

function ProjectPageContent({ project, companyId, slug }: { project: Project; companyId: string; slug: string }) {
  const t = useTranslations("projects.page");
  const tp = useTranslations("projects");
  const ts = useTranslations("projects.status");
  const tk = useTranslations("projects.scheduleKind");
  const patch = usePatchProject(companyId, project.id);
  const agents = useAgents(companyId);
  const me = useMe();
  const goals = useGoals(companyId);
  const [createOpen, setCreateOpen] = useState(false);
  const goal = project.goalId ? goals.data?.find((candidate) => candidate.id === project.goalId) : undefined;
  const update = (changes: ProjectPatch) => patch.mutate(changes, { onSuccess: () => toast.success(t("updated")) });
  const disabled = patch.isPending ? { disabled: true } : {};

  return (
    <PageContainer>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
          <Link href={`/c/${slug}/projects`} className="hover:underline">
            {t("backToProjects")}
          </Link>
          <span aria-hidden>/</span>
          <span className="font-mono text-foreground">{project.key}</span>
          <ProjectStatusBadge status={project.status} />
        </div>
        <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{project.name}</h1>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <DeliverableCard
            project={project}
            slug={slug}
            companyId={companyId}
            isPending={patch.isPending}
            onSave={(next, done) =>
              patch.mutate(
                { deliverable: next },
                {
                  onSuccess: () => {
                    toast.success(t("deliverable.saved"));
                    done();
                  },
                },
              )
            }
            onAttach={(artifactId) => update({ deliverableArtifactId: artifactId })}
          />
          <MarkdownField
            id="project-summary-field"
            label={t("summary")}
            value={project.summary}
            emptyLabel={t("summaryEmpty")}
            isPending={patch.isPending}
            onSave={(next, done) =>
              patch.mutate(
                { summary: next },
                {
                  onSuccess: () => {
                    toast.success(t("summarySaved"));
                    done();
                  },
                },
              )
            }
          />
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("tasks")}</h2>
              <Button variant="gradient" size="sm" onClick={() => setCreateOpen(true)}>
                <Plus />
                {t("createTask")}
              </Button>
            </div>
            <TaskListView companyId={companyId} slug={slug} filters={{ projectId: project.id }} empty={{ title: t("noTasks"), description: t("noTasksHint", { key: project.key, n: project.nextTaskNumber }) }} />
          </section>
          <BudgetSection companyId={companyId} scopeKind="project" scopeId={project.id} />
        </div>

        <ContextPane label={t("properties")}>
          <ContextPaneSection title={t("properties")}>
            <PropertyRow label={t("status")}>
              <Select
                value={project.status}
                onValueChange={(value) => {
                  const parsed = ProjectStatus.safeParse(value);
                  if (parsed.success) update({ status: parsed.data });
                }}
                {...disabled}
              >
                <SelectTrigger aria-label={t("status")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ProjectStatus.options.map((status) => (
                    <SelectItem key={status} value={status}>
                      {ts(status)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </PropertyRow>
            <PropertyRow label={t("goal")}>
              <div className="flex flex-col gap-2">
                {goal ? (
                  <Link href={`/c/${slug}/goals/${goal.slug}`} className="font-medium text-primary hover:underline">
                    {goal.title}
                  </Link>
                ) : null}
                <Select value={project.goalId ?? NONE} onValueChange={(value) => update({ goalId: value === NONE ? null : value })} {...disabled}>
                  <SelectTrigger aria-label={t("goal")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{tp("noGoal")}</SelectItem>
                    {(goals.data ?? []).map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {candidate.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </PropertyRow>
            <PropertyRow label={t("lead")}>
              <ActorSelect ariaLabel={t("lead")} value={project.lead} onChange={(actor) => update({ lead: actor })} agents={agents.data ?? []} person={me.data?.user ?? null} noneLabel={tp("noLead")} disabled={patch.isPending} />
            </PropertyRow>
            <PropertyRow label={t("schedule")}>
              <Select
                value={project.scheduleKind}
                onValueChange={(value) => {
                  const parsed = ProjectScheduleKind.safeParse(value);
                  // Only the field he changed. His date is his, and the server keeps whatever pair he sends.
                  if (parsed.success) update({ scheduleKind: parsed.data });
                }}
                {...disabled}
              >
                <SelectTrigger aria-label={t("schedule")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ProjectScheduleKind.options.map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {tk(kind)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </PropertyRow>
            <PropertyRow label={t("startDate")}>
              <Input type="date" aria-label={t("startDate")} value={project.startDate ?? ""} onChange={(event) => update({ startDate: event.target.value || null })} disabled={patch.isPending} />
            </PropertyRow>
            <PropertyRow label={t("targetDate")}>
              <Input type="date" aria-label={t("targetDate")} value={project.targetDate ?? ""} onChange={(event) => update({ targetDate: event.target.value || null })} disabled={patch.isPending} />
            </PropertyRow>
          </ContextPaneSection>
        </ContextPane>
      </div>
      <NewTaskDialog open={createOpen} onOpenChange={setCreateOpen} companyId={companyId} defaults={{ projectId: project.id, goalId: project.goalId }} />
    </PageContainer>
  );
}

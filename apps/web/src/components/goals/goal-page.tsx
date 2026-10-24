"use client";

import { useState } from "react";
import { Ban, CircleCheck, ListChecks, Plus, RotateCcw, Target } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { TaskStatus, type GoalDetail, type GoalPatch, type GoalStatus, type KeyResult } from "@hindsight-os/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Badge,
  Button,
  buttonVariants,
  Input,
  SectionLabel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { isApiError } from "@/lib/api/client";
import { useGoalBySlug, useGoals, usePatchGoal } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { useProjects } from "@/lib/api/projects";
import { formatDate, formatKeyResultValue } from "@/lib/format";
import { ActorChip } from "@/components/actor-chip";
import { ActorSelect } from "@/components/actor-select";
import { PageContainer } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ContextPane, ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { GoalStatusBadge } from "@/components/goal-status-badge";
import { MarkdownField } from "@/components/markdown-field";
import { PageSkeleton } from "@/components/page-skeleton";
import { ProjectStatusBadge } from "@/components/project-status-badge";
import { PriorityBadge } from "@/components/task-status-badge";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";

const NONE = "none";

/**
 * Spec §8 goal page: stage tasks grouped by status (from GoalDetail), its documents, its projects, and status changes.
 * P10a-ui: the goal's key results, when it has any — this is where the OKR lives once the Chief has drafted it.
 */
export function GoalPage({ goalSlug }: { goalSlug: string }) {
  const company = useCompany();
  const t = useTranslations("goals.page");
  const goal = useGoalBySlug(company.id, goalSlug);

  if (goal.isPending) return <PageSkeleton />;
  if (isApiError(goal.error, "not_found")) {
    return (
      <PageContainer>
        <EmptyState
          icon={Target}
          title={t("notFound")}
          description={t("notFoundHint", { slug: goalSlug })}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/goals`}>{t("backToGoals")}</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  if (goal.error) {
    return (
      <PageContainer>
        <ErrorState error={goal.error} onRetry={() => void goal.refetch()} />
      </PageContainer>
    );
  }
  return <GoalPageContent goal={goal.data} companyId={company.id} slug={company.slug} />;
}

/**
 * The key results as the record: each metric with its current and target in its unit, its due date, and its owner,
 * read-only. A draft goal's are marked as a draft — the Chief and the Boss are still settling them on the home.
 */
function KeyResultsSection({ goal, companyId }: { goal: GoalDetail; companyId: string }) {
  const t = useTranslations("goals.keyResults");
  return (
    <section aria-labelledby="goal-key-results" data-testid="goal-key-results" className="flex flex-col gap-3">
      <SectionLabel id="goal-key-results" count={goal.keyResults.length} action={goal.status === "draft" ? <Badge variant="neutral">{t("draft")}</Badge> : undefined}>
        {t("heading")}
      </SectionLabel>
      <ul className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
        {goal.keyResults.map((kr) => (
          <KeyResultRow key={kr.id} kr={kr} companyId={companyId} />
        ))}
      </ul>
    </section>
  );
}

function KeyResultRow({ kr, companyId }: { kr: KeyResult; companyId: string }) {
  const t = useTranslations("goals.keyResults");
  return (
    <li data-testid="goal-key-result" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border/40 px-[21px] py-3 last:border-b-0">
      <span className="min-w-0 flex-1 basis-40 truncate text-[13px] font-medium text-foreground">{kr.metric}</span>
      <span className="text-[13px] tabular-nums text-foreground">{t("progress", { current: formatKeyResultValue(kr.current, kr.unit), target: formatKeyResultValue(kr.target, kr.unit) })}</span>
      <span className="text-[12px] tabular-nums text-muted-foreground">{t("due", { date: formatDate(kr.dueDate) })}</span>
      <span className="flex min-w-0 basis-36 justify-end">{kr.owner ? <ActorChip actor={kr.owner} companyId={companyId} /> : <span className="text-[13px] text-muted-foreground">{t("unowned")}</span>}</span>
    </li>
  );
}

function GoalPageContent({ goal, companyId, slug }: { goal: GoalDetail; companyId: string; slug: string }) {
  const t = useTranslations("goals.page");
  const tg = useTranslations("goals.status");
  const ts = useTranslations("tasks.status");
  const patch = usePatchGoal(companyId, goal.id);
  const agents = useAgents(companyId);
  const me = useMe();
  const goals = useGoals(companyId);
  const projects = useProjects(companyId);
  const [createOpen, setCreateOpen] = useState(false);
  const linkedProjects = (projects.data ?? []).filter((project) => project.goalId === goal.id);
  const groups = TaskStatus.options.map((status) => ({ status, tasks: goal.tasks[status] })).filter((group) => group.tasks.length > 0);
  const update = (changes: GoalPatch) => patch.mutate(changes, { onSuccess: () => toast.success(t("updated")) });
  const setStatus = (status: GoalStatus) => patch.mutate({ status }, { onSuccess: () => toast.success(t("statusChanged", { status: tg(status) })) });
  const busy = patch.isPending;

  return (
    <PageContainer>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
          <Link href={`/c/${slug}/goals`} className="hover:underline">
            {t("backToGoals")}
          </Link>
          <span aria-hidden>/</span>
          <span className="font-mono text-foreground">{goal.slug}</span>
          <GoalStatusBadge status={goal.status} />
          <div className="flex-1" />
          {goal.status === "active" ? (
            <>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setStatus("achieved")}>
                <CircleCheck />
                {t("achieve")}
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" size="sm" disabled={busy}>
                    <Ban />
                    {t("abandon")}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t("abandonHeading", { title: goal.title })}</AlertDialogTitle>
                    <AlertDialogDescription>{t("abandonDescription")}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                    <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => setStatus("abandoned")}>
                      {t("confirmAbandon")}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          ) : (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setStatus("active")}>
              <RotateCcw />
              {t("reactivate")}
            </Button>
          )}
        </div>
        <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{goal.title}</h1>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <MarkdownField
            id="goal-description-field"
            label={t("description")}
            value={goal.description}
            emptyLabel={t("descriptionEmpty")}
            isPending={busy}
            onSave={(next, done) =>
              patch.mutate(
                { description: next },
                {
                  onSuccess: () => {
                    toast.success(t("descriptionSaved"));
                    done();
                  },
                },
              )
            }
          />

          {goal.keyResults.length > 0 ? <KeyResultsSection goal={goal} companyId={companyId} /> : null}

          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("stages")}</h2>
              <Button variant="gradient" size="sm" onClick={() => setCreateOpen(true)}>
                <Plus />
                {t("createTask")}
              </Button>
            </div>
            {groups.length === 0 ? (
              <EmptyState icon={ListChecks} title={t("noTasks")} description={t("noTasksHint")} />
            ) : (
              groups.map((group) => (
                <section key={group.status} aria-labelledby={`stage-${group.status}`} className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
                  <div className="flex items-center gap-2 border-b border-border/60 bg-muted/40 px-[21px] py-2">
                    <h3 id={`stage-${group.status}`} className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
                      {ts(group.status)}
                    </h3>
                    <span className="text-[11px] tabular-nums text-muted-foreground">{group.tasks.length}</span>
                  </div>
                  <ul>
                    {group.tasks.map((task) => (
                      <li key={task.id} className="flex items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
                        <Link href={`/c/${slug}/tasks/${task.identifier}`} className="font-mono text-[12px] text-muted-foreground hover:underline">
                          {task.identifier}
                        </Link>
                        <Link href={`/c/${slug}/tasks/${task.identifier}`} className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground hover:underline">
                          {task.title}
                        </Link>
                        <PriorityBadge priority={task.priority} />
                        <ActorChip actor={task.assignee} companyId={companyId} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
          </section>

          <DocumentsPanel ownerKind="goal" ownerId={goal.id} heading={t("documents")} />

          <section className="flex flex-col gap-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("projects")}</h2>
            {linkedProjects.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t("noProjects")}</p>
            ) : (
              <ul className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
                {linkedProjects.map((project) => (
                  <li key={project.id} className="flex items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
                    <Link href={`/c/${slug}/projects/${project.id}`} className="flex min-w-0 flex-1 items-center gap-3 hover:underline">
                      <span className="font-mono text-[12px] text-muted-foreground">{project.key}</span>
                      <span className="truncate text-[13px] font-medium text-foreground">{project.name}</span>
                    </Link>
                    <ProjectStatusBadge status={project.status} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <ContextPane label={t("properties")}>
          <ContextPaneSection title={t("properties")}>
            <PropertyRow label={t("status")}>
              <GoalStatusBadge status={goal.status} />
            </PropertyRow>
            <PropertyRow label={t("owner")}>
              <ActorSelect ariaLabel={t("owner")} value={goal.owner} onChange={(actor) => update({ owner: actor })} agents={agents.data ?? []} person={me.data?.user ?? null} noneLabel={t("noOwner")} disabled={busy} />
            </PropertyRow>
            <PropertyRow label={t("parent")}>
              <Select value={goal.parentGoalId ?? NONE} onValueChange={(value) => update({ parentGoalId: value === NONE ? null : value })} {...(busy ? { disabled: true } : {})}>
                <SelectTrigger aria-label={t("parent")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("noParent")}</SelectItem>
                  {(goals.data ?? [])
                    .filter((candidate) => candidate.id !== goal.id)
                    .map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {candidate.title}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </PropertyRow>
            <PropertyRow label={t("targetDate")}>
              <Input type="date" aria-label={t("targetDate")} value={goal.targetDate ?? ""} onChange={(event) => update({ targetDate: event.target.value || null })} disabled={busy} />
            </PropertyRow>
          </ContextPaneSection>
        </ContextPane>
      </div>
      <NewTaskDialog open={createOpen} onOpenChange={setCreateOpen} companyId={companyId} defaults={{ goalId: goal.id }} />
    </PageContainer>
  );
}

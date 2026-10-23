"use client";

import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { ListChecks } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { TaskDetail } from "@hindsight-os/shared";
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { isApiError } from "@/lib/api/client";
import { useMarkTaskRead } from "@/lib/api/inbox";
import { isLiveStatus, useTaskRuns } from "@/lib/api/runs";
import { usePatchTask, useTaskByIdentifier } from "@/lib/api/tasks";
import { rememberRecentTask } from "@/lib/recent-tasks";
import { PageContainer } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { MarkdownField } from "@/components/markdown-field";
import { PageSkeleton } from "@/components/page-skeleton";
import { PriorityBadge, TaskStatusBadge } from "@/components/task-status-badge";
import { DeleteTaskButton } from "@/components/tasks/delete-task-button";
import { TaskActionStrip } from "@/components/tasks/task-action-strip";
import { TaskAttachments } from "@/components/tasks/task-attachments";
import { TaskBrowserPanel } from "@/components/tasks/task-browser-panel";
import { TaskLabelsRow } from "@/components/tasks/task-labels-row";
import { TaskPropertiesPane } from "@/components/tasks/task-properties-pane";
import { TaskThread } from "@/components/tasks/task-thread";
import { TaskTitle } from "@/components/tasks/task-title";

/** Spec §8 /tasks/[identifier]: resolved through GET .../tasks/by-identifier so the URL carries the task's own name. */
export function TaskPage({ identifier }: { identifier: string }) {
  const company = useCompany();
  const t = useTranslations("task");
  const task = useTaskByIdentifier(company.id, identifier);

  if (task.isPending) return <PageSkeleton />;
  if (isApiError(task.error, "not_found")) {
    return (
      <PageContainer>
        <EmptyState
          icon={ListChecks}
          title={t("notFound")}
          description={t("notFoundHint", { identifier })}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/tasks`}>{t("backToTasks")}</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  if (task.error) {
    return (
      <PageContainer>
        <ErrorState error={task.error} onRetry={() => void task.refetch()} />
      </PageContainer>
    );
  }
  return <TaskPageContent task={task.data} companyId={company.id} slug={company.slug} />;
}

function TaskPageContent({ task, companyId, slug }: { task: TaskDetail; companyId: string; slug: string }) {
  // `?tab=browser` lands a person on the live view (the sign-in flow sends them here); null while statically rendered.
  const search = useSearchParams();
  const requestedTab = search?.get("tab") ?? null;
  const initialTab = requestedTab && ["thread", "documents", "files", "browser"].includes(requestedTab) ? requestedTab : "thread";
  const t = useTranslations("task");
  const patch = usePatchTask(companyId, task.id);
  const { mutate: markRead } = useMarkTaskRead(companyId);
  // P2: while a run is live the task refreshes every 5 s, so the status, the sentence, and the thread keep up without the operator touching anything.
  const runs = useTaskRuns(companyId, task.id);
  const live = (runs.data?.items ?? []).some((run) => isLiveStatus(run.status));
  useTaskByIdentifier(companyId, task.identifier, { refetchInterval: 5000, enabled: live });
  // Roadmap P0: opening the task is reading it. `mutate` is stable, so this runs once per task.
  useEffect(() => {
    markRead(task.id);
  }, [markRead, task.id]);
  // P9 W1: opening the task also puts it at the top of the sidebar's recent list.
  useEffect(() => {
    rememberRecentTask(companyId, { identifier: task.identifier, title: task.title });
  }, [companyId, task.identifier, task.title]);

  return (
    <PageContainer>
      <div className="flex flex-col gap-3">
        <div data-testid="task-header" className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
          <Link href={`/c/${slug}/tasks`} className="hover:underline">
            {t("backToTasks")}
          </Link>
          <span aria-hidden>/</span>
          <span className="font-mono text-foreground">{task.identifier}</span>
          <TaskStatusBadge status={task.status} />
          <PriorityBadge priority={task.priority} />
          <div className="flex-1" />
          <DeleteTaskButton task={task} companyId={companyId} slug={slug} />
        </div>
        <TaskTitle task={task} companyId={companyId} />
        {/* Under the title, where Paperclip puts them: a label is how the work is filed, not a property of it. */}
        <TaskLabelsRow companyId={companyId} taskId={task.id} />
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <MarkdownField
            id="task-description"
            label={t("description")}
            value={task.description}
            emptyLabel={t("descriptionEmpty")}
            isPending={patch.isPending}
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
          <Tabs defaultValue={initialTab}>
            <TabsList>
              <TabsTrigger value="thread">{t("tabThread")}</TabsTrigger>
              <TabsTrigger value="documents">{t("tabDocuments")}</TabsTrigger>
              {/* A file is not a document: one is bytes somebody uploaded, the other is text with revisions. */}
              <TabsTrigger value="files">{t("tabFiles")}</TabsTrigger>
              {/* The browser an agent is driving for this task, live, with the person able to take over. */}
              <TabsTrigger value="browser">{t("tabBrowser")}</TabsTrigger>
            </TabsList>
            <TabsContent value="thread">
              <TaskThread companyId={companyId} task={task} />
            </TabsContent>
            <TabsContent value="documents">
              <DocumentsPanel ownerKind="task" ownerId={task.id} />
            </TabsContent>
            <TabsContent value="files">
              <TaskAttachments companyId={companyId} taskId={task.id} />
            </TabsContent>
            <TabsContent value="browser">
              <TaskBrowserPanel companyId={companyId} taskId={task.id} />
            </TabsContent>
          </Tabs>
          {/*
            Last in the column and sticky to its bottom, so whatever stops this task stays on screen however
            long the thread gets. It was in the header and above the description before, where both the sentence
            and the decision scrolled away and left the operator to go and find the remedy themselves.
          */}
          <TaskActionStrip task={task} companyId={companyId} taskId={task.id} slug={slug} />
        </div>
        <TaskPropertiesPane task={task} companyId={companyId} slug={slug} />
      </div>
    </PageContainer>
  );
}

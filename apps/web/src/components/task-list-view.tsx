"use client";

import { useMemo } from "react";
import { ListChecks } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { flattenTasks, useTasks, type TaskFilters } from "@/lib/api/tasks";
import { useBusinessFunctions } from "@/lib/api/teams";
import { sortTasks, type BoardLanes, type TasksGroup, type TasksSort, type TasksView } from "@/lib/task-view";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { TaskBoard } from "@/components/tasks/task-board";
import { TaskRows } from "@/components/tasks/task-rows";
import { TaskTree } from "@/components/tasks/task-tree";

export interface TaskListEmpty {
  title: string;
  description: string;
  action?: React.ReactNode;
}

/** Loading, error, empty, and populated states over the infinite task query, with "Load more" while a next page exists. */
export function TaskListView({
  companyId,
  slug,
  filters,
  view = "list",
  sort = "updated",
  group = "day",
  lanes = "all",
  empty,
}: {
  companyId: string;
  slug: string;
  filters: TaskFilters;
  view?: TasksView | undefined;
  sort?: TasksSort | undefined;
  group?: TasksGroup | undefined;
  lanes?: BoardLanes | undefined;
  empty: TaskListEmpty;
}) {
  const t = useTranslations("tasks");
  const tasks = useTasks(companyId, filters);
  const functions = useBusinessFunctions(companyId);
  /*
   * UX fixes, Task 3: an organization installed before the change keeps a standing task per function. Nobody works
   * it, so no view shows it. Its children show as roots.
   */
  const standing = useMemo(() => new Set((functions.data?.items ?? []).flatMap((fn) => (fn.standingTaskId ? [fn.standingTaskId] : []))), [functions.data]);
  const items = useMemo(() => sortTasks(flattenTasks(tasks.data), sort).filter((item) => !standing.has(item.id)), [tasks.data, sort, standing]);

  if (tasks.isPending) return <TableSkeleton rows={4} />;
  if (tasks.error) return <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />;
  if (items.length === 0) return <EmptyState icon={ListChecks} title={empty.title} description={empty.description} action={empty.action} />;

  return (
    <div className="flex flex-col gap-3">
      {view === "board" ? (
        <TaskBoard tasks={items} slug={slug} companyId={companyId} lanes={lanes} />
      ) : view === "tree" ? (
        <TaskTree tasks={items} slug={slug} companyId={companyId} />
      ) : (
        <TaskRows tasks={items} slug={slug} companyId={companyId} group={group} />
      )}
      {tasks.hasNextPage ? (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => void tasks.fetchNextPage()} disabled={tasks.isFetchingNextPage}>
            {tasks.isFetchingNextPage ? t("loadingMore") : t("loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

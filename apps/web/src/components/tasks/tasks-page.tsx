"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { Button, cn } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { useProjects } from "@/lib/api/projects";
import type { TaskFilters } from "@/lib/api/tasks";
import { quickViewStatuses, readBoardLanes, readTasksView, TASKS_QUICK_VIEWS, writeBoardLanes, writeTasksView, type BoardLanes, type TasksGroup, type TasksQuickView, type TasksSort, type TasksView } from "@/lib/task-view";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { TaskListView } from "@/components/task-list-view";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";
import { hasFilters, TaskToolbar } from "@/components/tasks/task-toolbar";

/**
 * P9 W4 /tasks: five quick views as the address (a tab that forgets itself cannot be sent to a colleague), one
 * toolbar, three ways to arrange the rows, and the one primary button.
 */
export function TasksPage() {
  const company = useCompany();
  const t = useTranslations("tasks");
  const search = useSearchParams();
  const pathname = usePathname();
  const requested = search?.get("view") ?? null;
  const quick: TasksQuickView = TASKS_QUICK_VIEWS.includes(requested as TasksQuickView) ? (requested as TasksQuickView) : "all";
  const [view, setView] = useState<TasksView>("list");
  const [lanes, setLanes] = useState<BoardLanes>("all");
  const [sort, setSort] = useState<TasksSort>("updated");
  const [group, setGroup] = useState<TasksGroup>("day");
  const [extra, setExtra] = useState<TaskFilters>({});
  const [createOpen, setCreateOpen] = useState(false);
  const agents = useAgents(company.id);
  const me = useMe();
  const projects = useProjects(company.id);
  const goals = useGoals(company.id);

  // Read after mount: the server cannot know the viewer's preference.
  useEffect(() => {
    setView(readTasksView());
    setLanes(readBoardLanes());
  }, []);

  const changeView = (next: TasksView) => {
    setView(next);
    writeTasksView(next);
  };
  const changeLanes = (next: BoardLanes) => {
    setLanes(next);
    writeBoardLanes(next);
  };

  const fixed = quickViewStatuses(quick);
  const filters = useMemo<TaskFilters>(() => (fixed ? { ...extra, status: fixed } : extra), [extra, fixed]);
  const filtered = hasFilters(extra);
  const empty = filtered
    ? {
        title: t("noMatch"),
        description: t("noMatchHint"),
        action: (
          <Button variant="outline" onClick={() => setExtra({})}>
            {t("clearFilters")}
          </Button>
        ),
      }
    : { title: t("empty"), description: t("emptyHint") };

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus />
            {t("create")}
          </Button>
        }
      />
      <nav aria-label={t("views.label")} className="-mt-2 flex items-center gap-1 border-b border-border">
        {TASKS_QUICK_VIEWS.map((option) => {
          const active = option === quick;
          const href = option === "all" ? pathname : `${pathname}?view=${option}`;
          return (
            <Link
              key={option}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn("-mb-px border-b-2 px-3 py-2 text-[13px] transition-colors", active ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
            >
              {t(`views.${option}`)}
            </Link>
          );
        })}
      </nav>
      <TaskToolbar
        filters={extra}
        onFilters={setExtra}
        view={view}
        onView={changeView}
        sort={sort}
        onSort={setSort}
        group={group}
        onGroup={setGroup}
        lanes={lanes}
        onLanes={changeLanes}
        agents={agents.data ?? []}
        person={me.data?.user ?? null}
        projects={projects.data ?? []}
        goals={goals.data ?? []}
        statusesFixed={fixed !== undefined}
      />
      <TaskListView companyId={company.id} slug={company.slug} filters={filters} view={view} sort={sort} group={quick === "recent" ? "day" : group} lanes={lanes} empty={empty} />
      <NewTaskDialog open={createOpen} onOpenChange={setCreateOpen} companyId={company.id} />
    </PageContainer>
  );
}

"use client";

import { useEffect, useState } from "react";
import { List, Plus, SquareKanban } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, IconButton } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useGoals } from "@/lib/api/goals";
import { useMe } from "@/lib/api/me";
import { useProjects } from "@/lib/api/projects";
import type { TaskFilters } from "@/lib/api/tasks";
import { readTasksView, writeTasksView, type TasksView } from "@/lib/task-view";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { TaskListView } from "@/components/task-list-view";
import { NewTaskDialog } from "@/components/tasks/new-task-dialog";
import { hasFilters, TaskFiltersBar } from "@/components/tasks/task-filters";

/** Spec §8 /tasks: list and board views (remembered per viewer), filters, and the Create task dialog. */
export function TasksPage() {
  const company = useCompany();
  const t = useTranslations("tasks");
  const [view, setView] = useState<TasksView>("list");
  const [filters, setFilters] = useState<TaskFilters>({});
  const [createOpen, setCreateOpen] = useState(false);
  const agents = useAgents(company.id);
  const me = useMe();
  const projects = useProjects(company.id);
  const goals = useGoals(company.id);

  // Read after mount: the server cannot know the viewer's preference.
  useEffect(() => {
    setView(readTasksView());
  }, []);

  const changeView = (next: TasksView) => {
    setView(next);
    writeTasksView(next);
  };

  const filtered = hasFilters(filters);
  const empty = filtered
    ? {
        title: t("noMatch"),
        description: t("noMatchHint"),
        action: (
          <Button variant="outline" onClick={() => setFilters({})}>
            {t("clearFilters")}
          </Button>
        ),
      }
    : { title: t("empty"), description: t("emptyHint") };

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl border border-border bg-card p-0.5">
              <IconButton aria-label={t("viewList")} aria-pressed={view === "list"} active={view === "list"} onClick={() => changeView("list")}>
                <List />
              </IconButton>
              <IconButton aria-label={t("viewBoard")} aria-pressed={view === "board"} active={view === "board"} onClick={() => changeView("board")}>
                <SquareKanban />
              </IconButton>
            </div>
            <Button variant="gradient" onClick={() => setCreateOpen(true)}>
              <Plus />
              {t("create")}
            </Button>
          </div>
        }
      />
      <TaskFiltersBar filters={filters} onChange={setFilters} agents={agents.data ?? []} person={me.data?.user ?? null} projects={projects.data ?? []} goals={goals.data ?? []} />
      <TaskListView companyId={company.id} slug={company.slug} filters={filters} view={view} empty={empty} />
      <NewTaskDialog open={createOpen} onOpenChange={setCreateOpen} companyId={company.id} />
    </PageContainer>
  );
}

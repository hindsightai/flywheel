"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ListFilter, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { TaskStatus, type Agent, type Goal, type Project, type User } from "@hindsight-os/shared";
import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@hindsight-os/ui";
import type { TaskFilters } from "@/lib/api/tasks";
import { ActorSelect } from "@/components/actor-select";

const ANY = "any";

export function hasFilters(filters: TaskFilters): boolean {
  return Object.values(filters).some((value) => value !== undefined && (!Array.isArray(value) || value.length > 0));
}

/** Spec §8 filters: status (multi), assignee, project, goal, search. The search applies on Enter so each keystroke is not a request. */
export function TaskFiltersBar({
  filters,
  onChange,
  agents,
  person,
  projects,
  goals,
}: {
  filters: TaskFilters;
  onChange: (filters: TaskFilters) => void;
  agents: Agent[];
  person: User | null;
  projects: Project[];
  goals: Goal[];
}) {
  const t = useTranslations("tasks");
  const ts = useTranslations("tasks.status");
  const [q, setQ] = useState(filters.q ?? "");
  useEffect(() => {
    setQ(filters.q ?? "");
  }, [filters.q]);

  const set = (patch: Partial<TaskFilters>) => onChange({ ...filters, ...patch });
  const toggleStatus = (status: TaskStatus, checked: boolean) => {
    const current = filters.status ?? [];
    const next = checked ? [...current, status] : current.filter((candidate) => candidate !== status);
    set({ status: next.length > 0 ? next : undefined });
  };
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    set({ q: q.trim() || undefined });
  };
  const selectedStatuses = filters.status?.length ?? 0;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <form onSubmit={submitSearch}>
        <Input aria-label={t("search")} placeholder={t("searchPlaceholder")} value={q} onChange={(event) => setQ(event.target.value)} className="w-64" />
      </form>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            <ListFilter />
            {t("filterStatus")}
            {selectedStatuses > 0 ? <span className="tabular-nums text-muted-foreground">{selectedStatuses}</span> : null}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {TaskStatus.options.map((status) => (
            <DropdownMenuCheckboxItem key={status} checked={filters.status?.includes(status) ?? false} onCheckedChange={(checked) => toggleStatus(status, checked === true)}>
              {ts(status)}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <ActorSelect ariaLabel={t("filterAssignee")} value={filters.assignee ?? null} onChange={(actor) => set({ assignee: actor ?? undefined })} agents={agents} person={person} noneLabel={t("anyAssignee")} className="w-48" />
      <Select value={filters.projectId ?? ANY} onValueChange={(value) => set({ projectId: value === ANY ? undefined : value })}>
        <SelectTrigger aria-label={t("filterProject")} className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>{t("anyProject")}</SelectItem>
          {projects.map((project) => (
            <SelectItem key={project.id} value={project.id} description={project.name}>
              {project.key}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={filters.goalId ?? ANY} onValueChange={(value) => set({ goalId: value === ANY ? undefined : value })}>
        <SelectTrigger aria-label={t("filterGoal")} className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>{t("anyGoal")}</SelectItem>
          {goals.map((goal) => (
            <SelectItem key={goal.id} value={goal.id}>
              {goal.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {/*
        * P6b W10. In a company that leans on routines most of the list is their output, so this is the
        * control that makes the list readable rather than a nicety — it is beside the filters because it is
        * one, not tucked into a menu.
        */}
      <label className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        <Checkbox checked={filters.hideRoutineRuns === true} aria-label={t("hideRoutineRuns")} onCheckedChange={(checked) => set({ hideRoutineRuns: checked === true ? true : undefined })} />
        {t("hideRoutineRuns")}
      </label>
      {hasFilters(filters) ? (
        <Button variant="ghost" size="sm" onClick={() => onChange({})}>
          <X />
          {t("clearFilters")}
        </Button>
      ) : null}
    </div>
  );
}

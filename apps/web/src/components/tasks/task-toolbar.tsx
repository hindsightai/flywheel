"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowUpDown, Check, Layers, List, ListFilter, ListTree, PanelLeftClose, PanelLeftOpen, SquareKanban } from "lucide-react";
import { useTranslations } from "next-intl";
import { TaskStatus, type Agent, type Goal, type Project, type User } from "@hindsight-os/shared";
import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Toolbar,
} from "@hindsight-os/ui";
import type { TaskFilters } from "@/lib/api/tasks";
import type { BoardLanes, TasksGroup, TasksSort, TasksView } from "@/lib/task-view";
import { ActorSelect } from "@/components/actor-select";

const ANY = "any";
const SORTS: readonly TasksSort[] = ["updated", "created", "priority", "due"];
const GROUPS: readonly TasksGroup[] = ["none", "day", "status", "assignee", "project"];

export function hasFilters(filters: TaskFilters): boolean {
  return Object.values(filters).some((value) => value !== undefined && (!Array.isArray(value) || value.length > 0));
}

export function countFilters(filters: TaskFilters): number {
  return (filters.status && filters.status.length > 0 ? 1 : 0) + (filters.assignee ? 1 : 0) + (filters.projectId ? 1 : 0) + (filters.goalId ? 1 : 0) + (filters.hideRoutineRuns ? 1 : 0);
}

export interface TaskToolbarProps {
  filters: TaskFilters;
  onFilters: (filters: TaskFilters) => void;
  view: TasksView;
  onView: (view: TasksView) => void;
  sort: TasksSort;
  onSort: (sort: TasksSort) => void;
  group: TasksGroup;
  onGroup: (group: TasksGroup) => void;
  /** P9b: on the board, whether the quiet lanes are folded. */
  lanes?: BoardLanes | undefined;
  onLanes?: ((lanes: BoardLanes) => void) | undefined;
  agents: Agent[];
  person: User | null;
  projects: Project[];
  goals: Goal[];
  /** The quick view already fixes the statuses, so the status filter is hidden. */
  statusesFixed?: boolean | undefined;
}

/**
 * P9 W4: one row above the list. Search applies on Enter so each keystroke is not a request; the view is a segment;
 * the four filters that used to sit inline live behind one button with a count; sort and group are menus.
 */
export function TaskToolbar({ filters, onFilters, view, onView, sort, onSort, group, onGroup, lanes = "all", onLanes, agents, person, projects, goals, statusesFixed = false }: TaskToolbarProps) {
  const t = useTranslations("tasks");
  const ts = useTranslations("tasks.status");
  const [q, setQ] = useState(filters.q ?? "");
  useEffect(() => {
    setQ(filters.q ?? "");
  }, [filters.q]);
  const set = (patch: Partial<TaskFilters>) => onFilters({ ...filters, ...patch });
  const toggleStatus = (status: TaskStatus, checked: boolean) => {
    const current = filters.status ?? [];
    const next = checked ? [...current, status] : current.filter((candidate) => candidate !== status);
    set({ status: next.length > 0 ? next : undefined });
  };
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    set({ q: q.trim() || undefined });
  };
  const active = countFilters(filters) - (statusesFixed && filters.status ? 1 : 0);

  return (
    <Toolbar aria-label={t("toolbar")}>
      <form onSubmit={submitSearch}>
        <Toolbar.Search aria-label={t("search")} placeholder={t("searchPlaceholder")} value={q} onChange={(event) => setQ(event.target.value)} />
      </form>
      <Toolbar.Segment aria-label={t("view")}>
        <Toolbar.Button aria-label={t("viewList")} aria-pressed={view === "list"} active={view === "list"} onClick={() => onView("list")} hint={t("viewList")}>
          <List />
        </Toolbar.Button>
        <Toolbar.Button aria-label={t("viewBoard")} aria-pressed={view === "board"} active={view === "board"} onClick={() => onView("board")} hint={t("viewBoard")}>
          <SquareKanban />
        </Toolbar.Button>
        <Toolbar.Button aria-label={t("viewTree")} aria-pressed={view === "tree"} active={view === "tree"} onClick={() => onView("tree")} hint={t("viewTree")}>
          <ListTree />
        </Toolbar.Button>
      </Toolbar.Segment>
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="h-8" aria-label={t("filters")}>
            <ListFilter />
            {t("filters")}
            {active > 0 ? <span className="rounded-full bg-primary/10 px-1.5 text-[11px] tabular-nums text-primary">{active}</span> : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="flex w-80 flex-col gap-4">
          {statusesFixed ? null : (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("filterStatus")}</legend>
              <div className="grid grid-cols-2 gap-1.5">
                {TaskStatus.options.map((status) => (
                  <label key={status} className="flex items-center gap-2 text-[13px]">
                    <Checkbox checked={filters.status?.includes(status) ?? false} aria-label={ts(status)} onCheckedChange={(checked) => toggleStatus(status, checked === true)} />
                    {ts(status)}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="flex flex-col gap-1.5">
            <Label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("filterAssignee")}</Label>
            <ActorSelect ariaLabel={t("filterAssignee")} value={filters.assignee ?? null} onChange={(actor) => set({ assignee: actor ?? undefined })} agents={agents} person={person} noneLabel={t("anyAssignee")} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("filterProject")}</Label>
            <Select value={filters.projectId ?? ANY} onValueChange={(value) => set({ projectId: value === ANY ? undefined : value })}>
              <SelectTrigger aria-label={t("filterProject")}>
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
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("filterGoal")}</Label>
            <Select value={filters.goalId ?? ANY} onValueChange={(value) => set({ goalId: value === ANY ? undefined : value })}>
              <SelectTrigger aria-label={t("filterGoal")}>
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
          </div>
          {/* P6b W10: in a company that leans on routines most of the list is their output. */}
          <label className="flex items-center gap-2 text-[13px]">
            <Checkbox checked={filters.hideRoutineRuns === true} aria-label={t("hideRoutineRuns")} onCheckedChange={(checked) => set({ hideRoutineRuns: checked === true ? true : undefined })} />
            {t("hideRoutineRuns")}
          </label>
          {hasFilters(filters) ? (
            <Button variant="ghost" size="sm" className="self-start" onClick={() => onFilters(statusesFixed && filters.status ? { status: filters.status } : {})}>
              {t("clearFilters")}
            </Button>
          ) : null}
        </PopoverContent>
      </Popover>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Toolbar.Button aria-label={t("sort.label")} hint={t("sort.label")}>
            <ArrowUpDown />
          </Toolbar.Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {SORTS.map((option) => (
            <DropdownMenuItem key={option} onSelect={() => onSort(option)} role="menuitemradio" aria-checked={sort === option}>
              <span className="flex-1">{t(`sort.${option}`)}</span>
              {sort === option ? <Check className="size-4 text-primary" /> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {view === "board" && onLanes ? (
        <Toolbar.Button aria-label={lanes === "warm" ? t("board.expandLanes") : t("board.collapseLanes")} hint={lanes === "warm" ? t("board.expandLanes") : t("board.collapseLanes")} aria-pressed={lanes === "warm"} active={lanes === "warm"} onClick={() => onLanes(lanes === "warm" ? "all" : "warm")}>
          {lanes === "warm" ? <PanelLeftOpen /> : <PanelLeftClose />}
        </Toolbar.Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Toolbar.Button aria-label={t("group.label")} hint={t("group.label")} disabled={view !== "list"}>
            <Layers />
          </Toolbar.Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {GROUPS.map((option) => (
            <DropdownMenuItem key={option} onSelect={() => onGroup(option)} role="menuitemradio" aria-checked={group === option}>
              <span className="flex-1">{t(`group.${option}`)}</span>
              {group === option ? <Check className="size-4 text-primary" /> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </Toolbar>
  );
}

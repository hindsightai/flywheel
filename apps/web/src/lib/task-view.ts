import type { Task, TaskStatus } from "@hindsight-os/shared";

export type TasksView = "list" | "board" | "tree";
export type TasksGroup = "none" | "day" | "status" | "assignee" | "project";
export type TasksSort = "updated" | "created" | "priority" | "due";

/** The five quick views under the page header, as `?view=`; `all` is the address with no parameter. */
export type TasksQuickView = "all" | "active" | "backlog" | "done" | "recent";
export const TASKS_QUICK_VIEWS: readonly TasksQuickView[] = ["all", "active", "backlog", "done", "recent"];

/** Spec §8: the list/board/tree choice is remembered per viewer. Read after mount, like the sidebar's collapsed state. */
export const TASKS_VIEW_KEY = "hos-tasks-view";

export function readTasksView(): TasksView {
  try {
    const stored = localStorage.getItem(TASKS_VIEW_KEY);
    return stored === "board" || stored === "tree" ? stored : "list";
  } catch {
    return "list";
  }
}

export function writeTasksView(view: TasksView): void {
  try {
    localStorage.setItem(TASKS_VIEW_KEY, view);
  } catch {}
}

/** What a quick view asks the server for. `recent` and `all` ask for everything and differ only in how the list is arranged. */
export function quickViewStatuses(view: TasksQuickView): TaskStatus[] | undefined {
  switch (view) {
    case "active":
      return ["todo", "in_progress", "in_review", "blocked"];
    case "backlog":
      return ["triage", "backlog"];
    case "done":
      return ["done", "cancelled"];
    default:
      return undefined;
  }
}

const PRIORITY_ORDER = (p: number) => (p === 0 ? 99 : p);

/** Client-side, over the pages already loaded: the server's order is newest-updated first, which `updated` keeps. */
export function sortTasks(tasks: readonly Task[], sort: TasksSort): Task[] {
  const copy = [...tasks];
  switch (sort) {
    case "created":
      return copy.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    case "priority":
      return copy.sort((a, b) => PRIORITY_ORDER(a.priority) - PRIORITY_ORDER(b.priority) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    case "due":
      return copy.sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    default:
      return copy.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }
}

/** "today", "yesterday", or the calendar day as YYYY-MM-DD in the viewer's zone. */
export function dayBucket(iso: string, now: Date = new Date()): "today" | "yesterday" | string {
  const d = new Date(iso);
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return "today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return "yesterday";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** P9b: the board. A column shows this many cards before "Show N more". */
export const BOARD_PAGE = 10;

/**
 * Which lanes the board folds into rails. `warm` keeps only the columns that wait on a person (In review, Blocked)
 * open and folds the rest; `all` folds only columns with nothing in them. Remembered per viewer like the view.
 */
export type BoardLanes = "all" | "warm";
export const BOARD_LANES_KEY = "hos-tasks-board-lanes";
export const WARM_STATUSES: readonly TaskStatus[] = ["in_review", "blocked"];

/**
 * Lanes that hold finished work, folded by default because they are history and they are most of the board.
 *
 * A company here finishes most of its work within the hour. The live board read Triage 0, Backlog 0, Todo 0,
 * In review 0, Cancelled 0, In progress 5, Blocked 1, Done 44, so the one wide open lane was the forty-four
 * cards nobody needed to read. Folding on "what needs a person" was the wrong cut: it hides work in flight,
 * which is the thing the Boss most wants to see. The cut is finished against unfinished.
 *
 * They open on a click like any folded lane, and a person who wants them open every time says so once.
 */
export const FINISHED_STATUSES: readonly TaskStatus[] = ["done", "cancelled"];

export function readBoardLanes(): BoardLanes {
  try {
    return localStorage.getItem(BOARD_LANES_KEY) === "warm" ? "warm" : "all";
  } catch {
    return "all";
  }
}

export function writeBoardLanes(lanes: BoardLanes): void {
  try {
    localStorage.setItem(BOARD_LANES_KEY, lanes);
  } catch {}
}

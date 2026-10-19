export type TasksView = "list" | "board";

/** Spec §8: the list/board choice is remembered per viewer. Read after mount, like the sidebar's collapsed state. */
export const TASKS_VIEW_KEY = "hos-tasks-view";

export function readTasksView(): TasksView {
  try {
    return localStorage.getItem(TASKS_VIEW_KEY) === "board" ? "board" : "list";
  } catch {
    return "list";
  }
}

export function writeTasksView(view: TasksView): void {
  try {
    localStorage.setItem(TASKS_VIEW_KEY, view);
  } catch {}
}

"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import type { Task } from "@hindsight-os/shared";
import { TaskRow, type RowState } from "@/components/tasks/task-rows";

interface Node {
  task: Task;
  children: Node[];
}

/** Roots first (a task whose parent is not in the list is a root here), each with its children in the given order. */
export function buildTaskTree(tasks: readonly Task[]): Node[] {
  const ids = new Set(tasks.map((task) => task.id));
  const byParent = new Map<string | null, Task[]>();
  for (const task of tasks) {
    const parent = task.parentTaskId && ids.has(task.parentTaskId) ? task.parentTaskId : null;
    const list = byParent.get(parent) ?? [];
    list.push(task);
    byParent.set(parent, list);
  }
  const build = (parent: string | null): Node[] => (byParent.get(parent) ?? []).map((task) => ({ task, children: build(task.id) }));
  return build(null);
}

/**
 * P9 W4: the same rows, nested. A parent carries a caret and its subtasks sit 20px in. The first level is open by
 * default; deeper levels open on demand, and a row with nothing under it has no caret.
 */
export function TaskTree({ tasks, slug, companyId, rowState }: { tasks: readonly Task[]; slug: string; companyId: string; /** What a row shows for its state, when the caller decides it. */ rowState?: ((task: Task) => RowState) | undefined }) {
  const tt = useTranslations("tasks");
  const roots = useMemo(() => buildTaskTree(tasks), [tasks]);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const isOpen = (id: string, depth: number) => (depth === 0 ? !closed.has(id) : opened.has(id));
  const toggle = (id: string, depth: number) => {
    if (depth === 0) setClosed((prev) => new Set(prev.has(id) ? [...prev].filter((x) => x !== id) : [...prev, id]));
    else setOpened((prev) => new Set(prev.has(id) ? [...prev].filter((x) => x !== id) : [...prev, id]));
  };

  const render = (nodes: Node[], depth: number): React.ReactNode =>
    nodes.map((node) => {
      const open = node.children.length > 0 && isOpen(node.task.id, depth);
      return (
        <li key={node.task.id} role="treeitem" aria-expanded={node.children.length > 0 ? open : undefined}>
          <TaskRow task={node.task} slug={slug} companyId={companyId} depth={depth} state={rowState?.(node.task)} caret={node.children.length > 0 ? { open, count: node.children.length, onToggle: () => toggle(node.task.id, depth) } : undefined} />
          {open ? (
            <ul role="group" className="flex flex-col">
              {render(node.children, depth + 1)}
            </ul>
          ) : null}
        </li>
      );
    });

  return (
    <ul role="tree" aria-label={tt("title")} className="flex flex-col">
      {render(roots, 0)}
    </ul>
  );
}

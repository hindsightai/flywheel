"use client";

import { useTaskLabels } from "@/lib/api/attachments";
import { TaskLabels } from "@/components/tasks/task-labels";

/**
 * The labels row, which exists only to do the fetching.
 *
 * `TaskLabels` takes the labels as a prop so it can be rendered with a known set in a test and from a
 * future board row; this is the one place that asks the server for them.
 */
export function TaskLabelsRow({ companyId, taskId }: { companyId: string; taskId: string }) {
  const labels = useTaskLabels(companyId, taskId);
  // Nothing while unknown: an empty row that fills in a moment later moves the title under the cursor.
  if (!labels.data) return null;
  return <TaskLabels companyId={companyId} taskId={taskId} labels={labels.data.items} />;
}

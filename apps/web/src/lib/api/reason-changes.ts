"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ReasonChanges } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/** A reason by a task of the reason, or by the source id of a note, such as `comment:<id>`. */
export type ReasonQuery = { taskId: string } | { noteSourceId: string };

/**
 * What the team did for 1 note or 1 rule of the person: the reason, the lead's task and each change. `stamp` is a
 * value that changes when the task of the caller changes. The hook then reads again, and shows the answer before
 * until the new answer is here.
 */
export function useReasonChanges(companyId: string, query: ReasonQuery, stamp?: string) {
  const [by, id] = "taskId" in query ? (["task", query.taskId] as const) : (["note", query.noteSourceId] as const);
  return useQuery({
    queryKey: [...queryKeys.reasonChanges(companyId, by, id), stamp ?? ""],
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/reason-changes?${by === "task" ? "taskId" : "noteSourceId"}=${encodeURIComponent(id)}`, { schema: ReasonChanges, signal }),
  });
}

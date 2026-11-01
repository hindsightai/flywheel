"use client";

import { useQuery } from "@tanstack/react-query";
import { CommitmentSlotDay, FunctionProgress } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * Today's clock slots of one function, in the timezone its promise names, with the record since the first slot.
 *
 * The server picks the day, so a person in another zone reads the function's own day.
 */
export function useSlots(companyId: string, functionId: string) {
  return useQuery({
    queryKey: queryKeys.slots(companyId, functionId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/slots`, { schema: CommitmentSlotDay, signal }),
    enabled: companyId !== "" && functionId !== "",
  });
}

/**
 * Task 4.4: one function's numbers per day over the last 30 days, and the changes made to the team in that window.
 *
 * The server picks the window, so the page and an agent read the same days.
 */
export function useProgress(companyId: string, functionId: string | null) {
  return useQuery({
    queryKey: queryKeys.progress(companyId, functionId ?? ""),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/progress`, { schema: FunctionProgress, signal }),
    enabled: companyId !== "" && functionId !== null && functionId !== "",
  });
}

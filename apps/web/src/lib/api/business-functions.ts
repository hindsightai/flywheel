"use client";

import { useQuery } from "@tanstack/react-query";
import { CommitmentSlotDay } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * Today's clock slots of one function, in the timezone its promise names, with the record since the first slot.
 *
 * The server picks the day, so a person in another zone reads the function's own day and not theirs.
 */
export function useSlots(companyId: string, functionId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.slots(companyId, functionId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/slots`, { schema: CommitmentSlotDay, signal }),
    enabled: enabled && companyId !== "" && functionId !== "",
  });
}

"use client";

import { useQuery } from "@tanstack/react-query";
import { SetupChangeList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/** The setup changes the lead made after a note of the person, newest first. */
export function useSetupChanges(companyId: string, teamId: string) {
  return useQuery({
    queryKey: queryKeys.setupChanges(companyId, teamId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/teams/${teamId}/setup-changes`, { schema: SetupChangeList, signal }),
    enabled: companyId !== "" && teamId !== "",
  });
}

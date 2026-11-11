"use client";

import { useQuery } from "@tanstack/react-query";
import { ExperimentList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * The tests one function runs, each with the median and the sample size of its two values.
 *
 * Pass `enabled` false for a function that does not test. It then sends no request.
 */
export function useExperiments(companyId: string, functionId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.experiments(companyId, functionId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/business-functions/${functionId}/experiments`, { schema: ExperimentList, signal }),
    enabled: enabled && companyId !== "" && functionId !== "",
  });
}

"use client";

import { useQuery } from "@tanstack/react-query";
import { MemoryAudit } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/** Plan Task G1: the newest weekly count of the memory writes that nothing reads, and when the next count runs. */
export function useMemoryAudit(companyId: string) {
  return useQuery({
    queryKey: queryKeys.memoryAudit(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/memory-audit`, { schema: MemoryAudit, signal }),
    enabled: companyId !== "",
  });
}

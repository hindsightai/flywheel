"use client";

import { useQuery } from "@tanstack/react-query";
import { SearchResults } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/** Tasks, deliverables, documents and agents that match `q`, through GET .../search. */
export function useSearch(companyId: string, q: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.search(companyId, q),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/search?q=${encodeURIComponent(q)}`, { schema: SearchResults, signal }),
    enabled: options.enabled ?? true,
  });
}

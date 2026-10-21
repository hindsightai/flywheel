import { useInfiniteQuery } from "@tanstack/react-query";
import { ConnectorPage, type ConnectorCategory, type ConnectorSource } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export interface ConnectorFilters {
  q: string;
  source: ConnectorSource | null;
  category: ConnectorCategory | null;
}

/**
 * The catalogue, a page at a time. Infinite rather than paged because this is a browse surface: an operator is
 * scanning for a name, and a page control is a thing to operate rather than a thing to read past.
 */
export function useConnectors(companyId: string, filters: ConnectorFilters) {
  return useInfiniteQuery({
    queryKey: queryKeys.connectors(companyId, filters.q, filters.source, filters.category),
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: "60", cursor: String(pageParam) });
      if (filters.q.trim()) params.set("q", filters.q.trim());
      if (filters.source) params.set("source", filters.source);
      if (filters.category) params.set("category", filters.category);
      return apiFetch(`/companies/${companyId}/connectors?${params.toString()}`, { schema: ConnectorPage, signal });
    },
    getNextPageParam: (last) => last.nextCursor,
  });
}

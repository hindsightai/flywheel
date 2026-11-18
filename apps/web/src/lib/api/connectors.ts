import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ConnectorAppSyncState,
  ConnectorConnectResult,
  ConnectorPage,
  connectorIdentity,
  type AggregatorProvider,
  type ConnectorCategory,
  type ConnectorListItem,
  type ConnectorSource,
  type ConnectorConnectRequest,
  type ConnectorRoute,
} from "@hindsight-os/shared";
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

/**
 * Connect one service through one aggregator.
 *
 * The answer is a status and, where the aggregator wants a sign-in, a link. The link is opened by the click that
 * asked for it rather than here: a window opened from a settled promise is a window the browser blocks.
 */
export function useConnectConnector(companyId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ identity, ...body }: { identity: string } & ConnectorConnectRequest) =>
      apiFetch(`/companies/${companyId}/connectors/${encodeURIComponent(identity)}/connect`, { method: "POST", body, schema: ConnectorConnectResult }),
    onSuccess: (result) => {
      // A newly authorized toolkit changes what the aggregator's connection offers, so its catalogue is stale.
      if (result.status === "connected") {
        void client.invalidateQueries({ queryKey: queryKeys.toolConnections(companyId) });
        void client.invalidateQueries({ queryKey: ["company", companyId, "connectors"] });
      }
    },
  });
}

/**
 * What the aggregator already holds for a service. Polled while the operator is away authorizing it.
 *
 * Without `poll` it reads nothing, unless `read` is set. The connect task sets `read` to list the accounts.
 */
export function useConnectorStatus(companyId: string, identity: string, provider: ConnectorRoute | null, poll: boolean, options: { read?: boolean } = {}) {
  return useQuery({
    queryKey: ["company", companyId, "connector-status", identity, provider],
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/connectors/${encodeURIComponent(identity)}/status?provider=${provider}`, { schema: ConnectorConnectResult, signal }),
    enabled: provider !== null && (poll || (options.read ?? false)),
    refetchInterval: poll ? 2500 : false,
  });
}

/**
 * Which services the company's aggregator account has already authorized.
 *
 * Polled while a sweep runs, because a sweep is tens of round trips to the provider and the cards fill in as it
 * goes. Between sweeps it is a single read, and the `stale` flag it carries is what decides whether the page
 * offers to check again.
 */
export function useConnectorAppSync(companyId: string, provider: AggregatorProvider | null) {
  return useQuery({
    queryKey: queryKeys.connectorAppSync(companyId, provider),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/connectors/apps/sync?provider=${provider}`, { schema: ConnectorAppSyncState, signal }),
    enabled: provider !== null,
    refetchInterval: (query) => (query.state.data?.status === "syncing" ? 1500 : false),
  });
}

/**
 * Ask the aggregator which services it holds, in the background.
 *
 * Answers `202` with the state rather than the result, so this resolves long before the sweep does; what the
 * operator watches afterwards is the query above. The catalogue is invalidated on every poll that lands while a
 * sweep is running, which is what makes cards turn green while they watch.
 */
export function useSyncConnectorApps(companyId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ provider, force }: { provider: AggregatorProvider; force?: boolean }) =>
      apiFetch(`/companies/${companyId}/connectors/apps/sync`, { method: "POST", body: { provider, force: force ?? false }, schema: ConnectorAppSyncState }),
    onSuccess: (state) => {
      void client.invalidateQueries({ queryKey: queryKeys.connectorAppSync(companyId, state.provider) });
    },
  });
}

/**
 * The catalogue entry behind each named provider, by identity.
 *
 * A solution names a provider such as `youtube` or `crm`. The catalogue holds 1,622 entries and 44 of them
 * carry a method, counted 28 October 2026, so most reads answer with nothing and the screen states nothing.
 * One search per name rather than the whole catalogue: a screen that needs four entries must not pull 1,622.
 */
export function useConnectorDefinitions(companyId: string, providers: readonly string[]): Map<string, ConnectorListItem> {
  const wanted = [...new Set(providers.map((provider) => connectorIdentity(provider)))].filter((identity) => identity !== "");
  const results = useQueries({
    queries: wanted.map((identity) => ({
      queryKey: ["company", companyId, "connector-definition", identity] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        apiFetch(`/companies/${companyId}/connectors?q=${encodeURIComponent(identity)}&limit=60`, { schema: ConnectorPage, signal }),
      enabled: companyId !== "",
      // The catalogue is a checked-in file. One read serves the session.
      staleTime: Infinity,
    })),
  });
  const found = new Map<string, ConnectorListItem>();
  results.forEach((result, index) => {
    const identity = wanted[index];
    if (identity === undefined) return;
    const match = result.data?.items.find((item) => item.identity === identity);
    if (match) found.set(identity, match);
  });
  return found;
}

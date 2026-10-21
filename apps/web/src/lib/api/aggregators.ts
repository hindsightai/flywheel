import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AggregatorAccount, AggregatorAccountList, AggregatorOAuthStarted, type AggregatorProvider } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * The company's Composio and Arcade logins. A key travels in one direction only — out, in the body of the PUT —
 * and there is no shape in `AggregatorAccount` it could come back in.
 */
const path = (companyId: string) => `/companies/${companyId}/aggregators`;
const providerPath = (companyId: string, provider: AggregatorProvider) => `${path(companyId)}/${provider}`;

export async function fetchAggregators(companyId: string, signal?: AbortSignal) {
  return (await apiFetch(path(companyId), { schema: AggregatorAccountList, ...(signal ? { signal } : {}) })).items;
}

export function useAggregators(companyId: string) {
  return useQuery({ queryKey: queryKeys.aggregators(companyId), queryFn: ({ signal }) => fetchAggregators(companyId, signal) });
}

/** Every mutation answers with the account as it now stands, so the list is replaced rather than re-fetched. */
function useAccountMutation<TVars>(companyId: string, run: (vars: TVars) => Promise<AggregatorAccount>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (account) => {
      client.setQueryData<AggregatorAccount[]>(queryKeys.aggregators(companyId), (current) => (current ?? []).map((item) => (item.provider === account.provider ? account : item)));
      // A connected account puts a key in the vault, which the Secrets page lists.
      void client.invalidateQueries({ queryKey: queryKeys.secretsVault(companyId) });
    },
  });
}

export function useConnectAggregator(companyId: string) {
  return useAccountMutation(companyId, ({ provider, apiKey, url, userId }: { provider: AggregatorProvider; apiKey: string; url: string; userId?: string }) =>
    apiFetch(providerPath(companyId, provider), { method: "PUT", body: { apiKey, url, ...(userId ? { userId } : {}) }, schema: AggregatorAccount }),
  );
}

export function useCheckAggregator(companyId: string) {
  return useAccountMutation(companyId, ({ provider }: { provider: AggregatorProvider }) => apiFetch(`${providerPath(companyId, provider)}/check`, { method: "POST", schema: AggregatorAccount }));
}

/**
 * Begin a sign-in. The answer is a URL, and the browser is sent there by the caller rather than here, so the
 * one place that opens a window is the click that asked for it — a popup opened from a promise is a popup a
 * browser blocks.
 */
export function useStartAggregatorOAuth(companyId: string) {
  return useMutation({
    mutationFn: ({ provider, url }: { provider: AggregatorProvider; url?: string }) =>
      apiFetch(`${providerPath(companyId, provider)}/oauth/start`, { method: "POST", body: url ? { url } : {}, schema: AggregatorOAuthStarted }),
  });
}

export function useDisconnectAggregator(companyId: string) {
  return useAccountMutation(companyId, ({ provider }: { provider: AggregatorProvider }) => apiFetch(providerPath(companyId, provider), { method: "DELETE", schema: AggregatorAccount }));
}

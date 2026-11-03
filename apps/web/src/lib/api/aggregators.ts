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

/**
 * `poll` is on while a sign-in is in flight. The authorization finishes in a *different tab* — the callback
 * reaches the server, not this page — so without asking, this one would sit on a dialog forever while the
 * account behind it was already connected. Which is exactly what it did.
 */
export function useAggregators(companyId: string, options: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.aggregators(companyId),
    queryFn: ({ signal }) => fetchAggregators(companyId, signal),
    refetchInterval: options.poll ? 2000 : false,
  });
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

/**
 * `apiKey` is optional because one provider has none: Zapier issues a single generated URL with the token inside
 * it, so the address is the credential and there is no key to send. It is omitted rather than sent empty — an
 * empty string is a credential the operator never gave us, and the server would have to guess what it meant.
 */
export function useConnectAggregator(companyId: string) {
  return useAccountMutation(companyId, ({ provider, apiKey, url, userId }: { provider: AggregatorProvider; apiKey?: string; url: string; userId?: string }) =>
    apiFetch(providerPath(companyId, provider), { method: "PUT", body: { ...(apiKey ? { apiKey } : {}), url, ...(userId ? { userId } : {}) }, schema: AggregatorAccount }),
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
    // `pendingId` names a pending connect. The server's callback resumes it when the sign-in finishes.
    mutationFn: ({ provider, url, pendingId }: { provider: AggregatorProvider; url?: string; pendingId?: string }) =>
      apiFetch(`${providerPath(companyId, provider)}/oauth/start`, { method: "POST", body: { ...(url ? { url } : {}), ...(pendingId ? { pendingId } : {}) }, schema: AggregatorOAuthStarted }),
  });
}

export function useDisconnectAggregator(companyId: string) {
  return useAccountMutation(companyId, ({ provider }: { provider: AggregatorProvider }) => apiFetch(providerPath(companyId, provider), { method: "DELETE", schema: AggregatorAccount }));
}

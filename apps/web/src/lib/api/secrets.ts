import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/** Write-only on purpose: a value is never returned by the API, so nothing here reads one back. */
export function putSecret(companyId: string, key: string, value: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/secrets/${encodeURIComponent(key)}`, { method: "PUT", body: { value } });
}

/** A stored key can make a harness usable, so saving one re-reads detection. */
export function usePutSecret(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) => putSecret(companyId, key, value),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.harnesses(companyId) }),
    onError: (err) => toastError(err),
  });
}

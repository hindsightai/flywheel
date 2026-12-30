import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CompanySecretBindingList, CompanySecretDetailList, CompanySecretVersionList, SecretProviderConfigList } from "@hindsightai/shared";
import { apiFetch } from "./client";
import { resetHarnessAccount } from "@/lib/harness-cache";
import { queryKeys } from "./keys";

/**
 * The operator's side of the vault. Every shape here is metadata — a key, a name, a version number, eight hex
 * characters — because no endpoint on the other end can return a value. The only direction a value travels in
 * this file is out, in the body of a PUT or a rotate, and nothing reads one back.
 */

const secretsPath = (companyId: string) => `/companies/${companyId}/secrets`;
const keyPath = (companyId: string, key: string) => `${secretsPath(companyId)}/${encodeURIComponent(key)}`;

export async function fetchSecrets(companyId: string, signal?: AbortSignal) {
  return (await apiFetch(secretsPath(companyId), { schema: CompanySecretDetailList, ...(signal ? { signal } : {}) })).items;
}

export async function fetchSecretProviders(companyId: string, signal?: AbortSignal) {
  return (await apiFetch(`/companies/${companyId}/secret-providers`, { schema: SecretProviderConfigList, ...(signal ? { signal } : {}) })).items;
}

export async function fetchSecretVersions(companyId: string, key: string, signal?: AbortSignal) {
  return (await apiFetch(`${keyPath(companyId, key)}/versions`, { schema: CompanySecretVersionList, ...(signal ? { signal } : {}) })).items;
}

export async function fetchSecretBindings(companyId: string, key: string, signal?: AbortSignal) {
  return (await apiFetch(`/companies/${companyId}/secret-bindings?key=${encodeURIComponent(key)}`, { schema: CompanySecretBindingList, ...(signal ? { signal } : {}) })).items;
}

/** `CompanySecretPut` is `{ value }` and nothing else: the key is in the path, so nothing duplicates it in a body. */
export const putSecretValue = (companyId: string, key: string, value: string): Promise<void> => apiFetch(keyPath(companyId, key), { method: "PUT", body: { value } });
export const rotateSecret = (companyId: string, key: string, value: string): Promise<void> => apiFetch(`${keyPath(companyId, key)}/rotate`, { method: "POST", body: { value } });
export const deleteSecret = (companyId: string, key: string): Promise<void> => apiFetch(keyPath(companyId, key), { method: "DELETE" });

export function useSecrets(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.secretsVault(companyId), queryFn: ({ signal }) => fetchSecrets(companyId, signal), enabled: options.enabled ?? true });
}

export function useSecretProviders(companyId: string) {
  return useQuery({ queryKey: queryKeys.secretProviders(companyId), queryFn: ({ signal }) => fetchSecretProviders(companyId, signal) });
}

export function useSecretVersions(companyId: string, key: string, enabled: boolean) {
  return useQuery({ queryKey: queryKeys.secretVersions(companyId, key), queryFn: ({ signal }) => fetchSecretVersions(companyId, key, signal), enabled });
}

export function useSecretBindings(companyId: string, key: string, enabled: boolean) {
  return useQuery({ queryKey: queryKeys.secretBindings(companyId, key), queryFn: ({ signal }) => fetchSecretBindings(companyId, key, signal), enabled });
}

/** Storing a key can also make a harness usable, which is why the harness query is refreshed with the vault. */
function useVaultInvalidation(companyId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.secretsVault(companyId) });
    void resetHarnessAccount(queryClient, companyId);
    void queryClient.invalidateQueries({ queryKey: queryKeys.toolConnections(companyId) });
  };
}

export function useStoreSecret(companyId: string) {
  const invalidate = useVaultInvalidation(companyId);
  return useMutation({ mutationFn: ({ key, value }: { key: string; value: string }) => putSecretValue(companyId, key, value), onSuccess: invalidate });
}

export function useRotateSecret(companyId: string) {
  const queryClient = useQueryClient();
  const invalidate = useVaultInvalidation(companyId);
  return useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) => rotateSecret(companyId, key, value),
    onSuccess: (_result, { key }) => {
      invalidate();
      void queryClient.invalidateQueries({ queryKey: queryKeys.secretVersions(companyId, key) });
    },
  });
}

/**
 * Deleting is the one vault mutation whose failure is a sentence the page must show in place: a 409 names what
 * still resolves the key, and a toast that disappears is not an answer to "why can I not delete this?".
 */
export function useDeleteSecret(companyId: string) {
  const invalidate = useVaultInvalidation(companyId);
  return useMutation({ mutationFn: (key: string) => deleteSecret(companyId, key), onSuccess: invalidate });
}

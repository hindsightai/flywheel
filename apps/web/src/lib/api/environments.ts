import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Environment,
  needsLocalEnvironment,
  type HarnessDriverSupport,
  EnvironmentCapabilitiesSchema,
  EnvironmentDeleteImpact,
  EnvironmentLease,
  EnvironmentLeaseList,
  EnvironmentList,
  EnvironmentProbeResult,
  type EnvironmentCreate,
  type EnvironmentPatch,
  type EnvironmentProbeConfig,
} from "@hindsightai/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * The operator's side of the environment model. Nothing here carries a credential in either direction: a config
 * holds vault keys, and the one time a value travels is the `PUT …/secrets/{key}` the create dialog makes through
 * `secrets-vault.ts` before it posts the environment.
 */

const environmentsPath = (companyId: string) => `/companies/${companyId}/environments`;
const onePath = (companyId: string, id: string) => `${environmentsPath(companyId)}/${id}`;

export async function fetchEnvironments(companyId: string, signal?: AbortSignal) {
  return (await apiFetch(environmentsPath(companyId), { schema: EnvironmentList, ...(signal ? { signal } : {}) })).items;
}

export async function fetchEnvironmentCapabilities(companyId: string, signal?: AbortSignal) {
  return apiFetch(`${environmentsPath(companyId)}/capabilities`, { schema: EnvironmentCapabilitiesSchema, ...(signal ? { signal } : {}) });
}

export async function fetchEnvironmentLeases(companyId: string, id: string, signal?: AbortSignal) {
  return (await apiFetch(`${onePath(companyId, id)}/leases`, { schema: EnvironmentLeaseList, ...(signal ? { signal } : {}) })).items;
}

export async function fetchEnvironmentDeleteImpact(companyId: string, id: string, signal?: AbortSignal) {
  return apiFetch(`${onePath(companyId, id)}/delete-impact`, { schema: EnvironmentDeleteImpact, ...(signal ? { signal } : {}) });
}

export const createEnvironment = (companyId: string, body: EnvironmentCreate): Promise<Environment> =>
  apiFetch(environmentsPath(companyId), { method: "POST", body, schema: Environment });

export const patchEnvironment = (companyId: string, id: string, body: EnvironmentPatch): Promise<Environment> =>
  apiFetch(onePath(companyId, id), { method: "PATCH", body, schema: Environment });

export const deleteEnvironment = (companyId: string, id: string): Promise<void> => apiFetch(onePath(companyId, id), { method: "DELETE" });

/** A saved environment's own probe; the answer is remembered on the row, so the list refreshes with it. */
export const probeEnvironment = (companyId: string, id: string): Promise<EnvironmentProbeResult> =>
  apiFetch(`${onePath(companyId, id)}/probe`, { method: "POST", body: {}, schema: EnvironmentProbeResult });

/** The same question about a draft, so the create form can answer before anything is stored. */
export const probeEnvironmentDraft = (companyId: string, body: EnvironmentProbeConfig): Promise<EnvironmentProbeResult> =>
  apiFetch(`${environmentsPath(companyId)}/probe-config`, { method: "POST", body, schema: EnvironmentProbeResult });

/**
 * A lease is reachable by its own id and not only through its environment, because a lease deliberately outlives
 * the environment it was taken in. Ending one by hand is what an operator does with a sandbox the reaper gave up
 * on, which is the one row on this page that is costing money.
 */
export const releaseEnvironmentLease = (companyId: string, leaseId: string): Promise<EnvironmentLease> =>
  apiFetch(`/companies/${companyId}/environment-leases/${leaseId}/release`, { method: "POST", body: {}, schema: EnvironmentLease });

export function inheritedEnvironment(environments: Environment[], harness: HarnessDriverSupport | null) {
  const companyDefault = environments.find(environment => environment.isDefault);
  if (!companyDefault || (harness && needsLocalEnvironment(companyDefault.driver, driver => harness.drivers[driver] === "supported"))) {
    return environments.find(environment => environment.driver === "local");
  }
  return companyDefault;
}

export function useEnvironments(companyId: string) {
  return useQuery({ queryKey: queryKeys.environments(companyId), queryFn: ({ signal }) => fetchEnvironments(companyId, signal) });
}

export function useEnvironmentCapabilities(companyId: string) {
  return useQuery({ queryKey: queryKeys.environmentCapabilities(companyId), queryFn: ({ signal }) => fetchEnvironmentCapabilities(companyId, signal) });
}

export function useEnvironmentLeases(companyId: string, id: string | null) {
  return useQuery({
    queryKey: queryKeys.environmentLeases(companyId, id ?? "none"),
    queryFn: ({ signal }) => fetchEnvironmentLeases(companyId, id!, signal),
    enabled: id !== null,
  });
}

export function useEnvironmentDeleteImpact(companyId: string, id: string | null, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.environmentDeleteImpact(companyId, id ?? "none"),
    queryFn: ({ signal }) => fetchEnvironmentDeleteImpact(companyId, id!, signal),
    enabled: enabled && id !== null,
  });
}

/** One invalidation for every mutation: an environment changes the list, and an agent's placement reads from it. */
function useEnvironmentInvalidation(companyId: string) {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
}

export function useCreateEnvironment(companyId: string) {
  const invalidate = useEnvironmentInvalidation(companyId);
  return useMutation({ mutationFn: (body: EnvironmentCreate) => createEnvironment(companyId, body), onSuccess: invalidate });
}

export function useUpdateEnvironment(companyId: string) {
  const invalidate = useEnvironmentInvalidation(companyId);
  return useMutation({ mutationFn: ({ id, patch }: { id: string; patch: EnvironmentPatch }) => patchEnvironment(companyId, id, patch), onSuccess: invalidate });
}

export function useDeleteEnvironment(companyId: string) {
  const invalidate = useEnvironmentInvalidation(companyId);
  return useMutation({ mutationFn: (id: string) => deleteEnvironment(companyId, id), onSuccess: invalidate });
}

export function useProbeEnvironment(companyId: string) {
  const invalidate = useEnvironmentInvalidation(companyId);
  return useMutation({ mutationFn: (id: string) => probeEnvironment(companyId, id), onSuccess: invalidate });
}

/** No invalidation: a draft probe stores nothing, which is the whole point of it. */
export function useProbeEnvironmentDraft(companyId: string) {
  return useMutation({ mutationFn: (body: EnvironmentProbeConfig) => probeEnvironmentDraft(companyId, body) });
}

export function useReleaseEnvironmentLease(companyId: string) {
  const invalidate = useEnvironmentInvalidation(companyId);
  return useMutation({ mutationFn: (leaseId: string) => releaseEnvironmentLease(companyId, leaseId), onSuccess: invalidate });
}

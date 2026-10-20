import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ConnectionGrant,
  ConnectionGrantList,
  ToolApplication,
  ToolApplicationList,
  ToolCatalogEntry,
  ToolCatalogEntryList,
  ToolCatalogRefresh,
  ToolConnection,
  ToolConnectionList,
  type ConnectionGrantCreate,
  type ToolApplicationCreate,
  type ToolConnectionCreate,
  type ToolRiskLevel,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * The operator's side of the tool-access model. A connection names its credential by key (`credentialKeys`) and
 * never carries a value, in either direction — the server resolves the key at the moment of a call.
 */

const connectionsPath = (companyId: string) => `/companies/${companyId}/tool-connections`;
const connectionPath = (companyId: string, connectionId: string) => `${connectionsPath(companyId)}/${connectionId}`;

export async function fetchToolConnections(companyId: string, signal?: AbortSignal) {
  return (await apiFetch(connectionsPath(companyId), { schema: ToolConnectionList, ...(signal ? { signal } : {}) })).items;
}

export function fetchToolConnection(companyId: string, connectionId: string, signal?: AbortSignal) {
  return apiFetch(connectionPath(companyId, connectionId), { schema: ToolConnection, ...(signal ? { signal } : {}) });
}

export async function fetchToolCatalog(companyId: string, connectionId: string, signal?: AbortSignal) {
  return (await apiFetch(`${connectionPath(companyId, connectionId)}/catalog`, { schema: ToolCatalogEntryList, ...(signal ? { signal } : {}) })).items;
}

export async function fetchConnectionGrants(companyId: string, connectionId: string, signal?: AbortSignal) {
  return (await apiFetch(`${connectionPath(companyId, connectionId)}/grants`, { schema: ConnectionGrantList, ...(signal ? { signal } : {}) })).items;
}

export async function fetchToolApplications(companyId: string, signal?: AbortSignal) {
  return (await apiFetch(`/companies/${companyId}/tool-applications`, { schema: ToolApplicationList, ...(signal ? { signal } : {}) })).items;
}

export const createToolApplication = (companyId: string, body: ToolApplicationCreate): Promise<ToolApplication> =>
  apiFetch(`/companies/${companyId}/tool-applications`, { method: "POST", body, schema: ToolApplication });

export const createToolConnection = (companyId: string, body: ToolConnectionCreate): Promise<ToolConnection> =>
  apiFetch(connectionsPath(companyId), { method: "POST", body, schema: ToolConnection });

export const refreshToolCatalog = (companyId: string, connectionId: string): Promise<ToolCatalogRefresh> =>
  apiFetch(`${connectionPath(companyId, connectionId)}/catalog/refresh`, { method: "POST", body: {}, schema: ToolCatalogRefresh });

export const patchCatalogEntry = (companyId: string, connectionId: string, entryId: string, patch: { riskLevel?: ToolRiskLevel }): Promise<ToolCatalogEntry> =>
  apiFetch(`${connectionPath(companyId, connectionId)}/catalog/${entryId}`, { method: "PATCH", body: patch, schema: ToolCatalogEntry });

export const createConnectionGrant = (companyId: string, connectionId: string, body: ConnectionGrantCreate): Promise<ConnectionGrant> =>
  apiFetch(`${connectionPath(companyId, connectionId)}/grants`, { method: "POST", body, schema: ConnectionGrant });

export const revokeConnectionGrant = (companyId: string, connectionId: string, grantId: string): Promise<void> =>
  apiFetch(`${connectionPath(companyId, connectionId)}/grants/${grantId}`, { method: "DELETE" });

export function useToolConnections(companyId: string) {
  return useQuery({ queryKey: queryKeys.toolConnections(companyId), queryFn: ({ signal }) => fetchToolConnections(companyId, signal) });
}

export function useToolConnection(companyId: string, connectionId: string) {
  return useQuery({ queryKey: queryKeys.toolConnection(companyId, connectionId), queryFn: ({ signal }) => fetchToolConnection(companyId, connectionId, signal) });
}

export function useToolCatalog(companyId: string, connectionId: string) {
  return useQuery({ queryKey: queryKeys.toolCatalog(companyId, connectionId), queryFn: ({ signal }) => fetchToolCatalog(companyId, connectionId, signal) });
}

export function useConnectionGrants(companyId: string, connectionId: string) {
  return useQuery({ queryKey: queryKeys.toolGrants(companyId, connectionId), queryFn: ({ signal }) => fetchConnectionGrants(companyId, connectionId, signal) });
}

export function useToolApplications(companyId: string) {
  return useQuery({ queryKey: queryKeys.toolApplications(companyId), queryFn: ({ signal }) => fetchToolApplications(companyId, signal) });
}

export function useCreateToolConnection(companyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ToolConnectionCreate) => createToolConnection(companyId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.toolConnections(companyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.toolApplications(companyId) });
    },
  });
}

export function useRefreshToolCatalog(companyId: string, connectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => refreshToolCatalog(companyId, connectionId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.toolCatalog(companyId, connectionId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.toolConnection(companyId, connectionId) });
    },
  });
}

export function usePatchCatalogEntry(companyId: string, connectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ entryId, riskLevel }: { entryId: string; riskLevel: ToolRiskLevel }) => patchCatalogEntry(companyId, connectionId, entryId, { riskLevel }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.toolCatalog(companyId, connectionId) }),
  });
}

export function useCreateConnectionGrant(companyId: string, connectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ConnectionGrantCreate) => createConnectionGrant(companyId, connectionId, body),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.toolGrants(companyId, connectionId) }),
  });
}

export function useRevokeConnectionGrant(companyId: string, connectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (grantId: string) => revokeConnectionGrant(companyId, connectionId, grantId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.toolGrants(companyId, connectionId) }),
  });
}

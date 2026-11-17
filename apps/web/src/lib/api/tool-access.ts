import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AgentToolSwitch,
  AgentToolSwitchList,
  ComposioToolkitList,
  ConnectionGrant,
  ConnectionGrantList,
  ToolApplicationList,
  ToolCatalogEntry,
  ToolCatalogEntryList,
  ToolCatalogRefresh,
  ToolConnection,
  ToolConnectionList,
  ToolInvocationList,
  ToolPolicy,
  ToolPolicyList,
  ToolPolicyTestResult,
  ToolProfileList,
  ToolScope,
  ToolScopeList,
  type ConnectionGrantCreate,
  type ToolActionApprove,
  type ToolPolicyCreate,
  type ToolPolicyTest,
  type ToolRiskLevel,
  type ToolScopePut,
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


export const patchToolConnection = (companyId: string, connectionId: string, patch: { enabled?: boolean; status?: "draft" | "active" | "disabled" | "error" }): Promise<ToolConnection> =>
  apiFetch(connectionPath(companyId, connectionId), { method: "PATCH", body: patch, schema: ToolConnection });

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

/** The Composio toolkits a connection reaches, each with the prefix of its tool slugs. Empty for any other connection. */
export function useComposioToolkits(companyId: string, connectionId: string | null) {
  return useQuery({
    queryKey: queryKeys.composioToolkits(companyId, connectionId ?? ""),
    queryFn: async ({ signal }) => (await apiFetch(`${connectionPath(companyId, connectionId ?? "")}/composio-toolkits`, { schema: ComposioToolkitList, signal })).items,
    enabled: connectionId !== null,
  });
}

export function useConnectionGrants(companyId: string, connectionId: string) {
  return useQuery({ queryKey: queryKeys.toolGrants(companyId, connectionId), queryFn: ({ signal }) => fetchConnectionGrants(companyId, connectionId, signal) });
}

export function useToolApplications(companyId: string) {
  return useQuery({ queryKey: queryKeys.toolApplications(companyId), queryFn: ({ signal }) => fetchToolApplications(companyId, signal) });
}

/**
 * Turning a connection on is the last step of connecting one: a connection is created as a draft and disabled on
 * purpose, so nothing can call it before its catalog has been read and the operator has looked at it. This is the
 * control that ends that, and it is the only thing in the web that writes `enabled`.
 */
export function usePatchToolConnection(companyId: string, connectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: { enabled?: boolean; status?: "draft" | "active" | "disabled" | "error" }) => patchToolConnection(companyId, connectionId, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.toolConnection(companyId, connectionId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.toolConnections(companyId) });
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

// ---------------------------------------------------------------------------
// P5a Task 14: the rulebook, who gets what, the audit trail, and a call waiting on the operator.
// ---------------------------------------------------------------------------

const policiesPath = (companyId: string) => `/companies/${companyId}/tool-policies`;

export async function fetchToolPolicies(companyId: string, signal?: AbortSignal) {
  return (await apiFetch(policiesPath(companyId), { schema: ToolPolicyList, ...(signal ? { signal } : {}) })).items;
}

/** The remembered permissions, which the rulebook deliberately does not mix in: they are yeses, not rules someone wrote. */
export async function fetchTrustRules(companyId: string, signal?: AbortSignal) {
  return (await apiFetch(`${policiesPath(companyId)}/trust-rules`, { schema: ToolPolicyList, ...(signal ? { signal } : {}) })).items;
}

export async function fetchToolProfiles(companyId: string, signal?: AbortSignal) {
  return (await apiFetch(`/companies/${companyId}/tool-profiles`, { schema: ToolProfileList, ...(signal ? { signal } : {}) })).items;
}

/** What this agent may call right now, as the catalog rows it will see. The same answer the agent's own door gives. */
export async function fetchToolsForAgent(companyId: string, agentId: string, signal?: AbortSignal) {
  return (await apiFetch(`/companies/${companyId}/tool-profiles/effective/agents/${agentId}`, { schema: ToolCatalogEntryList, ...(signal ? { signal } : {}) })).items;
}

export async function fetchToolInvocations(companyId: string, filters: { connectionId?: string | undefined; limit?: number | undefined } = {}, signal?: AbortSignal) {
  const query = new URLSearchParams();
  if (filters.connectionId) query.set("connectionId", filters.connectionId);
  query.set("limit", String(filters.limit ?? 50));
  return (await apiFetch(`/companies/${companyId}/tool-invocations?${query.toString()}`, { schema: ToolInvocationList, ...(signal ? { signal } : {}) })).items;
}

export const createToolPolicy = (companyId: string, body: ToolPolicyCreate): Promise<ToolPolicy> => apiFetch(policiesPath(companyId), { method: "POST", body, schema: ToolPolicy });
export const deleteToolPolicy = (companyId: string, policyId: string): Promise<void> => apiFetch(`${policiesPath(companyId)}/${policyId}`, { method: "DELETE" });
export const reorderToolPolicies = (companyId: string, policyIds: string[]): Promise<unknown> => apiFetch(`${policiesPath(companyId)}/reorder`, { method: "POST", body: { policyIds }, schema: ToolPolicyList });
export const revokeTrustRule = (companyId: string, policyId: string): Promise<void> => apiFetch(`${policiesPath(companyId)}/${policyId}/revoke`, { method: "POST", body: {} });

/** What would happen, run through the same decision the real call runs — so the answer cannot be a convincing imitation. */
export const testToolPolicies = (companyId: string, body: ToolPolicyTest): Promise<ToolPolicyTestResult> => apiFetch(`${policiesPath(companyId)}/test`, { method: "POST", body, schema: ToolPolicyTestResult });

/**
 * A call waiting on the operator is answered at the tool door, not the generic approval route: only this one carries
 * the "don't ask me again" flag, and only this one makes the call with the arguments that were signed.
 */
export const approveToolAction = (companyId: string, requestId: string, body: ToolActionApprove): Promise<unknown> =>
  apiFetch(`/companies/${companyId}/tool-action-requests/${requestId}/approve`, { method: "POST", body });
export const rejectToolAction = (companyId: string, requestId: string): Promise<unknown> => apiFetch(`/companies/${companyId}/tool-action-requests/${requestId}/reject`, { method: "POST", body: {} });

export function useToolPolicies(companyId: string) {
  return useQuery({ queryKey: queryKeys.toolPolicies(companyId), queryFn: ({ signal }) => fetchToolPolicies(companyId, signal) });
}

export function useTrustRules(companyId: string) {
  return useQuery({ queryKey: queryKeys.toolTrustRules(companyId), queryFn: ({ signal }) => fetchTrustRules(companyId, signal) });
}

export function useToolProfiles(companyId: string) {
  return useQuery({ queryKey: queryKeys.toolProfiles(companyId), queryFn: ({ signal }) => fetchToolProfiles(companyId, signal) });
}

export function useToolsForAgent(companyId: string, agentId: string, enabled = true) {
  return useQuery({ queryKey: queryKeys.toolsForAgent(companyId, agentId), queryFn: ({ signal }) => fetchToolsForAgent(companyId, agentId, signal), enabled });
}

export function useToolInvocations(companyId: string, filters: { connectionId?: string | undefined; limit?: number | undefined } = {}) {
  return useQuery({ queryKey: queryKeys.toolInvocations(companyId, filters), queryFn: ({ signal }) => fetchToolInvocations(companyId, filters, signal) });
}

/** One invalidation of the company covers the rulebook, the remembered permissions, the audit trail and the inbox. */
function useToolMutation<T>(companyId: string, mutationFn: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }) });
}

export const useCreateToolPolicy = (companyId: string) => useToolMutation(companyId, (body: ToolPolicyCreate) => createToolPolicy(companyId, body));
export const useDeleteToolPolicy = (companyId: string) => useToolMutation(companyId, (policyId: string) => deleteToolPolicy(companyId, policyId));
export const useReorderToolPolicies = (companyId: string) => useToolMutation(companyId, (policyIds: string[]) => reorderToolPolicies(companyId, policyIds));
export const useRevokeTrustRule = (companyId: string) => useToolMutation(companyId, (policyId: string) => revokeTrustRule(companyId, policyId));
export const useApproveToolAction = (companyId: string) => useToolMutation(companyId, ({ requestId, body }: { requestId: string; body: ToolActionApprove }) => approveToolAction(companyId, requestId, body));
export const useRejectToolAction = (companyId: string) => useToolMutation(companyId, (requestId: string) => rejectToolAction(companyId, requestId));

export function useTestToolPolicies(companyId: string) {
  return useMutation({ mutationFn: (body: ToolPolicyTest) => testToolPolicies(companyId, body) });
}

// ---------------------------------------------------------------------------
// Who can reach each tool: the scope of a tool on a connection, and the switch that turns one agent off for it.
// ---------------------------------------------------------------------------

export function useToolScopes(companyId: string, connectionId: string) {
  return useQuery({
    queryKey: queryKeys.toolScopes(companyId, connectionId),
    queryFn: async ({ signal }) => (await apiFetch(`${connectionPath(companyId, connectionId)}/scopes`, { schema: ToolScopeList, signal })).items,
  });
}

/** Set who can use one tool of a connection. The agents' tool lists change with it, so the company refreshes. */
export function usePutToolScope(companyId: string, connectionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ identity, body }: { identity: string; body: ToolScopePut }) => apiFetch(`${connectionPath(companyId, connectionId)}/scopes/${encodeURIComponent(identity)}`, { method: "PUT", body, schema: ToolScope }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
  });
}

export function useAgentToolSwitches(companyId: string, agentId: string) {
  return useQuery({
    queryKey: queryKeys.agentToolSwitches(companyId, agentId),
    queryFn: async ({ signal }) => (await apiFetch(`/companies/${companyId}/agents/${agentId}/tool-switches`, { schema: AgentToolSwitchList, signal })).items,
  });
}

/** Turn one agent off or on for one tool. The tool's scope does not change. The agent's tool list refreshes. */
export function usePutAgentToolSwitch(companyId: string, agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ connectionId, identity, on }: { connectionId: string; identity: string; on: boolean }) =>
      apiFetch(`/companies/${companyId}/agents/${agentId}/tool-switches/${connectionId}/${encodeURIComponent(identity)}`, { method: "PUT", body: { on }, schema: AgentToolSwitch }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentToolSwitches(companyId, agentId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.toolsForAgent(companyId, agentId) });
    },
  });
}

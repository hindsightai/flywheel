"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AccessRequest, ConnectTaskView, ConnectorConnectResult, Id, KindTools, PendingConnect, ToolWays, type ConnectTaskConnection, type PendingConnectCreate } from "@hindsight-os/shared";
import { ApiClientError, apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * The ways to connect a tool, the tools of a kind, the connect task, and the pending connect.
 *
 * The server ranks the ways. The web draws them in the order it gets them.
 */

export function useKindTools(companyId: string, kind: string, suggested: string | null, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.kindTools(companyId, kind, suggested),
    queryFn: ({ signal }) =>
      apiFetch(`/companies/${companyId}/connector-kinds/${encodeURIComponent(kind)}/tools${suggested ? `?suggested=${encodeURIComponent(suggested)}` : ""}`, { schema: KindTools, signal }),
    enabled: (options.enabled ?? true) && companyId !== "",
  });
}

export function useToolWays(companyId: string, identity: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.toolWays(companyId, identity),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/connectors/${encodeURIComponent(identity)}/ways`, { schema: ToolWays, signal }),
    enabled: (options.enabled ?? true) && companyId !== "" && identity !== "",
  });
}

/**
 * The connect task. The server asks Composio about the kind's tools on each read.
 *
 * `poll` reads it every 3 seconds, while the person signs in on the aggregator's page. The read also runs when
 * the person comes back to the window.
 */
export function useConnectTask(companyId: string, taskId: string, poll = false) {
  return useQuery({
    queryKey: queryKeys.connectTask(companyId, taskId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/connect`, { schema: ConnectTaskView, signal }),
    refetchInterval: poll ? 3_000 : false,
    refetchOnWindowFocus: true,
  });
}

/** The tool the person picks for a connect task. The answer is the task view with the pick. */
export function usePickConnectTool(companyId: string, taskId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (identity: string) => apiFetch(`/companies/${companyId}/tasks/${taskId}/connect`, { method: "PUT", body: { identity }, schema: ConnectTaskView }),
    onSuccess: (view) => client.setQueryData(queryKeys.connectTask(companyId, taskId), view),
    onError: (err) => toastError(err),
  });
}

/**
 * The connection the team of a connect task uses: one aggregator account, or the browser login. The server checks
 * it and writes it into the team's answers document. The answer is the task view with the connection.
 */
export function useSetConnectTaskConnection(companyId: string, taskId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: Omit<ConnectTaskConnection, "account"> & { account?: string | null }) =>
      apiFetch(`/companies/${companyId}/tasks/${taskId}/connect/connection`, { method: "PUT", body, schema: ConnectTaskView }),
    onSuccess: (view) => client.setQueryData(queryKeys.connectTask(companyId, taskId), view),
    onError: (err) => toastError(err),
  });
}

/** A sign-in request for the browser way of a connect task. A closed task has none pending, so the server raises one. */
export function useRaiseConnectSignIn(companyId: string, taskId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (identity: string) => apiFetch(`/companies/${companyId}/tasks/${taskId}/connect/sign-in-request`, { method: "POST", body: { identity }, schema: AccessRequest }),
    onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.accessRequests(companyId) }),
    onError: (err) => toastError(err),
  });
}

/** Save a connect through an aggregator that the organization does not hold yet. */
export function useCreatePendingConnect(companyId: string) {
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: PendingConnectCreate) => apiFetch(`/companies/${companyId}/pending-connects`, { method: "POST", body, schema: PendingConnect }),
    onError: (err) => toastError(err),
  });
}

/**
 * A pending connect and the tool's status now.
 *
 * With `poll`, it reads again every 3 seconds. A 404 means the connect expired or finished, so the poll stops.
 * The id comes from the address, so the hook reads nothing when the id is not a uuid.
 */
export function usePendingConnect(companyId: string, id: string | null, options: { poll?: boolean } = {}) {
  const valid = id !== null && Id.safeParse(id).success;
  return useQuery({
    queryKey: queryKeys.pendingConnect(companyId, id ?? ""),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/pending-connects/${encodeURIComponent(id ?? "")}`, { schema: PendingConnect, signal }),
    enabled: companyId !== "" && valid,
    retry: false,
    refetchInterval: (query) => {
      if (!options.poll) return false;
      if (query.state.error instanceof ApiClientError && query.state.error.status === 404) return false;
      if (query.state.data?.status === "connected") return false;
      return 3000;
    },
  });
}

/** Connect the tool of a pending connect, now that the aggregator is set up. Only the person who made it can. */
export function useFinishPendingConnect(companyId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/companies/${companyId}/pending-connects/${encodeURIComponent(id)}/finish`, { method: "POST", schema: ConnectorConnectResult }),
    onSuccess: (result) => {
      if (result.status === "connected") {
        void client.invalidateQueries({ queryKey: queryKeys.toolConnections(companyId) });
        void client.invalidateQueries({ queryKey: ["company", companyId, "connectors"] });
      }
    },
    onError: (err) => toastError(err),
  });
}

"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PublicMcpGrantList, PublicMcpSubscription, PublicMcpSubscriptionList } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";

/** The assistants people have connected to this company over the public MCP door, and what each is subscribed to. */
export function usePublicMcpGrants(companyId: string) {
  return useQuery({ queryKey: ["company", companyId, "public-mcp", "grants"], queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/public-mcp/connections`, { schema: PublicMcpGrantList, signal }) });
}
export function useRevokePublicMcpGrant(companyId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/companies/${companyId}/public-mcp/connections/${id}`, { method: "DELETE" }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["company", companyId, "public-mcp"] }),
    onError: (err) => toastError(err),
  });
}
export function usePublicMcpSubscriptions(companyId: string) {
  return useQuery({ queryKey: ["company", companyId, "public-mcp", "subscriptions"], queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/public-mcp/subscriptions`, { schema: PublicMcpSubscriptionList, signal }) });
}
export function useStopPublicMcpSubscription(companyId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/companies/${companyId}/public-mcp/subscriptions/${id}`, { method: "DELETE", schema: PublicMcpSubscription }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["company", companyId, "public-mcp"] }),
    onError: (err) => toastError(err),
  });
}

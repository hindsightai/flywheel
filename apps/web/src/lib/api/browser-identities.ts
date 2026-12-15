"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BrowserIdentity, BrowserIdentityList, BrowserSignIn, type BrowserIdentityCreate } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";

const key = (companyId: string, connectionId: string) => ["company", companyId, "tool-connections", connectionId, "browser-identities"] as const;

/** The saved logins a self-hosted browser connection holds: names, sites, and whether each still holds. Never a value. */
export function useBrowserIdentities(companyId: string, connectionId: string, enabled = true, refetchInterval: number | false = false, taskId?: string) {
  return useQuery({ queryKey: [...key(companyId, connectionId), taskId ?? null], queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-identities${taskId ? `?taskId=${encodeURIComponent(taskId)}` : ""}`, { schema: BrowserIdentityList, signal }), enabled, refetchInterval });
}
export function useBrowserIdentityInventory(companyId: string, connectionId: string, enabled = true) {
  return useQuery({ queryKey: [...key(companyId, connectionId), "inventory"], enabled,
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-identities?inventory=1`, { schema: BrowserIdentityList, signal }),
  });
}
export function useCreateBrowserIdentity(companyId: string, connectionId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: BrowserIdentityCreate) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-identities`, { method: "POST", body, schema: BrowserIdentity }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["company", companyId, "tool-connections", connectionId] }),
    onError: (err) => toastError(err),
  });
}
export function useDeleteBrowserIdentity(companyId: string, connectionId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (identityId: string) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-identities/${identityId}`, { method: "DELETE" }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["company", companyId, "tool-connections", connectionId] }),
    onError: (err) => toastError(err),
  });
}
export function useCheckBrowserIdentity(companyId: string, connectionId: string, taskId?: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (identityId: string) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-identities/${identityId}/check${taskId ? `?taskId=${encodeURIComponent(taskId)}` : ""}`, { method: "POST", body: {}, schema: BrowserIdentity }),
    onSuccess: () => void client.invalidateQueries({ queryKey: key(companyId, connectionId) }),
    onError: (err) => toastError(err),
  });
}
/** Where to go to sign in: a browser on the company's sign-in task, already at the site. */
export function useSignInBrowserIdentity(companyId: string, connectionId: string, taskId?: string) {
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (identityId: string) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-identities/${identityId}/sign-in${taskId ? `?taskId=${encodeURIComponent(taskId)}` : ""}`, { method: "POST", body: {}, schema: BrowserSignIn }),
    onError: (err) => toastError(err),
  });
}

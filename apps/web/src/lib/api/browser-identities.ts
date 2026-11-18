"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BrowserIdentity, BrowserIdentityList, BrowserSignIn, type BrowserIdentityCreate, type BrowserIdentityPatch, type BrowserSaveLogin } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";

const key = (companyId: string, connectionId: string) => ["company", companyId, "tool-connections", connectionId, "browser-identities"] as const;

/** The saved logins a self-hosted browser connection holds: names, sites, and whether each still holds. Never a value. */
export function useBrowserIdentities(companyId: string, connectionId: string, enabled = true, refetchInterval: number | false = false) {
  return useQuery({ queryKey: key(companyId, connectionId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-identities`, { schema: BrowserIdentityList, signal }), enabled, refetchInterval });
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
export function usePatchBrowserIdentity(companyId: string, connectionId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ identityId, patch }: { identityId: string; patch: BrowserIdentityPatch }) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-identities/${identityId}`, { method: "PATCH", body: patch, schema: BrowserIdentity }),
    onSuccess: () => void client.invalidateQueries({ queryKey: key(companyId, connectionId) }),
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
export function useCheckBrowserIdentity(companyId: string, connectionId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (identityId: string) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-identities/${identityId}/check`, { method: "POST", body: {}, schema: BrowserIdentity }),
    onSuccess: () => void client.invalidateQueries({ queryKey: key(companyId, connectionId) }),
    onError: (err) => toastError(err),
  });
}
/** Where to go to sign in: a browser on the company's sign-in task, already at the site. */
export function useSignInBrowserIdentity(companyId: string, connectionId: string) {
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (identityId: string) => apiFetch(`/companies/${companyId}/tool-connections/${connectionId}/browser-identities/${identityId}/sign-in`, { method: "POST", body: {}, schema: BrowserSignIn }),
    onError: (err) => toastError(err),
  });
}
/** The person signed in through the live view: keep it. */
export function useSaveBrowserLogin(companyId: string, taskId: string) {
  const client = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ browserId, body }: { browserId: string; body: BrowserSaveLogin }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/browsers/${browserId}/save-login`, { method: "POST", body, schema: BrowserIdentity }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["company", companyId] }),
    onError: (err) => toastError(err),
  });
}

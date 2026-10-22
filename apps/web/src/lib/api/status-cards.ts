"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { StatusCard, StatusCardList, StatusCardRefresh, type StatusCardCreate, type StatusCardPatch } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function useStatusCards(companyId: string) {
  return useQuery({ queryKey: queryKeys.statusCards(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/status-cards`, { schema: StatusCardList, signal }) });
}

export function useCreateStatusCard(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: StatusCardCreate) => apiFetch(`/companies/${companyId}/status-cards`, { method: "POST", body, schema: StatusCard }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.statusCards(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function usePatchStatusCard(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ cardId, patch }: { cardId: string; patch: StatusCardPatch }) => apiFetch(`/companies/${companyId}/status-cards/${cardId}`, { method: "PATCH", body: patch, schema: StatusCard }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.statusCards(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useArchiveStatusCard(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (cardId: string) => apiFetch(`/companies/${companyId}/status-cards/${cardId}`, { method: "DELETE" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.statusCards(companyId) }),
    onError: (err) => toastError(err),
  });
}

/** Look again now. The card is a watcher, and "what changed since I last looked" is the whole question. */
export function useRefreshStatusCard(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (cardId: string) => apiFetch(`/companies/${companyId}/status-cards/${cardId}/refresh`, { method: "POST", schema: StatusCardRefresh }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.statusCards(companyId) }),
    onError: (err) => toastError(err),
  });
}

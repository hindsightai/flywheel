"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Asset, FolderList, Label, LabelList, TaskAttachment, TaskAttachmentList, type FolderCreate, type FolderKind, type FolderPatch, type LabelCreate } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function useLabels(companyId: string) {
  return useQuery({ queryKey: queryKeys.labels(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/labels`, { schema: LabelList, signal }) });
}

export function useCreateLabel(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: LabelCreate) => apiFetch(`/companies/${companyId}/labels`, { method: "POST", body, schema: Label }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.labels(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useDeleteLabel(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (labelId: string) => apiFetch(`/companies/${companyId}/labels/${labelId}`, { method: "DELETE" }),
    // Deleting a label takes it off every task, so the tasks go stale too.
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

/**
 * One task's labels.
 *
 * A request of its own rather than a field on `Task`: labels would otherwise be a join on the board's own
 * query, which is the hottest one in the product, to render something only the task page shows.
 */
export function useTaskLabels(companyId: string, taskId: string) {
  return useQuery({
    queryKey: queryKeys.taskLabels(companyId, taskId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/labels`, { schema: LabelList, signal }),
  });
}

/** A set, not one at a time: the control is a multi-select and should not make the page compute a diff. */
export function useSetTaskLabels(companyId: string, taskId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (labelIds: string[]) => apiFetch(`/companies/${companyId}/tasks/${taskId}/labels`, { method: "PUT", body: { labelIds }, schema: LabelList }),
    onSuccess: (listing) => {
      queryClient.setQueryData(queryKeys.taskLabels(companyId, taskId), listing);
      void queryClient.invalidateQueries({ queryKey: queryKeys.labels(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useTaskAttachments(companyId: string, taskId: string) {
  return useQuery({
    queryKey: queryKeys.taskAttachments(companyId, taskId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/attachments`, { schema: TaskAttachmentList, signal }),
  });
}

/**
 * Upload, then attach: two requests on purpose.
 *
 * The bytes and the link are different facts, and an upload that succeeded while the attach failed should
 * leave a file the operator can attach again rather than bytes nobody can reach. `multipart/form-data`
 * rather than base64 in JSON — a 25 MB file becomes 34 MB of string that is held in memory twice.
 */
export function useAttachFile(companyId: string, taskId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.set("file", file);
      const uploaded = await fetch(`/api/v1/companies/${companyId}/assets`, { method: "POST", body: form });
      if (!uploaded.ok) throw await uploaded.json().catch(() => new Error("upload failed"));
      const asset = Asset.parse(await uploaded.json());
      return apiFetch(`/companies/${companyId}/tasks/${taskId}/attachments`, { method: "POST", body: { assetId: asset.id, commentId: null }, schema: TaskAttachment });
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.taskAttachments(companyId, taskId) }),
    onError: (err) => toastError(err),
  });
}

export function useDetachFile(companyId: string, taskId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (attachmentId: string) => apiFetch(`/companies/${companyId}/tasks/${taskId}/attachments/${attachmentId}`, { method: "DELETE" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.taskAttachments(companyId, taskId) }),
    onError: (err) => toastError(err),
  });
}

export function useFolders(companyId: string, kind: FolderKind) {
  return useQuery({
    queryKey: queryKeys.folders(companyId, kind),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/folders?kind=${kind}`, { schema: FolderList, signal }),
  });
}

export function useCreateFolder(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: FolderCreate) => apiFetch(`/companies/${companyId}/folders`, { method: "POST", body }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.foldersRoot(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function usePatchFolder(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ folderId, patch }: { folderId: string; patch: FolderPatch }) => apiFetch(`/companies/${companyId}/folders/${folderId}`, { method: "PATCH", body: patch }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.foldersRoot(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useDeleteFolder(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (folderId: string) => apiFetch(`/companies/${companyId}/folders/${folderId}`, { method: "DELETE" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.foldersRoot(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function useMoveFolderItems(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ itemIds, toFolderId }: { itemIds: string[]; toFolderId: string | null }) =>
      apiFetch(`/companies/${companyId}/folders/items/move`, { method: "POST", body: { itemIds, toFolderId } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

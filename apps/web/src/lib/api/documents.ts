import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Document as DocumentRow,
  DocumentDetail,
  DocumentList,
  DocumentRevision,
  DocumentRevisionList,
  type DocumentCreateInput,
  type DocumentListItem,
  type DocumentOwnerQuery,
  type DocumentPatch,
  type DocumentRevise,
  type DocumentRevisionSummary,
} from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchDocuments(companyId: string, owner: DocumentOwnerQuery, signal?: AbortSignal): Promise<DocumentListItem[]> {
  const params = new URLSearchParams({ ownerKind: owner.ownerKind, ownerId: owner.ownerId });
  return (await apiFetch(`/companies/${companyId}/documents?${params.toString()}`, { schema: DocumentList, ...(signal ? { signal } : {}) })).items;
}

export function fetchDocument(companyId: string, documentId: string, signal?: AbortSignal): Promise<DocumentDetail> {
  return apiFetch(`/companies/${companyId}/documents/${documentId}`, { schema: DocumentDetail, ...(signal ? { signal } : {}) });
}

export function createDocument(companyId: string, input: DocumentCreateInput): Promise<DocumentDetail> {
  return apiFetch(`/companies/${companyId}/documents`, { method: "POST", body: input, schema: DocumentDetail });
}

export function reviseDocument(companyId: string, documentId: string, input: DocumentRevise): Promise<DocumentDetail> {
  return apiFetch(`/companies/${companyId}/documents/${documentId}`, { method: "PUT", body: input, schema: DocumentDetail });
}

export function renameDocument(companyId: string, documentId: string, patch: DocumentPatch): Promise<DocumentRow> {
  return apiFetch(`/companies/${companyId}/documents/${documentId}`, { method: "PATCH", body: patch, schema: DocumentRow });
}

export function deleteDocument(companyId: string, documentId: string): Promise<void> {
  return apiFetch(`/companies/${companyId}/documents/${documentId}`, { method: "DELETE" });
}

export async function fetchRevisions(companyId: string, documentId: string, signal?: AbortSignal): Promise<DocumentRevisionSummary[]> {
  return (await apiFetch(`/companies/${companyId}/documents/${documentId}/revisions`, { schema: DocumentRevisionList, ...(signal ? { signal } : {}) })).items;
}

export function fetchRevision(companyId: string, documentId: string, n: number, signal?: AbortSignal): Promise<DocumentRevision> {
  return apiFetch(`/companies/${companyId}/documents/${documentId}/revisions/${n}`, { schema: DocumentRevision, ...(signal ? { signal } : {}) });
}

/** The person puts an earlier body back. The server writes it as a new revision. */
export function restoreRevision(companyId: string, documentId: string, n: number): Promise<DocumentDetail> {
  return apiFetch(`/companies/${companyId}/documents/${documentId}/revisions/${n}/restore`, { method: "POST", schema: DocumentDetail });
}

export function useDocuments(companyId: string, owner: DocumentOwnerQuery, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.documents(companyId, owner.ownerKind, owner.ownerId), queryFn: ({ signal }) => fetchDocuments(companyId, owner, signal), enabled: options.enabled ?? true });
}

export function useDocument(companyId: string, documentId: string | null) {
  return useQuery({
    queryKey: queryKeys.document(companyId, documentId ?? ""),
    queryFn: ({ signal }) => fetchDocument(companyId, documentId ?? "", signal),
    enabled: documentId !== null,
  });
}

export function useRevisions(companyId: string, documentId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.revisions(companyId, documentId), queryFn: ({ signal }) => fetchRevisions(companyId, documentId, signal), enabled: options.enabled ?? true });
}

export function useRevision(companyId: string, documentId: string, n: number | null) {
  return useQuery({
    queryKey: queryKeys.revision(companyId, documentId, n ?? 0),
    queryFn: ({ signal }) => fetchRevision(companyId, documentId, n ?? 0, signal),
    enabled: n !== null,
  });
}

export function useCreateDocument(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: DocumentCreateInput) => createDocument(companyId, input),
    onSuccess: (created) => {
      queryClient.setQueryData(queryKeys.document(companyId, created.id), created);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useReviseDocument(companyId: string, documentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: DocumentRevise) => reviseDocument(companyId, documentId, input),
    onSuccess: (revised) => {
      queryClient.setQueryData(queryKeys.document(companyId, documentId), revised);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useRenameDocument(companyId: string, documentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: DocumentPatch) => renameDocument(companyId, documentId, patch),
    onSuccess: (renamed) => {
      queryClient.setQueryData<DocumentDetail>(queryKeys.document(companyId, documentId), (prev) => (prev ? { ...prev, ...renamed } : prev));
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useDeleteDocument(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (documentId: string) => deleteDocument(companyId, documentId),
    onSuccess: (_void, documentId) => {
      queryClient.removeQueries({ queryKey: queryKeys.document(companyId, documentId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function useRestoreRevision(companyId: string, documentId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (n: number) => restoreRevision(companyId, documentId, n),
    onSuccess: (restored) => {
      queryClient.setQueryData(queryKeys.document(companyId, documentId), restored);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

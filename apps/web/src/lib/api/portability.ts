"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CompanyExport, CompanyExportList, ExportPreview, FidelityReport, ImportJob, ImportJobList, ImportPreview, ImportResult, type ExportRequest, type ImportRequest } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function useFidelity(companyId: string) {
  return useQuery({ queryKey: queryKeys.fidelity(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/export/fidelity`, { schema: FidelityReport, signal }) });
}
export function useExports(companyId: string) {
  return useQuery({ queryKey: queryKeys.exports(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/exports`, { schema: CompanyExportList, signal }) });
}
export function usePreviewExport(companyId: string) {
  const toastError = useErrorToast();
  return useMutation({ mutationFn: (input: ExportRequest) => apiFetch(`/companies/${companyId}/exports/preview`, { method: "POST", body: input, schema: ExportPreview }), onError: (err) => toastError(err) });
}
export function useCreateExport(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: ExportRequest) => apiFetch(`/companies/${companyId}/exports`, { method: "POST", body: input, schema: CompanyExport }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.exports(companyId) }),
    onError: (err) => toastError(err),
  });
}
export function useImportJobs(companyId: string) {
  return useQuery({ queryKey: queryKeys.importJobs(companyId), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/import-jobs`, { schema: ImportJobList, signal }) });
}
export function useImportJob(companyId: string, jobId: string | null) {
  return useQuery({ queryKey: queryKeys.importJob(companyId, jobId ?? ""), queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/import-jobs/${jobId}`, { schema: ImportJob, signal }), enabled: jobId !== null });
}
export function usePreviewImport(companyId: string) {
  const toastError = useErrorToast();
  return useMutation({ mutationFn: (input: ImportRequest) => apiFetch(`/companies/${companyId}/imports/preview`, { method: "POST", body: input, schema: ImportPreview }), onError: (err) => toastError(err) });
}
export function useApplyImport(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: ImportRequest) => apiFetch(`/companies/${companyId}/imports/apply`, { method: "POST", body: input, schema: ImportResult }),
    // An import changes everything a company shows; one broad invalidation is cheaper than naming it all.
    onSuccess: () => void queryClient.invalidateQueries(),
    onError: (err) => toastError(err),
  });
}

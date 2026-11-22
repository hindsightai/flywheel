import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Company, CompanyList, type BrowserEgressPut, type CompanyCreateInput, type CompanyPatch } from "@hindsight-os/shared";
import { apiFetch, isApiError } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchCompanies(signal?: AbortSignal): Promise<Company[]> {
  return (await apiFetch("/companies", { schema: CompanyList, signal })).items;
}

export function fetchCompanyBySlug(slug: string, signal?: AbortSignal): Promise<Company> {
  return apiFetch(`/companies/by-slug/${encodeURIComponent(slug)}`, { schema: Company, signal });
}

export function createCompany(input: CompanyCreateInput): Promise<Company> {
  return apiFetch("/companies", { method: "POST", body: input, schema: Company });
}

export function patchCompany(companyId: string, patch: CompanyPatch): Promise<Company> {
  return apiFetch(`/companies/${companyId}`, { method: "PATCH", body: patch, schema: Company });
}

/** The company's browser egress proxy (P4b D6): the address goes to the vault, the answer is the company saying only that it is set. */
export function putBrowserEgress(companyId: string, input: BrowserEgressPut): Promise<Company> {
  return apiFetch(`/companies/${companyId}/browser-egress`, { method: "PUT", body: input, schema: Company });
}

export function deleteCompany(companyId: string, options: { deleteBank: boolean }): Promise<void> {
  return apiFetch(`/companies/${companyId}?deleteBank=${options.deleteBank ? "true" : "false"}`, { method: "DELETE" });
}

export function useCompanies() {
  return useQuery({ queryKey: queryKeys.companies, queryFn: ({ signal }) => fetchCompanies(signal) });
}

export function useCompanyBySlug(slug: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.companyBySlug(slug), queryFn: ({ signal }) => fetchCompanyBySlug(slug, signal), enabled: options.enabled ?? true });
}

export function useCreateCompany() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  const t = useTranslations("companies");
  return useMutation({
    mutationFn: createCompany,
    onSuccess: (created) => {
      queryClient.setQueryData(queryKeys.companyBySlug(created.slug), created);
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies });
    },
    // Spec §7: when the memory service is unreachable the UI says the company was not created, and nothing more technical.
    onError: (err) => (isApiError(err, "hindsight_unavailable") ? toast.error(t("notCreated")) : toastError(err)),
  });
}

export function usePatchCompany(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: CompanyPatch) => patchCompany(companyId, patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.companyBySlug(updated.slug), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies });
      void queryClient.invalidateQueries({ queryKey: queryKeys.companyMemory(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

export function usePutBrowserEgress(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: BrowserEgressPut) => putBrowserEgress(companyId, input),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.companyBySlug(updated.slug), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies });
    },
    onError: (err) => toastError(err),
  });
}

export function useDeleteCompany(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (options: { deleteBank: boolean }) => deleteCompany(companyId, options),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: queryKeys.company(companyId) });
      // The list and the by-slug entry both still hold the deleted company.
      void queryClient.invalidateQueries({ queryKey: queryKeys.companiesRoot });
    },
    onError: (err) => toastError(err),
  });
}

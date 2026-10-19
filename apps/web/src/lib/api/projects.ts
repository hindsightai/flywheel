import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Project, ProjectList, type ProjectCreateInput, type ProjectPatch } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchProjects(companyId: string, signal?: AbortSignal): Promise<Project[]> {
  return (await apiFetch(`/companies/${companyId}/projects`, { schema: ProjectList, ...(signal ? { signal } : {}) })).items;
}

export function fetchProject(companyId: string, projectId: string, signal?: AbortSignal): Promise<Project> {
  return apiFetch(`/companies/${companyId}/projects/${projectId}`, { schema: Project, ...(signal ? { signal } : {}) });
}

export function createProject(companyId: string, input: ProjectCreateInput): Promise<Project> {
  return apiFetch(`/companies/${companyId}/projects`, { method: "POST", body: input, schema: Project });
}

export function patchProject(companyId: string, projectId: string, patch: ProjectPatch): Promise<Project> {
  return apiFetch(`/companies/${companyId}/projects/${projectId}`, { method: "PATCH", body: patch, schema: Project });
}

export function useProjects(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.projects(companyId), queryFn: ({ signal }) => fetchProjects(companyId, signal), enabled: options.enabled ?? true });
}

export function useProject(companyId: string, projectId: string) {
  return useQuery({ queryKey: queryKeys.project(companyId, projectId), queryFn: ({ signal }) => fetchProject(companyId, projectId, signal) });
}

export function useCreateProject(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (input: ProjectCreateInput) => createProject(companyId, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

export function usePatchProject(companyId: string, projectId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (patch: ProjectPatch) => patchProject(companyId, projectId, patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.project(companyId, projectId), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

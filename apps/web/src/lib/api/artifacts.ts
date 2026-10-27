"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Artifact, ArtifactGallery, type ArtifactKind } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * The gallery, with its filters in the query key.
 *
 * Both the flat list and the grouping come back in one response, so the page's grouping toggle is free and
 * the two views can never disagree about what exists.
 */
export function useArtifacts(companyId: string, filters: { kinds: ArtifactKind[]; search: string }) {
  const params = new URLSearchParams();
  for (const kind of filters.kinds) params.append("kind", kind);
  if (filters.search.trim()) params.set("q", filters.search.trim());
  const query = params.toString();
  return useQuery({
    queryKey: queryKeys.artifacts(companyId, query),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/artifacts${query ? `?${query}` : ""}`, { schema: ArtifactGallery, signal }),
  });
}

/**
 * One deliverable, by id.
 *
 * The id is nullable because the caller is a project page and a project may have attached nothing. The query is
 * disabled in that case, so the page asks for the thing without first knowing there is one.
 */
export function useArtifact(companyId: string, artifactId: string | null) {
  return useQuery({
    queryKey: queryKeys.artifact(companyId, artifactId ?? ""),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/artifacts/${artifactId}`, { schema: Artifact, signal }),
    enabled: artifactId !== null,
  });
}

export function useRemoveArtifact(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (artifactId: string) => apiFetch(`/companies/${companyId}/artifacts/${artifactId}`, { method: "DELETE" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.artifactsRoot(companyId) }),
    onError: (err) => toastError(err),
  });
}

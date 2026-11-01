"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { User, UserDirectory, type UpdateProfileRequest } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/** The person this request runs as. The screens read the display name from this row. */
export function useProfile() {
  return useQuery({ queryKey: queryKeys.profile, queryFn: ({ signal }) => apiFetch("/me/profile", { schema: User, signal }) });
}

/** A rename here changes the name on every screen, because every screen reads the row. */
export function useUpdateProfile() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: UpdateProfileRequest) => apiFetch("/me/profile", { method: "PATCH", body, schema: User }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.profile });
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      void queryClient.invalidateQueries({ queryKey: ["company"] });
    },
    onError: (err) => toastError(err),
  });
}

export function useUserDirectory(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.userDirectory(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/user-directory`, { schema: UserDirectory, signal }),
    enabled: options.enabled ?? true,
  });
}

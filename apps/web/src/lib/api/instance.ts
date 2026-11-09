"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { InstanceInfo } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/** The version that runs, a newer one if the daily check found one, and the version that just arrived. */
export function useInstanceInfo() {
  return useQuery({ queryKey: queryKeys.instanceInfo, queryFn: ({ signal }) => apiFetch("/instance", { schema: InstanceInfo, signal }), staleTime: 5 * 60_000 });
}

/** True when the server runs a released version. A server that runs from a checkout reports `development`. */
export function useRunsRelease(): boolean {
  const info = useInstanceInfo();
  return info.data !== undefined && info.data.version !== "development";
}

/** The person closed the news of the running version. The news closes at once, before the server answers. */
export function useAcknowledgeVersion() {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: () => apiFetch("/instance/acknowledge-version", { method: "POST" }),
    onMutate: () => queryClient.setQueryData<InstanceInfo>(queryKeys.instanceInfo, (info) => (info ? { ...info, updated: null } : info)),
    onError: (err) => {
      toastError(err);
      void queryClient.invalidateQueries({ queryKey: queryKeys.instanceInfo });
    },
  });
}

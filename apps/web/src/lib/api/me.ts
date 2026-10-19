import { useQuery } from "@tanstack/react-query";
import { MeResponse } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchMe(signal?: AbortSignal): Promise<MeResponse> {
  return apiFetch("/me", { schema: MeResponse, signal });
}

export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: ({ signal }) => fetchMe(signal), staleTime: Infinity });
}

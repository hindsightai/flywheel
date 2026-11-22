import { useQuery } from "@tanstack/react-query";
import { MeResponse, can, type Capability } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

export function fetchMe(signal?: AbortSignal): Promise<MeResponse> {
  return apiFetch("/me", { schema: MeResponse, signal });
}

export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: ({ signal }) => fetchMe(signal), staleTime: Infinity });
}

/**
 * True when the person's role in this organization gives the capability. False while the role loads, so a screen
 * never offers an act that the server would refuse.
 */
export function useCan(companyId: string, capability: Capability): boolean {
  const role = useMe().data?.memberships.find((membership) => membership.companyId === companyId)?.role;
  return role !== undefined && can(role, capability);
}

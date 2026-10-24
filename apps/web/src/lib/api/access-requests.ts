import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * P10b D7: answering an agent that asked for an *account*.
 *
 * Only the decline is here. Connecting the account happens on the Connectors page, where the product already does
 * it — the inbox row links there rather than growing a second connector flow inside a list item, and the operator
 * marks the ask connected from that page once the connection exists.
 */
export const decideAccessRequest = (companyId: string, id: string, body: { status: "connected" | "declined"; connectionId?: string; note?: string }): Promise<unknown> =>
  apiFetch(`/companies/${companyId}/access-requests/${id}/decide`, { method: "POST", body });

export function useDeclineAccessRequest(companyId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => decideAccessRequest(companyId, id, { status: "declined" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
  });
}

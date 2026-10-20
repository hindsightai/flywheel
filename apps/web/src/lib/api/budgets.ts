import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BudgetIncident, type BudgetIncidentResolve } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function resolveBudgetIncident(companyId: string, incidentId: string, body: BudgetIncidentResolve): Promise<BudgetIncident> {
  return apiFetch(`/companies/${companyId}/budget-incidents/${incidentId}/resolve`, { method: "POST", body, schema: BudgetIncident });
}

/**
 * The inbox row's two buttons. Raising sends the incident's own `suggestedAmountCents`, so the operator answers the
 * question rather than inventing a number; resuming the paused scope is the server's half of the same call.
 */
export function useResolveBudgetIncident(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ incidentId, body }: { incidentId: string; body: BudgetIncidentResolve }) => resolveBudgetIncident(companyId, incidentId, body),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

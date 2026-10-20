import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BudgetIncident, BudgetOverview, BudgetPolicy, type BudgetIncidentResolve, type BudgetPolicyUpsertInput, type BudgetScopeKind } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export interface BudgetScope {
  scopeKind: BudgetScopeKind;
  scopeId: string;
}

export function fetchBudgets(companyId: string, scope?: BudgetScope | undefined, signal?: AbortSignal): Promise<BudgetOverview> {
  const query = scope ? `?scopeKind=${scope.scopeKind}&scopeId=${scope.scopeId}` : "";
  return apiFetch(`/companies/${companyId}/budgets${query}`, { schema: BudgetOverview, ...(signal ? { signal } : {}) });
}

export function saveBudget(companyId: string, body: BudgetPolicyUpsertInput): Promise<BudgetPolicy> {
  return apiFetch(`/companies/${companyId}/budgets`, { method: "PUT", body, schema: BudgetPolicy });
}

export function resolveBudgetIncident(companyId: string, incidentId: string, body: BudgetIncidentResolve): Promise<BudgetIncident> {
  return apiFetch(`/companies/${companyId}/budget-incidents/${incidentId}/resolve`, { method: "POST", body, schema: BudgetIncident });
}

/** Every budget, or one scope's. The overview carries what the window has spent and held, so the card needs no second query. */
export function useBudgets(companyId: string, scope?: BudgetScope | undefined) {
  return useQuery({ queryKey: queryKeys.budgets(companyId, scope), queryFn: ({ signal }) => fetchBudgets(companyId, scope, signal) });
}

/** One amount per scope and window; saving zero turns the budget off, which is why the field may be emptied. */
export function useSaveBudget(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: BudgetPolicyUpsertInput) => saveBudget(companyId, body),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

/**
 * The incident's two buttons, wherever they are shown. Raising sends the incident's own `suggestedAmountCents`, so the
 * operator answers the question rather than inventing a number; resuming the paused scope is the server's half of the
 * same call. The inbox row and the budget card both post through here, so the two can never answer it differently.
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

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { OnboardingResult, type OnboardingRequest } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function finishOnboarding(companyId: string, body: OnboardingRequest): Promise<OnboardingResult> {
  return apiFetch(`/companies/${companyId}/onboarding`, { method: "POST", body, schema: OnboardingResult });
}

/**
 * Finish: one call that hires the Chief of Staff and opens her conversation with the Boss (P10a). Idempotent per
 * company, so a second click answers with the same records. Everything in the company changes, and so does the company list.
 */
export function useFinishOnboarding(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (body: OnboardingRequest) => finishOnboarding(companyId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies });
    },
    onError: (err) => toastError(err),
  });
}

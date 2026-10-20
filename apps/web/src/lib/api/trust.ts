import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Promotion } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export interface PromotionDecision {
  id: string;
  kind: Promotion["kind"];
  action: "publish" | "keep_hidden";
}

export function decidePromotion(companyId: string, decision: PromotionDecision): Promise<void> {
  return apiFetch(`/companies/${companyId}/promotions/${decision.id}/decide`, { method: "POST", body: { kind: decision.kind, action: decision.action } });
}

/** Publish or Keep hidden, asked once: a Keep-hidden answer is remembered, so the row does not come back. */
export function useDecidePromotion(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (decision: PromotionDecision) => decidePromotion(companyId, decision),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

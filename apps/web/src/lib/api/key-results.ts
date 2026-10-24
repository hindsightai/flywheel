"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyResult, type KeyResultPatch } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export function patchKeyResult(companyId: string, keyResultId: string, patch: KeyResultPatch): Promise<KeyResult> {
  return apiFetch(`/companies/${companyId}/key-results/${keyResultId}`, { method: "PATCH", body: patch, schema: KeyResult });
}

/** The Boss edits a number or a date on the OKR board. The board is the Chief's state; the goal pages read the same row under the goals prefix. */
export function usePatchKeyResult(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ keyResultId, patch }: { keyResultId: string; patch: KeyResultPatch }) => patchKeyResult(companyId, keyResultId, patch),
    // Awaited, so the stepper stays disabled until the board shows the new target; a quick second click then steps
    // from the number on screen, not from a stale one.
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.chief(companyId) }), queryClient.invalidateQueries({ queryKey: queryKeys.goals(companyId) })]).then(() => undefined),
    onError: (err) => toastError(err),
  });
}

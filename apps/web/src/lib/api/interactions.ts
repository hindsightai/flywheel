import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TaskInteraction, TaskInteractionList, type InteractionAccept, type InteractionReject, type InteractionRespond, type InteractionVerdicts } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchTaskInteractions(companyId: string, taskId: string, signal?: AbortSignal): Promise<TaskInteraction[]> {
  return (await apiFetch(`/companies/${companyId}/tasks/${taskId}/interactions`, { schema: TaskInteractionList, ...(signal ? { signal } : {}) })).items;
}

function answer(companyId: string, interactionId: string, verb: "respond" | "accept" | "reject" | "verdicts", body: unknown): Promise<TaskInteraction> {
  return apiFetch(`/companies/${companyId}/interactions/${interactionId}/${verb}`, { method: "POST", body, schema: TaskInteraction });
}

export function useTaskInteractions(companyId: string, taskId: string) {
  return useQuery({ queryKey: queryKeys.interactions(companyId, taskId), queryFn: ({ signal }) => fetchTaskInteractions(companyId, taskId, signal) });
}

/**
 * Answering wakes the agent, clears the task's sentence, and empties one inbox row, so every answer invalidates the
 * whole company rather than guessing which of those the operator is looking at.
 */
function useAnswer<T>(companyId: string, verb: "respond" | "accept" | "reject" | "verdicts") {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: ({ interactionId, body }: { interactionId: string; body: T }) => answer(companyId, interactionId, verb, body),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
    onError: (err) => toastError(err),
  });
}

export const useRespondToInteraction = (companyId: string) => useAnswer<InteractionRespond>(companyId, "respond");
export const useAcceptInteraction = (companyId: string) => useAnswer<InteractionAccept>(companyId, "accept");
export const useRejectInteraction = (companyId: string) => useAnswer<InteractionReject>(companyId, "reject");
export const useSubmitVerdicts = (companyId: string) => useAnswer<InteractionVerdicts>(companyId, "verdicts");

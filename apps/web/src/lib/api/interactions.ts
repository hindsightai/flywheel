import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { AnswerOutcome, TaskInteraction, TaskInteractionList, type InteractionAccept, type InteractionReject, type InteractionRequestChange, type InteractionRespond, type InteractionVerdicts } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

export async function fetchTaskInteractions(companyId: string, taskId: string, signal?: AbortSignal): Promise<TaskInteraction[]> {
  return (await apiFetch(`/companies/${companyId}/tasks/${taskId}/interactions`, { schema: TaskInteractionList, ...(signal ? { signal } : {}) })).items;
}

/** Every answer to a request is one mutation under this key, so a page can tell its own answers from others. */
const answerKey = (companyId: string) => ["answer-interaction", companyId] as const;

type AnswerVerb = "respond" | "accept" | "reject" | "verdicts" | "request-change";

function answer(companyId: string, interactionId: string, verb: AnswerVerb, body: unknown): Promise<TaskInteraction> {
  return apiFetch(`/companies/${companyId}/interactions/${interactionId}/${verb}`, { method: "POST", body, schema: TaskInteraction });
}

/** Accept one request. Waiting on you calls this once for each request in "Approve all". */
export const acceptInteraction = (companyId: string, interactionId: string, body: InteractionAccept): Promise<TaskInteraction> => answer(companyId, interactionId, "accept", body);

export function useTaskInteractions(companyId: string, taskId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.interactions(companyId, taskId), queryFn: ({ signal }) => fetchTaskInteractions(companyId, taskId, signal), enabled: options.enabled ?? true });
}

/**
 * What the person's answer on the task did: the work it started, and what still waits on the person.
 *
 * It refetches every 5 s while the started work is open and nothing waits on the person, so the page follows the
 * agent from "waits to start" to the result. While the started work waits on the person, it refetches every 30 s.
 */
export function useAnswerOutcome(companyId: string, taskId: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.answerOutcome(companyId, taskId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/tasks/${taskId}/answer-outcome`, { schema: AnswerOutcome, signal }),
    enabled: options.enabled ?? true,
    refetchInterval: (query) => {
      const started = query.state.data?.started;
      if (!started || started.status === "done" || started.status === "cancelled") return false;
      return started.waitsOn ? 30000 : 5000;
    },
  });
}

/**
 * Answering wakes the agent, clears the task's sentence, and empties one inbox row, so every answer invalidates the
 * whole company rather than guessing which of those the operator is looking at.
 *
 * And then it says so, which is the part that was missing. An operator answered a decision, the row vanished, and
 * nothing told them whose move it was — the question this whole product exists to kill, asked by the product
 * itself. The answer was already in the response: `delivery` is what the server recorded about waking the asking
 * agent, and it was read by nothing.
 *
 * Three outcomes and three sentences, because they are three different situations:
 *
 * - `pending` — the wake is queued, and "it is not your move" is the whole message.
 * - `failed` — the answer is recorded and **nobody was woken**. This is the one that matters most and the one
 *   that currently shows nothing at all: the operator would wait for a reply that is not coming. It is a warning
 *   rather than a success, because it is one.
 * - `not_applicable` / `delivered` — nothing to hand off (no asking agent), so nothing is claimed.
 */
function useAnswer<T>(companyId: string, verb: AnswerVerb) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  const t = useTranslations("interactions.handoff");
  return useMutation({
    mutationKey: answerKey(companyId),
    mutationFn: ({ interactionId, body }: { interactionId: string; body: T }) => answer(companyId, interactionId, verb, body),
    onSuccess: (interaction) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
      /**
       * Deliberately unnamed, and worth saying why rather than leaving it looking like an oversight.
       *
       * "Wren Ito has been woken" is better copy than "the agent has been woken", and `TaskInteraction` carries
       * `requestedByAgentId` but no name — the task page never lists agents, so there is nothing in the cache to
       * resolve it against either. Threading a name onto the view would touch eight call sites across five
       * files, which is more churn than the smallest item in this phase should spend. The unnamed sentence
       * answers the operator's actual question ("is it my move?") exactly as well; the name is a follow-up.
       */
      if (interaction.delivery === "pending") {
        toast.success(t("woke"));
        return;
      }
      if (interaction.delivery === "failed") toast.warning(t("notWoken"), { description: t("notWokenWho") });
    },
    onError: (err) => toastError(err),
  });
}

/**
 * The requests the person answers or has answered in this tab, while the answer is sent and for a few minutes after.
 * A page that keeps a request in place when someone else answers it reads this, so the person's own answer is not
 * taken for someone else's. An answer that failed is left out.
 */
export function useAnsweredHere(companyId: string): ReadonlySet<string> {
  const ids = useMutationState({
    filters: { mutationKey: answerKey(companyId), predicate: (mutation) => mutation.state.status !== "error" },
    select: (mutation) => (mutation.state.variables as { interactionId?: string } | undefined)?.interactionId ?? null,
  });
  return new Set(ids.filter((id): id is string => id !== null));
}

export const useRespondToInteraction = (companyId: string) => useAnswer<InteractionRespond>(companyId, "respond");
export const useAcceptInteraction = (companyId: string) => useAnswer<InteractionAccept>(companyId, "accept");
export const useRejectInteraction = (companyId: string) => useAnswer<InteractionReject>(companyId, "reject");
export const useSubmitVerdicts = (companyId: string) => useAnswer<InteractionVerdicts>(companyId, "verdicts");
/** Send an `approve` request back with a note. The agent wakes and changes the work. */
export const useRequestChange = (companyId: string) => useAnswer<InteractionRequestChange>(companyId, "request-change");

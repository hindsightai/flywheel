"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChatList, Task } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * This person's conversations.
 *
 * `retry: false` because the honest answer when agent chat is off is a 404, and retrying a feature that
 * does not exist three times before saying so is latency spent on nothing.
 */
export function useChats(companyId: string) {
  return useQuery({
    queryKey: queryKeys.chats(companyId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/chats`, { schema: ChatList, signal }),
    retry: false,
  });
}

/**
 * Open the conversation with one agent, or get the one that exists.
 *
 * A POST, and the GET deliberately never creates: a prefetch, a link preview or a double render must not be
 * able to start a conversation somebody did not ask for.
 */
export function useOpenChat(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: (agentRef: string) => apiFetch(`/companies/${companyId}/chats/${encodeURIComponent(agentRef)}`, { method: "POST", schema: Task }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.chats(companyId) }),
    onError: (err) => toastError(err),
  });
}

/** The board-room conversation: the same thing, with the company's CEO. */
export function useOpenBoardChat(companyId: string) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: () => apiFetch(`/companies/${companyId}/board-chat`, { method: "POST", schema: Task }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.chats(companyId) }),
    onError: (err) => toastError(err),
  });
}

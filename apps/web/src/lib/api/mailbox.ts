"use client";
import { useQuery } from "@tanstack/react-query";
import { ConversationDetail, ConversationList, Mailbox } from "@hindsight-os/shared";
import { queryKeys } from "./keys";
import { apiFetch } from "./client";

export function useMailbox(id: string) {
  return useQuery({
    queryKey: ["company", id, "mailbox"],
    enabled: !!id,
    refetchInterval: 15000,
    queryFn: ({ signal }) => apiFetch("/companies/" + id + "/mailbox", { schema: Mailbox, signal }),
  });
}
export const conversationPath = (companyId: string, id?: string) =>
  `/companies/${companyId}/mailbox/conversations${id ? "/" + id : ""}`;

export function useConversations(companyId: string) {
  return useQuery({
    queryKey: queryKeys.conversations(companyId),
    enabled: !!companyId,
    refetchInterval: 5000,
    queryFn: ({ signal }) => apiFetch(conversationPath(companyId), { schema: ConversationList, signal }),
  });
}

export function conversationOptions(companyId: string, id: string | undefined) {
  return {
    queryKey: ["company", companyId, "mail-conversations", id],
    enabled: !!id,
    refetchInterval: 5000,
    queryFn: ({ signal }: { signal: AbortSignal }) => apiFetch(conversationPath(companyId, id), { schema: ConversationDetail, signal }),
  };
}

export function useConversation(companyId: string, id: string | undefined) {
  return useQuery(conversationOptions(companyId, id));
}

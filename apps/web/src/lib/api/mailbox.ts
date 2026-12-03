"use client";
import { useQuery } from "@tanstack/react-query";
import { Mailbox, MailThreadList } from "@hindsight-os/shared";
import { apiFetch } from "./client";

export function useMailbox(id: string) {
  return useQuery({
    queryKey: ["company", id, "mailbox"],
    enabled: !!id,
    refetchInterval: 15000,
    queryFn: ({ signal }) => apiFetch("/companies/" + id + "/mailbox", { schema: Mailbox, signal }),
  });
}
export function useMailThreads(id: string) {
  return useQuery({
    queryKey: ["company", id, "mail-threads"],
    enabled: !!id,
    refetchInterval: 5000,
    queryFn: ({ signal }) => apiFetch("/companies/" + id + "/mailbox/threads", { schema: MailThreadList, signal }),
  });
}

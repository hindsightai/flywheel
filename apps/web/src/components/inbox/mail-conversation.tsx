"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TaskComment, MailThreadId, type MailThread } from "@hindsight-os/shared";
import { Button, Textarea } from "@hindsight-os/ui";
import { apiFetch } from "@/lib/api/client";
import { markTaskRead } from "@/lib/api/inbox";
import { useAgents } from "@/lib/api/agents";
import { useTeams } from "@/lib/api/teams";
import { useMe } from "@/lib/api/me";
import { useConversation } from "@/lib/api/mailbox";
import { ThreadMessage } from "./thread-message";
import { Markdown } from "@/components/markdown";

export function MailConversation({ companyId, thread, onSent }: { companyId: string; thread: MailThread | null; onSent: (id: string) => void }) {
  const t = useTranslations("mailbox");
  const client = useQueryClient();
  const agents = useAgents(companyId);
  const teams = useTeams(companyId, { enabled: !thread });
  const [agentId, setAgent] = useState("");
  const [subject, setSubject] = useState("");
  const boss = useMe().data?.user.id;
  const draftKey = "inbox-draft:" + boss + ":" + companyId + ":" + (thread?.id ?? "compose");
  const [body, setBody] = useState("");
  const [deliveryKey, setDeliveryKey] = useState(() => crypto.randomUUID());
  useEffect(() => {
    setBody(sessionStorage.getItem(draftKey) ?? "");
    setSubject(sessionStorage.getItem(draftKey + ":subject") ?? "");
    setAgent(sessionStorage.getItem(draftKey + ":agent") ?? "");
    const key = sessionStorage.getItem(draftKey + ":delivery") ?? crypto.randomUUID();
    sessionStorage.setItem(draftKey + ":delivery", key);
    setDeliveryKey(key as ReturnType<typeof crypto.randomUUID>);
  }, [draftKey]);
  const base = "/companies/" + companyId + "/mailbox/threads";
  const conversation = useConversation(companyId, thread?.id);
  const messages = conversation.data?.kind === "private" ? conversation.data.messages : undefined;
  useEffect(() => {
    if (thread?.unread && messages)
      void markTaskRead(companyId, thread.id)
        .then(() => client.invalidateQueries({ queryKey: ["company", companyId, "mail-conversations"] }))
        .catch(() => {});
  }, [thread, companyId, client, messages]);
  const send = useMutation({
    mutationFn: async () => {
      if (thread) {
        await apiFetch(base + "/" + thread.id, { method: "POST", body: { body, deliveryKey }, schema: TaskComment });
        return thread.id;
      }
      const result = await apiFetch(base, { method: "POST", body: { agentId, subject, body, deliveryKey }, schema: MailThreadId });
      return result.id;
    },
    onSuccess: async (id) => {
      for (const suffix of ["", ":subject", ":agent", ":delivery"]) sessionStorage.removeItem(draftKey + suffix);
      setBody("");
      const next = crypto.randomUUID();
      setDeliveryKey(next);
      sessionStorage.setItem(draftKey + ":delivery", next);
      await client.invalidateQueries({ queryKey: ["company", companyId] });
      onSent(id);
    },
  });
  return (
    <div className="grid gap-4">
      {thread ? (
        <>
          <h2 className="text-balance text-2xl font-semibold leading-tight tracking-tight">{thread.subject}</h2>
          {conversation.error && <p role="alert">{conversation.error.message}</p>}
          <ol className="min-w-0 overflow-hidden rounded-md border border-border">
            {messages?.map((message) => {
              const author = message.author;
              const kind = author?.kind ?? "system";
              let sender = author ? t("systemSender") : t("unknownSender");
              if (kind === "agent") {
                const agent = agents.data?.find((entry) => entry.id === author?.id);
                sender = author?.id === thread.agentId ? thread.role : agent?.title || agent?.role || t("agentSender");
              }
              if (kind === "user") sender = author?.id === boss ? t("you") : t("theBoss");
              return (
                <ThreadMessage key={message.id} kind={kind} sender={sender} agentId={author?.id}
                  team={kind === "agent" && author?.id === thread.agentId ? thread.team : null} at={message.createdAt}>
                  <Markdown className="max-w-[70ch] break-words text-[15px] leading-7">{message.body}</Markdown>
                </ThreadMessage>
              );
            })}
          </ol>
        </>
      ) : (
        <>
          <h2 className="text-balance text-2xl font-semibold leading-tight tracking-tight">{t("newMessage")}</h2>
          <label>
            {t("to")}
            <select
              value={agentId}
              onChange={(event) => {
                setAgent(event.target.value);
                sessionStorage.setItem(draftKey + ":agent", event.target.value);
              }}
              className="block w-full rounded-md border border-border p-2"
            >
              <option value="">{t("chooseARoleAndTeam")}</option>
              {agents.data
                ?.filter((agent) => agent.status !== "retired")
                .map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {[agent.title || agent.role, teams.data?.items.find((team) => team.agentIds.includes(agent.id))?.name]
                      .filter(Boolean)
                      .join(" · ")}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t("subject")}
            <input
              maxLength={160}
              value={subject}
              onChange={(event) => {
                setSubject(event.target.value);
                sessionStorage.setItem(draftKey + ":subject", event.target.value);
              }}
              className="block w-full rounded-md border border-border p-2"
            />
          </label>
        </>
      )}
      <form
        className="grid gap-2 rounded-lg border border-border bg-background p-3 focus-within:border-ring"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <label className="text-xs font-medium text-muted-foreground" htmlFor="mail-body">{thread ? t("reply") : t("message")}</label>
        <Textarea
          id="mail-body"
          rows={2} className="min-h-12 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
          value={body}
          maxLength={10000}
          onChange={(e) => {
            setBody(e.target.value);
            sessionStorage.setItem(draftKey, e.target.value);
          }}
        />
        {send.error && <p role="alert">{send.error.message}</p>}
        <Button size="sm" className="justify-self-end" disabled={!boss || send.isPending || !body.trim() || (!thread && (!agentId || !subject.trim()))}>
          {send.isPending ? t("sending") : thread ? t("sendReply") : t("sendMessage")}
        </Button>
      </form>
    </div>
  );
}

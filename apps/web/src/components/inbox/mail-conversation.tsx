"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TaskComment, MailThreadId, MailMessageList, type MailThread } from "@hindsight-os/shared";
import { Button, Textarea } from "@hindsight-os/ui";
import { apiFetch } from "@/lib/api/client";
import { markTaskRead } from "@/lib/api/inbox";
import { useAgents } from "@/lib/api/agents";
import { useTeams } from "@/lib/api/teams";
import { useMe } from "@/lib/api/me";
import { Markdown } from "@/components/markdown";

export function MailConversation({ companyId, thread, onSent }: { companyId: string; thread: MailThread | null; onSent: (id: string) => void }) {
  const t = useTranslations("mailbox");
  const client = useQueryClient();
  const agents = useAgents(companyId, { enabled: !thread });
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
  const messages = useQuery({
    queryKey: ["company", companyId, "mail-messages", thread?.id],
    enabled: !!thread,
    refetchInterval: 5000,
    queryFn: ({ signal }) => apiFetch(base + "/" + thread!.id, { schema: MailMessageList, signal }),
  });
  useEffect(() => {
    if (thread?.unread && messages.data)
      void markTaskRead(companyId, thread.id)
        .then(() => client.invalidateQueries({ queryKey: ["company", companyId, "mail-threads"] }))
        .catch(() => {});
  }, [thread?.id, thread?.unread, thread?.updatedAt, companyId, client, messages.data]);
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
          <h2 className="text-xl font-semibold">{thread.subject}</h2>
          <p>{[thread.role, thread.team].filter(Boolean).join(" · ")}</p>
          {messages.error && <p role="alert">{messages.error.message}</p>}
          {messages.data?.items.map((message) => (
            <section key={message.id} className="grid gap-2 border-t border-border pt-3">
              <strong>{message.author?.kind === "user" ? t("you") : thread.role}</strong>
              <Markdown>{message.body}</Markdown>
            </section>
          ))}
        </>
      ) : (
        <>
          <h2 className="text-xl font-semibold">{t("newMessage")}</h2>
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
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <label htmlFor="mail-body">{thread ? t("reply") : t("message")}</label>
        <Textarea
          id="mail-body"
          value={body}
          maxLength={10000}
          onChange={(e) => {
            setBody(e.target.value);
            sessionStorage.setItem(draftKey, e.target.value);
          }}
        />
        {send.error && <p role="alert">{send.error.message}</p>}
        <Button className="justify-self-start" disabled={!boss || send.isPending || !body.trim() || (!thread && (!agentId || !subject.trim()))}>
          {send.isPending ? t("sending") : thread ? t("sendReply") : t("sendMessage")}
        </Button>
      </form>
    </div>
  );
}

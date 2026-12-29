"use client";
import { ReviewedDecision } from "@/components/teams/assignment-delivery";
import { AssignmentReplyOption, DeliveredResult } from "./assignment-mail";
import { agentLabel } from "./agent-label";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { TaskComment, type MailThread } from "@hindsightai/shared";
import { Button, Textarea } from "@hindsightai/ui";
import { queryKeys } from "@/lib/api/keys";
import { apiFetch } from "@/lib/api/client";
import { markTaskRead } from "@/lib/api/inbox";
import { useAgents } from "@/lib/api/agents";
import { useMe } from "@/lib/api/me";
import { conversationOptions, useConversation } from "@/lib/api/mailbox";
import { SharedDocumentCard } from "./document-reader";
import { useCompany } from "@/components/company-context";
import { ThreadMessage } from "./thread-message";
import { Markdown } from "@/components/markdown";

export function MailConversation({ companyId, thread, onSent, decisions = [], renderDecision, showComposer = true }: { decisions?: readonly { id: string; updatedAt: string }[]; renderDecision?: (id: string, messageId: string | undefined, controlsHost: HTMLDivElement | null) => React.ReactNode; showComposer?: boolean; companyId: string; thread: MailThread; onSent: (id: string) => void }) {
  const [controlsHost, setControlsHost] = useState<HTMLDivElement | null>(null);
  const company = useCompany();
  const t = useTranslations("mailbox");
  const client = useQueryClient();
  const agents = useAgents(companyId);
  const boss = useMe().data?.user.id;
  const draftKey = "inbox-draft:" + boss + ":" + companyId + ":" + thread.id;
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState("");
  useEffect(() => {
    const draft = sessionStorage.getItem(draftKey) ?? "";
    setBody(draft);
    setEditing(Boolean(draft));
  }, [draftKey]);
  const base = "/companies/" + companyId + "/mailbox/threads";
  const conversation = useConversation(companyId, thread?.id);
  const messages = conversation.data?.kind === "private" ? conversation.data.messages : undefined;
  useEffect(() => {
    if (thread?.unread && messages)
      void markTaskRead(companyId, thread.id)
        .then(() => {
          if (thread.introductionFor) {
            void client.invalidateQueries({ queryKey: queryKeys.dashboardLifecycle(companyId, thread.introductionFor) });
          }
          return client.invalidateQueries({ queryKey: ["company", companyId, "mail-conversations"] });
        })
        .catch(() => {});
  }, [thread, companyId, client, messages]);
  const send = useMutation({
    mutationFn: async (reply: { body: string; deliveryKey: string; assignmentAction: MailThread["discussionAction"] }) => {
      await apiFetch(base + "/" + thread.id, { method: "POST", body: reply, schema: TaskComment });
      return thread.id;
    },
    onSuccess: async (id) => {
      for (const suffix of ["", ":subject", ":agent", ":delivery", ":intent"]) sessionStorage.removeItem(draftKey + suffix);
      setBody("");
      setEditing(false);
      await client.invalidateQueries({ queryKey: ["company", companyId] });
      onSent(id);
    },
  });
  const linked = useQueries({ queries: decisions.map(d => conversationOptions(companyId, d.id)) });
  type Turn = { at: string; id: string; message?: (NonNullable<typeof messages>)[number]; decision?: string };
  const list = useRef<HTMLOListElement>(null);
  const latest = messages?.at(-1);
  useEffect(() => {
    if (!latest?.deliveredWork?.length || editing) return;
    list.current?.lastElementChild?.scrollIntoView?.({ block: "nearest" });
  }, [latest?.id, editing]);
  const timeline: Turn[] = (messages ?? []).map(message => ({ at: message.createdAt, id: message.id, message }));
  decisions.forEach((d, index) => {
    const detail = linked[index]?.data;
    if (detail?.kind === "request") {
      for (const turn of detail.messages) timeline.push({ at: turn.createdAt, id: turn.id, decision: d.id });
    } else timeline.push({ at: d.updatedAt, id: d.id, decision: d.id });
  });
  timeline.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  return (
    <div className="grid gap-4">
      <h2 className="text-balance text-2xl font-semibold leading-tight tracking-tight">{thread.subject}</h2>
      {thread.reviewedDecision && <ReviewedDecision companyId={companyId} decision={thread.reviewedDecision} />}
      {conversation.error && <p role="alert">{conversation.error.message}</p>}
      <ol ref={list} className="min-w-0 overflow-hidden rounded-md border border-border">
        {timeline.map(turn => {
          if (turn.decision) return <li key={turn.id}>{renderDecision?.(turn.decision, turn.id === turn.decision ? undefined : turn.id, controlsHost)}</li>;
          const message = turn.message!;
          const author = message.author;
          const kind = author?.kind ?? "system";
          let sender = author ? t("systemSender") : t("unknownSender");
          if (kind === "agent") {
            const agent = agents.data?.find((entry) => entry.id === author?.id);
            sender = agentLabel(agent, author?.id === thread.agentId ? thread.role : agent?.title || agent?.role || t("agentSender"));
          }
          if (kind === "user") sender = author?.id === boss ? t("you") : t("theBoss");
          return (
            <ThreadMessage key={message.id} kind={kind} sender={sender} agentId={author?.id}
              team={kind === "agent" && author?.id === thread.agentId ? thread.team : null} at={message.createdAt}>
              <Markdown className="max-w-[70ch] break-words text-[15px] leading-7">{message.body}</Markdown>
              {message.deliveredWork?.map(item =>
                <DeliveredResult key={item.revisionId} item={item} companyId={companyId} slug={company.slug} />)}
              {message.sharedDocument && <SharedDocumentCard document={message.sharedDocument} slug={company.slug} />}
            </ThreadMessage>
          );
        })}
      </ol>
      <div ref={setControlsHost} className="grid gap-3 empty:hidden" />
      {thread.discussionAction === "resume" && <p className="text-sm text-muted-foreground">{t("assignmentPaused")}</p>}
      {showComposer && !editing && (
        <Button variant="outline" className="min-h-11 justify-self-start px-5 sm:min-h-9" disabled={!boss} onClick={() => setEditing(true)}>{t("reply")}</Button>
      )}
      {showComposer && editing && <form
        className="grid gap-2 rounded-lg border border-border bg-background p-3 focus-within:border-ring"
        onSubmit={(e) => {
          e.preventDefault();
          if (send.isPending) return;
          const assignmentAction = new FormData(e.currentTarget).has("assignmentAction") ? thread.discussionAction : undefined;
          const intent = JSON.stringify([body, assignmentAction]);
          let deliveryKey = sessionStorage.getItem(draftKey + ":delivery");
          if (!deliveryKey || sessionStorage.getItem(draftKey + ":intent") !== intent) {
            deliveryKey = crypto.randomUUID();
            sessionStorage.setItem(draftKey + ":delivery", deliveryKey);
            sessionStorage.setItem(draftKey + ":intent", intent);
          }
          send.mutate({ body, deliveryKey, assignmentAction });
        }}
      >
        <label className="text-xs font-medium text-muted-foreground" htmlFor="mail-body">{t("reply")}</label>
        <Textarea
          autoFocus
          id="mail-body"
          rows={2} className="min-h-12 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
          disabled={send.isPending}
          value={body}
          maxLength={10000}
          onChange={(e) => {
            setBody(e.target.value);
            sessionStorage.setItem(draftKey, e.target.value);
          }}
        />
        {thread.discussionAction && (
          <fieldset disabled={send.isPending}>
            <AssignmentReplyOption action={thread.discussionAction} />
          </fieldset>
        )}
        {send.error && <p role="alert">{send.error.message}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="ghost" disabled={send.isPending} onClick={() => setEditing(false)}>{t("cancelReply")}</Button>
          <Button size="sm" disabled={!boss || send.isPending || !body.trim()}>
          {send.isPending ? t("sending") : t("sendReply")}
          </Button>
        </div>
      </form>}
    </div>
  );
}

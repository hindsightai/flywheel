"use client";

import { agentLabel } from "./agent-label";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { MailThreadId } from "@hindsightai/shared";
import { Button, Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, Textarea } from "@hindsightai/ui";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";
import { apiFetch } from "@/lib/api/client";
import { useAgents } from "@/lib/api/agents";
import { useTeams } from "@/lib/api/teams";
import { useMe } from "@/lib/api/me";

const blank = { agent: "", subject: "", body: "", requireAcceptance: false };
type Fields = typeof blank;

export function useNewMessageDraft(companyId: string, team: { id: string; leadAgentId: string | null } | undefined, updateFrom: string | null = null, toAgent: string | null = null) {
  const t = useTranslations("mailbox");
  const subject = updateFrom ? t("updateSubject") : "";
  const body = updateFrom ? t("updateBody") : "";
  const user = useMe().data?.user.id;
  const key = user ? `inbox-draft:${user}:${companyId}:compose${updateFrom ? ":update:" + updateFrom : toAgent ? ":to:" + toAgent : team ? ":team:" + team.id : ""}` : "";
  const [saved, setSaved] = useState({ key: "", fields: blank });
  useEffect(() => {
    if (!key) return;
    setSaved({ key, fields: {
      agent: sessionStorage.getItem(key + ":agent") ?? updateFrom ?? toAgent ?? "",
      subject: sessionStorage.getItem(key + ":subject") ?? subject,
      body: sessionStorage.getItem(key) ?? body,
      requireAcceptance: sessionStorage.getItem(key + ":requireAcceptance") === "true",
    } });
  }, [key, updateFrom, toAgent, subject, body]);
  const ready = !!key && saved.key === key;
  const fields = ready ? saved.fields : blank;
  const recipientId = fields.agent || team?.leadAgentId || "";
  function update<K extends keyof Fields>(field: K, value: Fields[K]) {
    if (!ready) return;
    sessionStorage.removeItem(key + ":delivery");
    sessionStorage.setItem(field === "body" ? key : key + ":" + field, String(value));
    // Pin the recipient once a draft is edited, even if the team's lead changes later.
    if (!fields.agent && recipientId && field !== "agent") sessionStorage.setItem(key + ":agent", recipientId);
    setSaved(previous => ({ key, fields: { ...previous.fields, agent: recipientId, [field]: value } }));
  }
  function clear(deliveryKey: string) {
    if (sessionStorage.getItem(key + ":delivery") !== deliveryKey) return;
    for (const suffix of ["", ":subject", ":agent", ":requireAcceptance", ":delivery"]) sessionStorage.removeItem(key + suffix);
    setSaved(previous => previous.key === key ? { key, fields: blank } : previous);
  }
  return { key, ready, fields: { ...fields, agent: recipientId }, update, clear, hasContent: !!((fields.agent && fields.agent !== toAgent) || fields.subject || fields.body || fields.requireAcceptance) };
}

export function NewMessage({ companyId, teamSlug, draft, onClose, onSent }: {
  companyId: string; teamSlug: string; draft: ReturnType<typeof useNewMessageDraft>;
  onClose: () => void; onSent: (id: string) => void;
}) {
  const t = useTranslations("mailbox");
  const agentText = useTranslations("agents");
  const client = useQueryClient();
  const agents = useAgents(companyId);
  const teams = useTeams(companyId);
  const members = (agents.data ?? []).filter(agent => agent.status !== "retired");
  const orderedTeams = [...(teams.data?.items ?? [])].sort((a, b) => Number(b.slug === teamSlug) - Number(a.slug === teamSlug));
  const groups = orderedTeams.map(team => ({ id: team.id, name: team.name, leadAgentId: team.leadAgentId, members: members.filter(agent => team.agentIds.includes(agent.id)) }));
  const unassigned = members.filter(agent => !orderedTeams.some(team => team.agentIds.includes(agent.id)));
  if (unassigned.length) groups.push({ id: "unassigned", leadAgentId: null, name: t("withoutTeam"), members: unassigned });
  const { agent, subject, body, requireAcceptance } = draft.fields;
  const recipient = members.find(member => member.id === agent);
  const recipientTeam = orderedTeams.find(team => team.agentIds.includes(agent));
  const role = recipient && agentLabel(recipient, recipient.title || recipient.role);
  const send = useMutation({
    mutationFn: async () => {
      const deliveryKey = sessionStorage.getItem(draft.key + ":delivery") ?? crypto.randomUUID();
      sessionStorage.setItem(draft.key + ":delivery", deliveryKey);
      const result = await apiFetch("/companies/" + companyId + "/mailbox/threads", {
        method: "POST", body: { agentId: agent, subject, body, deliveryKey, ...(requireAcceptance && { requireAcceptance }) }, schema: MailThreadId,
      });
      return { id: result.id, deliveryKey };
    },
    onSuccess: async ({ id, deliveryKey }) => {
      draft.clear(deliveryKey);
      await client.invalidateQueries({ queryKey: ["company", companyId] });
      onSent(id);
    },
  });
  const canSend = draft.ready && !!recipient && !!subject.trim() && !!body.trim() && !send.isPending;
  return (
    <form className="min-w-0" onSubmit={event => { event.preventDefault(); if (canSend) send.mutate(); }}>
      <header className="mb-5 flex items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold tracking-tight">{t("newMessage")}</h2>
        <Button type="button" size="sm" variant="ghost" disabled={send.isPending} onClick={onClose}>{t("closeComposer")}</Button>
      </header>
      <fieldset disabled={!draft.ready || send.isPending} className="min-w-0">
        <div className="flex min-h-14 items-center gap-3 border-b border-border">
          <label htmlFor="compose-to" className="w-14 shrink-0 text-sm text-muted-foreground">{t("to")}</label>
          <Select value={recipient?.id ?? ""} disabled={!draft.ready || send.isPending || !members.length} onValueChange={id => draft.update("agent", id)}>
            <SelectTrigger id="compose-to" className="w-auto min-w-0 max-w-full gap-2 [&>span:first-child]:flex border-transparent bg-transparent px-1 shadow-none">
              <span className="flex min-w-0 items-center gap-2 truncate">
                {recipient && role && <span aria-hidden><AgentAvatar id={recipient.id} name={role} size="sm" /></span>}
                <span className="truncate">{role ? [role, recipientTeam?.name].filter(Boolean).join(" · ") : agents.isSuccess && !members.length ? t("noRecipients") : t("chooseRecipient")}</span>
              </span>
            </SelectTrigger>
            <SelectContent align="start" className="min-w-56">
              {groups.filter(group => group.members.length).map(group => <SelectGroup key={group.id}>
                <SelectLabel>{group.name}</SelectLabel>
                {group.members.map(member => {
                  const name = agentLabel(member, member.title || member.role);
                  return <SelectItem key={member.id} value={member.id} textValue={name}>
                    <span className="flex items-center gap-2"><span aria-hidden><AgentAvatar id={member.id} name={name} size="sm" /></span>{name}{member.id === group.leadAgentId && <span className="text-xs text-muted-foreground">{agentText("lead")}</span>}</span>
                  </SelectItem>;
                })}
              </SelectGroup>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-h-14 items-center gap-3 border-b border-border">
          <label className="w-14 shrink-0 text-sm text-muted-foreground" htmlFor="compose-subject">{t("subject")}</label>
          <input id="compose-subject" className="min-w-0 flex-1 rounded bg-transparent px-1 py-2" placeholder={t("addSubject")} maxLength={160}
            value={subject} onChange={event => draft.update("subject", event.target.value)} />
        </div>
        <Textarea aria-label={t("message")} className="my-3 min-h-48 resize-y rounded border-0 bg-transparent px-1 text-[15px] leading-7 shadow-none sm:min-h-60"
          placeholder={t("writeMessage")} value={body} maxLength={10000} onChange={event => draft.update("body", event.target.value)} />
        <label className="mb-4 inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={requireAcceptance} onChange={event => draft.update("requireAcceptance", event.target.checked)} />
          {t("requireAcceptance")}
        </label>
      </fieldset>
      {(send.error || agents.error || teams.error) && <p role="alert">{(send.error ?? agents.error ?? teams.error)?.message}</p>}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <Button size="sm" disabled={!canSend}>{send.isPending ? t("sending") : t("sendMessage")}</Button>
        {draft.hasContent && <span className="text-xs text-muted-foreground">{t("draftSaved")}</span>}
      </footer>
    </form>
  );
}

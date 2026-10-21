"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { Agent, ChatEndpoint, ChatExternalPrincipal } from "@hindsight-os/shared";
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useChatEndpoints, useChatPrincipals, useInstallEmailChannel, useLinkChatIdentity, usePatchChatEndpoint, useStartSlackInstall } from "@/lib/api/chat-channels";
import { useErrorToast } from "@/lib/api/errors";
import { useMe } from "@/lib/api/me";
import { Field } from "@/components/field";
import { ConnectorLogo } from "@/components/connectors/connector-logo";

/** Where an operator gets the three things Slack asks them to copy out of their own app's settings page. */
const SLACK_APP_URL = "https://api.slack.com/apps";

/** And where the one thing a mailbox needs comes from. */
const AGENTMAIL_URL = "https://agentmail.to";

const TONE: Record<ChatEndpoint["status"], "neutral" | "success" | "warning" | "destructive"> = {
  draft: "neutral",
  active: "success",
  paused: "neutral",
  attention: "warning",
  archived: "neutral",
};

/**
 * The channels this company has, and who answers them.
 *
 * Sits under the aggregator accounts because it answers a different question: not "what can my agents reach"
 * but "where can my agents be reached". The agent's name is the headline of every card, because a channel is an
 * inbound door and the one thing an operator must be able to see at a glance is who is behind it.
 */
export function ChatChannels({ companyId }: { companyId: string }) {
  const t = useTranslations("connectors.channels");
  const [installing, setInstalling] = useState(false);
  const endpoints = useChatEndpoints(companyId, { poll: installing });
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-medium text-foreground">{t("title")}</h2>
          <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setDialogOpen(true)}>
          {t("add")}
        </Button>
      </div>
      {endpoints.data && endpoints.data.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {endpoints.data.map((endpoint) => (
            <ChannelCard key={endpoint.id} companyId={companyId} endpoint={endpoint} />
          ))}
        </ul>
      ) : (
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("empty")}</p>
      )}
      {dialogOpen ? <InstallDialog companyId={companyId} onInstallingChange={setInstalling} installed={(endpoints.data ?? []).length} onOpenChange={setDialogOpen} /> : null}
    </section>
  );
}

function ChannelCard({ companyId, endpoint }: { companyId: string; endpoint: ChatEndpoint }) {
  const t = useTranslations("connectors.channels");
  const toastError = useErrorToast();
  const patch = usePatchChatEndpoint(companyId);
  const set = (field: "allowDirectMessages" | "requireAtMention" | "allowGroupChats" | "allowUnlinkedPeople", next: boolean) =>
    patch.mutate({ id: endpoint.id, patch: { [field]: next } }, { onError: (err) => toastError(err) });
  /**
   * Which rules this provider actually has. Email has no mention to require, and a switch for a rule the server
   * stores `false` and never reads would be a control that does nothing — worse than an absent one, because an
   * operator would believe they had turned something on.
   */
  const rules = (
    [
      ["allowUnlinkedPeople", endpoint.allowUnlinkedPeople],
      ["requireAtMention", endpoint.requireAtMention],
      ["allowDirectMessages", endpoint.allowDirectMessages],
      ["allowGroupChats", endpoint.allowGroupChats],
    ] as const
  ).filter(([field]) => !(endpoint.provider === "email" && field === "requireAtMention"));

  return (
    <li className="flex flex-col gap-3 rounded-[12px] border border-border/60 bg-card p-4">
      <div className="flex items-start gap-3">
        <ConnectorLogo slug={endpoint.provider} name={t(`provider.${endpoint.provider}`)} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {/* Who speaks here, said in the heading rather than in a detail row. It is the point of the card. */}
            <span className="text-[14px] font-medium text-foreground">{t("speaksAs", { agent: endpoint.agentName })}</span>
            <Badge variant={TONE[endpoint.status]}>{t(`status.${endpoint.status}`)}</Badge>
          </div>
          {/* Where this door is, in the provider's own terms: a workspace, or the address mail arrives at. */}
          <p className="text-[13px] leading-[19px] text-muted-foreground">
            {!endpoint.providerAccountLabel
              ? t(`provider.${endpoint.provider}`)
              : endpoint.provider === "email"
                ? t("inInbox", { address: endpoint.providerAccountLabel })
                : t("inWorkspace", { workspace: endpoint.providerAccountLabel })}
          </p>
        </div>
        <Switch
          id={`channel-${endpoint.id}-live`}
          checked={endpoint.status === "active"}
          disabled={patch.isPending}
          onCheckedChange={(next) => patch.mutate({ id: endpoint.id, patch: { status: next ? "active" : "paused" } }, { onError: (err) => toastError(err) })}
          aria-label={t("live")}
        />
      </div>
      <p className="text-[13px] leading-[19px] text-foreground">{t(`message.${endpoint.messageCode}`, { ...endpoint.messageParams })}</p>
      {/*
        The door. Four switches, each with the sentence that says what it lets in — `allowUnlinkedPeople` most of
        all, because it is the one that decides whether somebody nobody here has vouched for can make these
        agents work, and "allow unlinked people" on its own does not say that.
      */}
      <ul className="flex flex-col gap-2 border-t border-border/60 pt-3">
        {rules.map(([field, value]) => (
          <li key={field} className="flex items-start gap-3">
            <Switch id={`channel-${endpoint.id}-${field}`} checked={value} disabled={patch.isPending} onCheckedChange={(next) => set(field, next)} />
            <div className="min-w-0">
              <Label htmlFor={`channel-${endpoint.id}-${field}`} className="text-[13px] text-foreground">
                {t(`rule.${field}`)}
              </Label>
              <p className="text-[12px] leading-[17px] text-muted-foreground">{t(`ruleHint.${field}`)}</p>
            </div>
          </li>
        ))}
      </ul>
      <UnlinkedPeople companyId={companyId} endpoint={endpoint} />
    </li>
  );
}

/**
 * Who has spoken here that nobody has vouched for, and the one act that vouches for them.
 *
 * The channel already refuses them, and that default is right: a link is what turns words in a channel into an
 * instruction an agent will act on, so an unlinked person can inform these agents but never direct them. What
 * was missing is that the refusal was *silent* — a colleague posts in `#marketing`, nothing happens, and nowhere
 * in the product says why. From the operator's chair that is indistinguishable from a broken install.
 *
 * So this is mostly a visibility surface, and deliberately so. Linking is operator-only and has no self-service
 * path, because a stranger who could link themselves could make themselves an operator.
 */
function UnlinkedPeople({ companyId, endpoint }: { companyId: string; endpoint: ChatEndpoint }) {
  const t = useTranslations("connectors.channels.people");
  const toastError = useErrorToast();
  const principals = useChatPrincipals(companyId, endpoint.id);
  const link = useLinkChatIdentity(companyId, endpoint.id);
  const me = useMe();
  const [linking, setLinking] = useState<string | null>(null);

  const people = principals.data ?? [];
  if (people.length === 0) return null;

  const label = (person: ChatExternalPrincipal) => person.displayName ?? (person.handle ? `@${person.handle}` : person.externalId);

  return (
    <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
      <div>
        <p className="text-[13px] font-medium text-foreground">{t("title", { count: people.length })}</p>
        {/* Which of the two things is happening to them, because the switch above decides it and they differ. */}
        <p className="text-[12px] leading-[17px] text-muted-foreground">{endpoint.allowUnlinkedPeople ? t("hintAdmitted") : t("hintRefused")}</p>
      </div>
      <ul className="flex flex-col gap-1.5">
        {people.map((person) => (
          <li key={person.id} className="flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{label(person)}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={link.isPending || !me.data}
              onClick={() => {
                if (!me.data) return;
                setLinking(person.id);
                link.mutate(
                  { principalId: person.id, userId: me.data.user.id },
                  { onError: (err) => toastError(err), onSettled: () => setLinking(null) },
                );
              }}
            >
              {linking === person.id ? t("linking") : t("thisIsMe")}
            </Button>
          </li>
        ))}
      </ul>
      {/*
        One option, honestly labelled. There is one operator identity in the product today, so "this is me" is
        the only true thing a picker could offer; when real sign-in lands (P6b) this becomes a list of people and
        the button becomes a select. Offering an empty picker now would be a control that cannot be used.
      */}
      <p className="text-[12px] leading-[17px] text-muted-foreground">{t("oneOperator")}</p>
    </div>
  );
}

/**
 * The install. Three credentials and an agent, and the four rules chosen here rather than afterwards — a door is
 * hung open or shut, and asking later means it is open in the meantime.
 *
 * The credential fields are `type="password"` with autocomplete off, the same as the one other place in this
 * product where a credential is typed: a browser should keep no copy, and state is dropped when the dialog closes.
 */
function InstallDialog({ companyId, installed, onInstallingChange, onOpenChange }: { companyId: string; installed: number; onInstallingChange: (installing: boolean) => void; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("connectors.channels.install");
  const help = useTranslations("connectors.channels");
  const toastError = useErrorToast();
  const agents = useAgents(companyId);
  const start = useStartSlackInstall(companyId);
  const installEmail = useInstallEmailChannel(companyId);
  /**
   * Which kind of door this is, chosen first because it decides every field below it.
   *
   * Slack and a mailbox are the same object with the same rules on it, and they are asked for differently: Slack
   * wants an app's three credentials and a round trip through Slack's own consent page, while a mailbox wants a
   * key and an address and is finished when the request answers.
   */
  const [provider, setProvider] = useState<"slack" | "email">("slack");
  const [agentId, setAgentId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [address, setAddress] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [signingSecret, setSigningSecret] = useState("");
  const [requireAtMention, setRequireAtMention] = useState(true);
  const [allowUnlinkedPeople, setAllowUnlinkedPeople] = useState(false);
  const [allowDirectMessages, setAllowDirectMessages] = useState(true);
  const [allowGroupChats, setAllowGroupChats] = useState(false);
  const [awaiting, setAwaiting] = useState(false);

  // The install finishes in Slack's own tab, so the page polls while we wait and closes when a channel appears.
  useEffect(() => {
    onInstallingChange(awaiting);
    return () => onInstallingChange(false);
  }, [awaiting, onInstallingChange]);
  const [installedAtOpen] = useState(installed);
  useEffect(() => {
    if (awaiting && installed > installedAtOpen) close(false);
  }, [awaiting, installed, installedAtOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectable = (agents.data ?? []).filter((agent: Agent) => agent.status === "active");
  const pending = start.isPending || installEmail.isPending;
  const ready =
    agentId !== ""
    && (provider === "email" ? apiKey.trim() !== "" && address.trim() !== "" : clientId.trim() !== "" && clientSecret.trim() !== "" && signingSecret.trim() !== "")
    && !pending;

  const close = (next: boolean) => {
    if (!next) {
      // Every credential typed here is dropped when the dialog closes, whichever provider it was for.
      setClientSecret("");
      setSigningSecret("");
      setApiKey("");
      setAwaiting(false);
      start.reset();
      installEmail.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    if (provider === "email") {
      // No tab to open and nothing to wait for: an AgentMail key authorises us directly, so the channel exists
      // by the time this answers and the dialog has no reason to stay open.
      installEmail.mutate(
        { agentId, apiKey: apiKey.trim(), address: address.trim(), allowDirectMessages, allowGroupChats, allowUnlinkedPeople },
        { onSuccess: () => close(false), onError: (err) => toastError(err) },
      );
      return;
    }
    start.mutate(
      { agentId, clientId: clientId.trim(), clientSecret: clientSecret.trim(), signingSecret: signingSecret.trim(), requireAtMention, allowUnlinkedPeople, allowDirectMessages, allowGroupChats },
      {
        // Opened in the submit handler, so the browser treats the window as the operator's own doing.
        onSuccess: ({ authorizationUrl }) => {
          window.open(authorizationUrl, "_blank", "noopener,noreferrer");
          setAwaiting(true);
        },
        onError: (err) => toastError(err),
      },
    );
  };

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          {/* The heading and the button name the provider, because "Continue to Slack" on a mailbox form is a
              sentence about the wrong product. */}
          <DialogTitle>{provider === "email" ? t("headingEmail") : t("headingSlack")}</DialogTitle>
          <DialogDescription>{provider === "email" ? t("descriptionEmail") : t("description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="channel-provider" label={t("provider")} hint={t("providerHint")}>
            <Select value={provider} onValueChange={(next) => setProvider(next as "slack" | "email")}>
              <SelectTrigger id="channel-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="slack">{help("provider.slack")}</SelectItem>
                <SelectItem value="email">{help("provider.email")}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field id="channel-agent" label={t("agent")} hint={t("agentHint")}>
            <Select value={agentId} onValueChange={setAgentId}>
              <SelectTrigger id="channel-agent">
                <SelectValue placeholder={t("agentPlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {selectable.map((agent: Agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {agent.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {provider === "email" ? (
            <>
              <Field id="channel-address" label={t("address")} hint={t("addressHint")}>
                <Input id="channel-address" type="email" autoComplete="off" spellCheck={false} value={address} onChange={(event) => setAddress(event.target.value)} placeholder="support@acme.com" />
              </Field>
              <Field id="channel-api-key" label={t("apiKey")} hint={t("apiKeyHint")}>
                <Input id="channel-api-key" type="password" autoComplete="off" spellCheck={false} value={apiKey} onChange={(event) => setApiKey(event.target.value)} />
              </Field>
            </>
          ) : (
            <>
              <Field id="channel-client-id" label={t("clientId")} hint={t("clientIdHint")}>
                <Input id="channel-client-id" autoComplete="off" spellCheck={false} value={clientId} onChange={(event) => setClientId(event.target.value)} placeholder="1234567890.1234567890" />
              </Field>
              <Field id="channel-client-secret" label={t("clientSecret")}>
                <Input id="channel-client-secret" type="password" autoComplete="off" spellCheck={false} value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} />
              </Field>
              <Field id="channel-signing-secret" label={t("signingSecret")} hint={t("signingSecretHint")}>
                <Input id="channel-signing-secret" type="password" autoComplete="off" spellCheck={false} value={signingSecret} onChange={(event) => setSigningSecret(event.target.value)} />
              </Field>
            </>
          )}
          <ul className="flex flex-col gap-2 border-t border-border/60 pt-3">
            {(
              [
                ["allowUnlinkedPeople", allowUnlinkedPeople, setAllowUnlinkedPeople],
                ["requireAtMention", requireAtMention, setRequireAtMention],
                ["allowDirectMessages", allowDirectMessages, setAllowDirectMessages],
                ["allowGroupChats", allowGroupChats, setAllowGroupChats],
              ] as const
            )
              // There is no @mention in a mail message, so offering the switch would offer a rule with nothing
              // to apply to — the same filter the channel card already makes.
              .filter(([field]) => !(provider === "email" && field === "requireAtMention"))
              .map(([field, value, setValue]) => (
              <li key={field} className="flex items-start gap-3">
                <Switch id={`install-${field}`} checked={value} onCheckedChange={setValue} />
                <div className="min-w-0">
                  <Label htmlFor={`install-${field}`} className="text-[13px] text-foreground">
                    {help(`rule.${field}`)}
                  </Label>
                  <p className="text-[12px] leading-[17px] text-muted-foreground">{help(`ruleHint.${field}`)}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-[12px] leading-[17px] text-muted-foreground">
            <a href={provider === "email" ? AGENTMAIL_URL : SLACK_APP_URL} target="_blank" rel="noreferrer noopener" className="underline underline-offset-4">
              {provider === "email" ? t("whereEmail") : t("where")}
            </a>
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!ready}>
              {awaiting ? t("waiting") : pending ? t("submitting") : provider === "email" ? t("submitEmail") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

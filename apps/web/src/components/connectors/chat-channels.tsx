"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { CHAT_PROVIDERS, type Agent, type ChatEndpoint, type ChatProvider } from "@hindsight-os/shared";
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useChatEndpoints, useInstallTeams, useInstallTelegram, usePatchChatEndpoint, useStartDiscordInstall, useStartSlackInstall } from "@/lib/api/chat-channels";
import { useErrorToast } from "@/lib/api/errors";
import { Field } from "@/components/field";
import { ConnectorLogo } from "@/components/connectors/connector-logo";

/** Where an operator goes to get the details each provider asks them to copy out of its own settings page. */
const PROVIDER_CONSOLE: Record<ChatProvider, string> = {
  slack: "https://api.slack.com/apps",
  discord: "https://discord.com/developers/applications",
  telegram: "https://core.telegram.org/bots/features#botfather",
  teams: "https://portal.azure.com/#view/Microsoft_Azure_BotService/BotServiceCreateBlade",
};

const TONE: Record<ChatEndpoint["status"], "neutral" | "success" | "warning" | "destructive"> = {
  draft: "neutral",
  active: "success",
  paused: "neutral",
  attention: "warning",
  archived: "neutral",
};

/**
 * One credential field, and whether a browser should be allowed to keep a copy of it.
 *
 * `secret` is what decides `type="password"`, and it is per field rather than per form because not everything a
 * provider asks for is a secret: Discord's public key is, by design, public, and typing it into a masked box would
 * tell an operator something untrue about it.
 */
type InstallField = { name: string; secret: boolean; hint?: boolean; placeholder?: string };

/**
 * What each install asks for, in the order the provider's own page lists it.
 *
 * A table rather than four forms. The dialog below renders whichever row this names and submits whichever shape
 * the provider's route takes, so adding a fifth provider is a row here and a case in `submit` — and the four
 * rules, the agent picker and the "nothing is kept when this closes" behaviour cannot drift between providers,
 * because there is only one of each.
 */
const INSTALL_FIELDS: Record<ChatProvider, readonly InstallField[]> = {
  slack: [
    { name: "clientId", secret: false, hint: true, placeholder: "1234567890.1234567890" },
    { name: "clientSecret", secret: true },
    { name: "signingSecret", secret: true, hint: true },
  ],
  discord: [
    { name: "applicationId", secret: false, hint: true, placeholder: "123456789012345678" },
    { name: "clientSecret", secret: true },
    { name: "botToken", secret: true, hint: true },
    { name: "publicKey", secret: false, hint: true },
  ],
  telegram: [{ name: "botToken", secret: true, hint: true, placeholder: "123456789:AA…" }],
  teams: [
    { name: "appId", secret: false, hint: true },
    { name: "appPassword", secret: true },
    { name: "tenantId", secret: false, hint: true },
  ],
};

/** The two installs that finish in a tab the operator's own click opened, and so have something to wait for. */
const THROUGH_A_BROWSER: ReadonlySet<ChatProvider> = new Set<ChatProvider>(["slack", "discord"]);

/** What a field starts as. Only one has a sensible default, and it is the one most operators should not change. */
const INITIAL_VALUES: Record<string, string> = { tenantId: "botframework.com" };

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
  const providerName = t(`provider.${endpoint.provider}`);
  // Two of the four providers do not come to us until somebody pastes this address into their own settings, so
  // the card carries it. It is an address and not a credential — a request bearing it still has to prove itself.
  const showsAddress = endpoint.provider === "discord" || endpoint.provider === "teams";

  return (
    <li className="flex flex-col gap-3 rounded-[12px] border border-border/60 bg-card p-4">
      <div className="flex items-start gap-3">
        <ConnectorLogo slug={endpoint.provider} name={providerName} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {/* Who speaks here, said in the heading rather than in a detail row. It is the point of the card. */}
            <span className="text-[14px] font-medium text-foreground">{t("speaksAs", { agent: endpoint.agentName })}</span>
            <Badge variant={TONE[endpoint.status]}>{t(`status.${endpoint.status}`)}</Badge>
          </div>
          <p className="text-[13px] leading-[19px] text-muted-foreground">
            {endpoint.providerAccountLabel ? t("inWorkspace", { workspace: endpoint.providerAccountLabel, provider: providerName }) : providerName}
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
      {showsAddress ? (
        <div className="flex flex-col gap-1 border-t border-border/60 pt-3">
          <Label htmlFor={`channel-${endpoint.id}-address`} className="text-[13px] text-foreground">
            {t("address")}
          </Label>
          <Input id={`channel-${endpoint.id}-address`} readOnly value={endpoint.inboundUrl} onFocus={(event) => event.currentTarget.select()} className="font-mono text-[12px]" />
          <p className="text-[12px] leading-[17px] text-muted-foreground">{t("addressHint")}</p>
        </div>
      ) : null}
      {/*
        The door. Four switches, each with the sentence that says what it lets in — `allowUnlinkedPeople` most of
        all, because it is the one that decides whether somebody nobody here has vouched for can make these
        agents work, and "allow unlinked people" on its own does not say that.
      */}
      <ul className="flex flex-col gap-2 border-t border-border/60 pt-3">
        {(
          [
            ["allowUnlinkedPeople", endpoint.allowUnlinkedPeople],
            ["requireAtMention", endpoint.requireAtMention],
            ["allowDirectMessages", endpoint.allowDirectMessages],
            ["allowGroupChats", endpoint.allowGroupChats],
          ] as const
        ).map(([field, value]) => (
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
    </li>
  );
}

/**
 * The install. One form for four providers: where, who answers, that provider's credentials, and the four rules
 * chosen here rather than afterwards — a door is hung open or shut, and asking later means it is open in the
 * meantime.
 *
 * The credential fields are `type="password"` with autocomplete off, the same as the one other place in this
 * product where a credential is typed: a browser should keep no copy, and state is dropped when the dialog closes.
 */
function InstallDialog({ companyId, installed, onInstallingChange, onOpenChange }: { companyId: string; installed: number; onInstallingChange: (installing: boolean) => void; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("connectors.channels.install");
  const help = useTranslations("connectors.channels");
  const toastError = useErrorToast();
  const agents = useAgents(companyId);
  const slack = useStartSlackInstall(companyId);
  const discord = useStartDiscordInstall(companyId);
  const telegram = useInstallTelegram(companyId);
  const teams = useInstallTeams(companyId);
  const [provider, setProvider] = useState<ChatProvider>("slack");
  const [agentId, setAgentId] = useState("");
  const [values, setValues] = useState<Record<string, string>>(INITIAL_VALUES);
  const [requireAtMention, setRequireAtMention] = useState(true);
  const [allowUnlinkedPeople, setAllowUnlinkedPeople] = useState(false);
  const [allowDirectMessages, setAllowDirectMessages] = useState(true);
  const [allowGroupChats, setAllowGroupChats] = useState(false);
  const [awaiting, setAwaiting] = useState(false);

  // A two-step install finishes in the provider's own tab, so the page polls while we wait and closes when a
  // channel appears. A one-step install has nothing to wait for and closes on its own answer.
  useEffect(() => {
    onInstallingChange(awaiting);
    return () => onInstallingChange(false);
  }, [awaiting, onInstallingChange]);
  const [installedAtOpen] = useState(installed);
  useEffect(() => {
    if (awaiting && installed > installedAtOpen) close(false);
  }, [awaiting, installed, installedAtOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const fields = INSTALL_FIELDS[provider];
  const pending = slack.isPending || discord.isPending || telegram.isPending || teams.isPending;
  const selectable = (agents.data ?? []).filter((agent: Agent) => agent.status === "active");
  const rules = { requireAtMention, allowUnlinkedPeople, allowDirectMessages, allowGroupChats };
  const value = (name: string) => (values[name] ?? "").trim();
  const ready = agentId !== "" && fields.every((field) => value(field.name) !== "") && !pending;

  const close = (next: boolean) => {
    if (!next) {
      // Every credential that was typed, dropped. Nothing here is worth keeping once the dialog is gone.
      setValues(INITIAL_VALUES);
      setAwaiting(false);
      slack.reset();
      discord.reset();
      telegram.reset();
      teams.reset();
    }
    onOpenChange(next);
  };

  /** Opened in the submit handler, so the browser treats the window as the operator's own doing. */
  const openAuthorization = ({ authorizationUrl }: { authorizationUrl: string }) => {
    window.open(authorizationUrl, "_blank", "noopener,noreferrer");
    setAwaiting(true);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    const onError = (err: unknown) => toastError(err);
    switch (provider) {
      case "slack":
        return slack.mutate({ agentId, clientId: value("clientId"), clientSecret: value("clientSecret"), signingSecret: value("signingSecret"), ...rules }, { onSuccess: openAuthorization, onError });
      case "discord":
        return discord.mutate(
          { agentId, applicationId: value("applicationId"), clientSecret: value("clientSecret"), botToken: value("botToken"), publicKey: value("publicKey"), ...rules },
          { onSuccess: openAuthorization, onError },
        );
      case "telegram":
        return telegram.mutate({ agentId, botToken: value("botToken"), ...rules }, { onSuccess: () => close(false), onError });
      case "teams":
        return teams.mutate({ agentId, appId: value("appId"), appPassword: value("appPassword"), tenantId: value("tenantId"), ...rules }, { onSuccess: () => close(false), onError });
    }
  };

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t(`description.${provider}`)}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="channel-provider" label={t("provider")} hint={t("providerHint")}>
            <Select
              value={provider}
              onValueChange={(next) => {
                setProvider(next as ChatProvider);
                // A credential typed for one provider is not a credential for another, so the fields start over.
                setValues(INITIAL_VALUES);
              }}
            >
              <SelectTrigger id="channel-provider">
                <SelectValue placeholder={t("providerPlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {CHAT_PROVIDERS.map((candidate) => (
                  <SelectItem key={candidate} value={candidate}>
                    {help(`provider.${candidate}`)}
                  </SelectItem>
                ))}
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
          {fields.map((field) => (
            <Field key={field.name} id={`channel-${field.name}`} label={t(`field.${field.name}`)} {...(field.hint ? { hint: t(`fieldHint.${field.name}`) } : {})}>
              <Input
                id={`channel-${field.name}`}
                {...(field.secret ? { type: "password" } : {})}
                autoComplete="off"
                spellCheck={false}
                value={values[field.name] ?? ""}
                onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))}
                {...(field.placeholder ? { placeholder: field.placeholder } : {})}
              />
            </Field>
          ))}
          <ul className="flex flex-col gap-2 border-t border-border/60 pt-3">
            {(
              [
                ["allowUnlinkedPeople", allowUnlinkedPeople, setAllowUnlinkedPeople],
                ["requireAtMention", requireAtMention, setRequireAtMention],
                ["allowDirectMessages", allowDirectMessages, setAllowDirectMessages],
                ["allowGroupChats", allowGroupChats, setAllowGroupChats],
              ] as const
            ).map(([field, checked, setValue]) => (
              <li key={field} className="flex items-start gap-3">
                <Switch id={`install-${field}`} checked={checked} onCheckedChange={setValue} />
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
            <a href={PROVIDER_CONSOLE[provider]} target="_blank" rel="noreferrer noopener" className="underline underline-offset-4">
              {t(`where.${provider}`)}
            </a>
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!ready}>
              {awaiting && THROUGH_A_BROWSER.has(provider) ? t("waiting") : pending ? t("submitting") : t(`submit.${provider}`)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

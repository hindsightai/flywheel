"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { CHAT_PROVIDERS, type Agent, type ChatEndpoint, type ChatExternalPrincipal, type ChatProvider } from "@hindsight-os/shared";
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useChatEndpoints, useChatPrincipals, useInstallEmailChannel, useInstallTeams, useInstallTelegram, useLinkChatIdentity, usePatchChatEndpoint, useStartDiscordInstall, useStartSlackInstall } from "@/lib/api/chat-channels";
import { useErrorToast } from "@/lib/api/errors";
import { useMe } from "@/lib/api/me";
import { Field } from "@/components/field";
import { ConnectorLogo } from "@/components/connectors/connector-logo";

/** Where an operator goes to get the details each provider asks them to copy out of its own settings page. */
const PROVIDER_CONSOLE: Record<InstallableProvider, string> = {
  slack: "https://api.slack.com/apps",
  discord: "https://discord.com/developers/applications",
  telegram: "https://core.telegram.org/bots/features#botfather",
  teams: "https://portal.azure.com/#view/Microsoft_Azure_BotService/BotServiceCreateBlade",
  email: "https://agentmail.to",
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
/**
 * The providers this dialog can actually install, which is not every provider the product serves.
 *
 * GitHub is absent on purpose. Its install is three hops — we hand GitHub an app manifest, its own page creates
 * the App, and it hands the credentials back exactly once — so it is not a form with fields and offering it here
 * would be offering a control that cannot finish. A channel on GitHub is created through its route until that
 * flow has a page of its own; the card renders one correctly once it exists.
 */
type InstallableProvider = Exclude<ChatProvider, "github">;

const INSTALLABLE_PROVIDERS: readonly InstallableProvider[] = CHAT_PROVIDERS.filter((candidate): candidate is InstallableProvider => candidate !== "github");

const INSTALL_FIELDS: Record<InstallableProvider, readonly InstallField[]> = {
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
  /**
   * The inbox is not a credential and the key is. Which is the reason this table is per field rather than per
   * form: an address typed into a masked box would tell an operator something untrue about it, and a key typed
   * into a plain one would let their browser keep a copy.
   */
  email: [
    { name: "address", secret: false, hint: true, placeholder: "support@acme.com" },
    { name: "apiKey", secret: true, hint: true },
  ],
};

/**
 * The installs that finish in a tab the operator's own click opened, and so have something to wait for.
 *
 * Telegram, Teams and email are not here: each is opened with a credential the operator already holds, so the
 * request that creates the channel is the whole of it and the dialog closes itself.
 */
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
        {/* The provider's own mark, from the row rather than the one this card was first written for. */}
        <ConnectorLogo slug={endpoint.provider} name={providerName} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {/* Who speaks here, said in the heading rather than in a detail row. It is the point of the card. */}
            <span className="text-[14px] font-medium text-foreground">{t("speaksAs", { agent: endpoint.agentName })}</span>
            <Badge variant={TONE[endpoint.status]}>{t(`status.${endpoint.status}`)}</Badge>
          </div>
          {/*
            Where it is installed, in the provider's own terms, one sentence per provider rather than one shared
            one with the provider's name substituted in. "In support@acme.com on Email" is grammatical and tells
            an operator nothing; a Slack workspace is not a GitHub account, and a mailbox is neither.
          */}
          <p className="text-[13px] leading-[19px] text-muted-foreground">
            {endpoint.providerAccountLabel ? t(`where.${endpoint.provider}`, { account: endpoint.providerAccountLabel }) : providerName}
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
        )
          // Which rules this provider actually has. Email has no mention to require, and a switch for a rule the
          // server will not apply is a control that does nothing — worse than an absent one.
          .filter(([field]) => !(endpoint.provider === "email" && field === "requireAtMention"))
          .map(([field, value]) => (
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
  const email = useInstallEmailChannel(companyId);
  const [provider, setProvider] = useState<InstallableProvider>("slack");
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
  const pending = slack.isPending || discord.isPending || telegram.isPending || teams.isPending || email.isPending;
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
      email.reset();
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
      case "email":
        // No `requireAtMention`: there is no mention in a mail message, and the route's schema does not take one.
        return email.mutate(
          { agentId, address: value("address"), apiKey: value("apiKey"), allowDirectMessages, allowGroupChats, allowUnlinkedPeople },
          { onSuccess: () => close(false), onError },
        );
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
                setProvider(next as InstallableProvider);
                // A credential typed for one provider is not a credential for another, so the fields start over.
                setValues(INITIAL_VALUES);
              }}
            >
              <SelectTrigger id="channel-provider">
                <SelectValue placeholder={t("providerPlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {INSTALLABLE_PROVIDERS.map((candidate) => (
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
            )
              // There is no @mention in a mail message, so offering the switch would offer a rule with nothing to
              // apply to — the same filter the channel card makes for an email endpoint.
              .filter(([field]) => !(provider === "email" && field === "requireAtMention"))
              .map(([field, checked, setValue]) => (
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

"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { kindToolName, type AggregatorAccount, type AggregatorProvider, type PendingConnect } from "@hindsight-os/shared";
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input } from "@hindsight-os/ui";
import { useCheckAggregator, useConnectAggregator, useDisconnectAggregator, useStartAggregatorOAuth } from "@/lib/api/aggregators";
import { useErrorToast } from "@/lib/api/errors";
import { useFinishPendingConnect, usePendingConnect } from "@/lib/api/connector-ways";
import { useRouter } from "@/i18n/navigation";
import { formatDateTime } from "@/lib/format";
import { Field } from "@/components/field";
import { ConnectorLogo } from "@/components/connectors/connector-logo";

/**
 * Where each provider's key is issued and where its endpoint lives.
 *
 * `defaultUrl` mirrors the server's descriptor: Composio has one address for every account, so the field is
 * prefilled and most operators never touch it; an Arcade gateway is created by the operator with the tools they
 * chose on it, so only they know where theirs is and the field starts empty.
 */
const PROVIDER: Record<AggregatorProvider, { apiKeyUrl: string; defaultUrl: string; placeholder: string; needsUserId: boolean; credentialIsUrl?: boolean }> = {
  composio: { apiKeyUrl: "https://platform.composio.dev", defaultUrl: "https://connect.composio.dev/mcp", placeholder: "https://connect.composio.dev/mcp", needsUserId: false },
  arcade: { apiKeyUrl: "https://app.arcade.dev", defaultUrl: "", placeholder: "https://api.arcade.dev/mcp/your-gateway", needsUserId: true },
  /**
   * The one provider with no key field, because Zapier issues no key. An operator builds a server in Zapier's
   * console and is handed a single URL with the token inside it, so that URL is both the address and the
   * credential: it is typed into a password field, stored in the vault, and only its origin is ever displayed.
   */
  zapier: { apiKeyUrl: "https://mcp.zapier.com", defaultUrl: "", placeholder: "https://mcp.zapier.com/api/mcp/s/.../mcp", needsUserId: false, credentialIsUrl: true },
  executor: { apiKeyUrl: "https://executor.sh/docs/mcp-proxy", defaultUrl: "", placeholder: "https://your-executor.example.com/mcp", needsUserId: false },
};

/** `composio` → `Composio`, so one key name per provider rather than a lookup table of two entries. */
const cap = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

const TONE: Record<AggregatorAccount["status"], "neutral" | "success" | "warning" | "destructive"> = {
  not_connected: "neutral",
  connected: "success",
  unreachable: "warning",
  rejected: "destructive",
};

/**
 * The company's own Composio and Arcade logins, at the top of Connectors because nothing below them works until
 * one is connected. Both providers are always shown, connected or not: the page's job is to say what this company
 * *could* reach, and a provider you have not connected is the most important thing on it.
 */
export function AggregatorAccounts({
  companyId,
  accounts,
  onSigningInChange,
  pending = null,
}: {
  companyId: string;
  accounts: AggregatorAccount[];
  onSigningInChange?: ((signingIn: boolean) => void) | undefined;
  /** A pending connect that sent the person here, from `?pending=`. */
  pending?: string | null | undefined;
}) {
  const t = useTranslations("connectors.accounts");
  const router = useRouter();
  // The tab that started the connect reads the pending connect every 3 seconds. A 404 stops it and shows nothing.
  const pendingConnect = usePendingConnect(companyId, pending, { poll: true });
  const row = pendingConnect.data ?? null;
  useEffect(() => {
    // The tool connected. The pending connect is gone, so go back to the page that started it.
    if (row?.status === "connected") router.push(row.returnPath);
  }, [row?.status, row?.returnPath, router]);
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-[14px] font-medium text-foreground">{t("title")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {accounts.map((account) => (
          <AccountCard key={account.provider} companyId={companyId} account={account} onSigningInChange={onSigningInChange} pending={row && row.provider === account.provider && row.status !== "connected" ? row : null} />
        ))}
      </ul>
    </section>
  );
}

function AccountCard({ companyId, account, onSigningInChange, pending }: { companyId: string; account: AggregatorAccount; onSigningInChange?: ((signingIn: boolean) => void) | undefined; pending: PendingConnect | null }) {
  const t = useTranslations("connectors.accounts");
  const toastError = useErrorToast();
  const check = useCheckAggregator(companyId);
  const disconnect = useDisconnectAggregator(companyId);
  const [dialogOpen, setDialogOpen] = useState(false);
  // A pending connect for this provider opens its dialog once. The person may close it.
  const pendingId = pending?.id ?? null;
  useEffect(() => {
    if (pendingId) setDialogOpen(true);
  }, [pendingId]);
  const connected = account.status !== "not_connected";
  const name = t(`provider.${account.provider}`);
  const router = useRouter();
  const finish = useFinishPendingConnect(companyId);
  // A connect waits on this provider. Finish it in this tab: follow the tool's own sign-in, or go back.
  const finishPending = pending
    ? () =>
        finish.mutate(pending.id, {
          onSuccess: (result) => {
            if (result.authorizationUrl) window.location.assign(result.authorizationUrl);
            else if (result.status === "connected") router.push(pending.returnPath);
          },
        })
    : undefined;

  return (
    <li className="flex flex-col gap-3 rounded-[12px] border border-border/60 bg-card p-4">
      <div className="flex items-start gap-3">
        <ConnectorLogo slug={account.provider} name={name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-medium text-foreground">{name}</span>
            <Badge variant={TONE[account.status]}>{t(`status.${account.status}`)}</Badge>
          </div>
          <p className="text-[13px] leading-[19px] text-muted-foreground">{t(`blurb.${account.provider}`)}</p>
        </div>
      </div>

      {/*
        One sentence about the last check, rendered from the code the server stored. The provider's own words are
        never here: Composio's 401 body quotes a masked fragment of the key back at you, so none of it is kept.
      */}
      <p className="text-[13px] leading-[19px] text-foreground">{t(`message.${account.messageCode}`, { ...account.messageParams, name })}</p>
      {/* Who the agents act as is not a detail to hide: it decides which accounts the tools can reach. */}
      {account.userId ? <p className="text-[12px] text-muted-foreground">{t("actingAs", { user: account.userId })}</p> : null}
      {account.checkedAt ? <p className="text-[12px] text-muted-foreground">{t("checkedAt", { when: formatDateTime(account.checkedAt) })}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant={connected ? "outline" : "gradient"} size="sm" onClick={() => setDialogOpen(true)}>
          {connected ? t("replace") : t("connect")}
        </Button>
        {connected ? (
          <>
            <Button variant="ghost" size="sm" disabled={check.isPending} onClick={() => check.mutate({ provider: account.provider }, { onError: (err) => toastError(err) })}>
              {check.isPending ? t("checking") : t("check")}
            </Button>
            <Button variant="ghost" size="sm" disabled={disconnect.isPending} onClick={() => disconnect.mutate({ provider: account.provider }, { onError: (err) => toastError(err) })}>
              {t("disconnect")}
            </Button>
          </>
        ) : null}
      </div>
      {dialogOpen ? (
        <ConnectDialog
          companyId={companyId}
          provider={account.provider}
          name={name}
          currentUrl={account.url}
          currentUserId={account.userId}
          supportsOAuth={account.supportsOAuth}
          status={account.status}
          pending={pending}
          onKeySaved={finishPending}
          onSigningInChange={onSigningInChange}
          onOpenChange={setDialogOpen}
        />
      ) : null}
    </li>
  );
}

/**
 * One field, and it is the only place in this product a credential is typed. It is `type="password"` with
 * autocomplete off so a browser does not keep a copy, and the value is dropped from state the moment the dialog
 * closes — the key's home is the vault, which the server writes before it checks anything.
 */
export function ConnectDialog({
  companyId,
  provider,
  name,
  currentUrl,
  currentUserId,
  supportsOAuth,
  status,
  pending = null,
  onKeySaved,
  onSigningInChange,
  onOpenChange,
}: {
  companyId: string;
  provider: AggregatorProvider;
  name: string;
  currentUrl: string | null;
  currentUserId: string | null;
  supportsOAuth: boolean;
  status: AggregatorAccount["status"];
  /** The connect that waits on this provider. After the setup, the dialog finishes it. */
  pending?: PendingConnect | null | undefined;
  /** The key is saved and the provider took it. The card finishes the pending connect, because the dialog closes. */
  onKeySaved?: (() => void) | undefined;
  onSigningInChange?: ((signingIn: boolean) => void) | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("connectors.accounts.dialog");
  // The field labels and hints live one level up, beside the card's own copy, because they describe the provider
  // rather than the dialog.
  const help = useTranslations("connectors.accounts");
  const toastError = useErrorToast();
  const connect = useConnectAggregator(companyId);
  const [apiKey, setApiKey] = useState("");
  const [url, setUrl] = useState(currentUrl ?? PROVIDER[provider].defaultUrl);
  const [userId, setUserId] = useState(currentUserId ?? "");
  const needsUserId = PROVIDER[provider].needsUserId;
  // Zapier's address *is* its credential, so there is one field rather than two and it is not shown as you type.
  const credentialIsUrl = PROVIDER[provider].credentialIsUrl === true;
  // Where a provider offers a sign-in it is the path an operator will already have used, so the key form is
  // behind a link rather than in front of it. Arcade never asked Chris for a key; we should not either.
  const [showKeyForm, setShowKeyForm] = useState(!supportsOAuth);
  const startOAuth = useStartAggregatorOAuth(companyId);
  const pendingTool = pending ? (kindToolName(pending.identity) ?? pending.identity) : null;
  // True from the moment the browser is sent to the provider until this account comes back connected. It drives
  // the page's polling, because the authorization completes in another tab and nothing here would otherwise hear.
  const [awaitingSignIn, setAwaitingSignIn] = useState(false);
  useEffect(() => {
    onSigningInChange?.(awaitingSignIn);
    return () => onSigningInChange?.(false);
  }, [awaitingSignIn, onSigningInChange]);
  useEffect(() => {
    // The whole point of the wait: the operator finished in the other tab, so get out of their way.
    if (awaitingSignIn && status === "connected") close(false);
  }, [awaitingSignIn, status]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = (credentialIsUrl ? url.trim().length > 0 : apiKey.trim().length > 0 && url.trim().length > 0) && (!needsUserId || userId.trim().length > 0) && !connect.isPending;

  const close = (next: boolean) => {
    if (!next) {
      setApiKey("");
      setAwaitingSignIn(false);
      connect.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    connect.mutate(
      // No `apiKey` at all for a url-credential provider: there is nothing to send, and sending an empty string
      // would be sending a credential the operator never gave us.
      { provider, ...(credentialIsUrl ? {} : { apiKey: apiKey.trim() }), url: url.trim(), ...(needsUserId ? { userId: userId.trim() } : {}) },
      {
        // The result is the whole point: a stored key that the provider refused still closes this dialog, because
        // what the operator needs next is on the card, not in here.
        onSuccess: (saved) => {
          close(false);
          if (saved.status === "connected") onKeySaved?.();
        },
        onError: (err) => toastError(err),
      },
    );
  };

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("heading", { name })}</DialogTitle>
          <DialogDescription>
            {t("description", { name })}
            {pendingTool ? ` ${help("thenTool", { tool: pendingTool })}` : null}
          </DialogDescription>
        </DialogHeader>
        {supportsOAuth ? (
          <div className="flex flex-col gap-3">
            {/* The gateway address is still ours to ask for: only the operator knows which gateway is theirs. */}
            <Field id="aggregator-gateway" label={help("gatewayFirst")} hint={help("gatewayFirstHint")}>
              <Input id="aggregator-gateway" type="url" inputMode="url" spellCheck={false} value={url} onChange={(event) => setUrl(event.target.value)} placeholder={PROVIDER[provider].placeholder} />
            </Field>
            <Button
              type="button"
              variant="gradient"
              disabled={url.trim().length === 0 || startOAuth.isPending}
              onClick={() =>
                startOAuth.mutate(
                  { provider, url: url.trim(), ...(pending ? { pendingId: pending.id } : {}) },
                  {
                    // Opened here, in the click's own handler, so the browser treats it as the operator's doing.
                    onSuccess: ({ authorizationUrl }) => {
                      window.open(authorizationUrl, "_blank", "noopener,noreferrer");
                      setAwaitingSignIn(true);
                    },
                    onError: (err) => toastError(err),
                  },
                )
              }
            >
              {startOAuth.isPending || awaitingSignIn ? help("signingIn", { name }) : help("signIn", { name })}
            </Button>
            <p className="text-[12px] leading-[17px] text-muted-foreground">{awaitingSignIn ? help("waitingForSignIn", { name }) : help("signInHint", { name })}</p>
            {!showKeyForm ? (
              <>
                <button type="button" className="self-start text-[12px] text-muted-foreground underline underline-offset-4" onClick={() => setShowKeyForm(true)}>
                  {help("useKeyInstead")}
                </button>
                {/* The sign-in path has no form, so it needs its own way out: a dialog whose only exit is the
                    corner × is a dialog an operator gets stuck in, which is how this one was found. */}
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => close(false)}>
                    {t("cancel")}
                  </Button>
                </DialogFooter>
              </>
            ) : null}
          </div>
        ) : null}
        {showKeyForm ? (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {/*
            The key field says which *kind* of key this is, because both providers issue more than one and only
            one of them opens an MCP session. Composio's REST docs describe a project key that this endpoint does
            not accept, and a key refused for that reason looks identical to a key typed wrong.
          */}
          {credentialIsUrl ? (
            /*
              One field, and it is a password field even though it is a URL — because it is a credential. The
              token is inside the address Zapier generated, so this is typed, stored and never read back, exactly
              like a key. `type="password"` rather than `type="url"` for the same reason: a browser offering to
              remember this in its URL history would be remembering the token.
            */
            <Field id="aggregator-generated-url" label={help(`generatedUrl${cap(provider)}`)} hint={help(`generatedUrlHelp${cap(provider)}`)}>
              <Input
                id="aggregator-generated-url"
                type="password"
                autoComplete="off"
                spellCheck={false}
                autoFocus
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder={PROVIDER[provider].placeholder}
              />
            </Field>
          ) : (
            <>
              <Field id="aggregator-key" label={t("apiKey", { name })} hint={help(`keyHelp${cap(provider)}`)}>
                <Input
                  id="aggregator-key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={t("apiKeyPlaceholder")}
                />
              </Field>
              {supportsOAuth ? null : (
                <Field id="aggregator-url" label={help("url")} hint={help(`urlHelp${cap(provider)}`)}>
                  <Input id="aggregator-url" type="url" inputMode="url" spellCheck={false} value={url} onChange={(event) => setUrl(event.target.value)} placeholder={PROVIDER[provider].placeholder} />
                </Field>
              )}
            </>
          )}
          {needsUserId ? (
            <Field id="aggregator-user" label={help("userId")} hint={help(`userIdHelp${cap(provider)}`)}>
              <Input id="aggregator-user" autoComplete="off" spellCheck={false} value={userId} onChange={(event) => setUserId(event.target.value)} placeholder="you@example.com" />
            </Field>
          ) : null}
          <p className="text-[12px] leading-[17px] text-muted-foreground">
            <a href={PROVIDER[provider].apiKeyUrl} target="_blank" rel="noreferrer noopener" className="underline underline-offset-4">
              {t("where", { name })}
            </a>
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!ready}>
              {connect.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

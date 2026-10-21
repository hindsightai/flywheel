"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { AggregatorAccount, AggregatorProvider } from "@hindsight-os/shared";
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input } from "@hindsight-os/ui";
import { useCheckAggregator, useConnectAggregator, useDisconnectAggregator } from "@/lib/api/aggregators";
import { useErrorToast } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/format";
import { Field } from "@/components/field";
import { ConnectorLogo } from "@/components/connectors/connector-logo";

/** Where each provider's key is issued, so nobody has to go and find it mid-form. */
const API_KEY_URL: Record<AggregatorProvider, string> = {
  composio: "https://app.composio.dev/developers",
  arcade: "https://api.arcade.dev/dashboard/api-keys",
};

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
export function AggregatorAccounts({ companyId, accounts }: { companyId: string; accounts: AggregatorAccount[] }) {
  const t = useTranslations("connectors.accounts");
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-[14px] font-medium text-foreground">{t("title")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {accounts.map((account) => (
          <AccountCard key={account.provider} companyId={companyId} account={account} />
        ))}
      </ul>
    </section>
  );
}

function AccountCard({ companyId, account }: { companyId: string; account: AggregatorAccount }) {
  const t = useTranslations("connectors.accounts");
  const toastError = useErrorToast();
  const check = useCheckAggregator(companyId);
  const disconnect = useDisconnectAggregator(companyId);
  const [dialogOpen, setDialogOpen] = useState(false);
  const connected = account.status !== "not_connected";
  const name = t(`provider.${account.provider}`);

  return (
    <li className="flex flex-col gap-3 rounded-[12px] border border-border/60 bg-card p-4">
      <div className="flex items-start gap-3">
        <ConnectorLogo slug={account.provider} name={name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-medium text-foreground">{name}</span>
            <Badge variant={TONE[account.status]}>{t(`status.${account.status}`)}</Badge>
          </div>
          <p className="text-[13px] leading-[19px] text-muted-foreground">{t("blurb", { name })}</p>
        </div>
      </div>

      {/*
        One sentence about the last check, rendered from the code the server stored. The provider's own words are
        never here: Composio's 401 body quotes a masked fragment of the key back at you, so none of it is kept.
      */}
      <p className="text-[13px] leading-[19px] text-foreground">{t(`message.${account.messageCode}`, { ...account.messageParams, name })}</p>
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
      {dialogOpen ? <ConnectDialog companyId={companyId} provider={account.provider} name={name} onOpenChange={setDialogOpen} /> : null}
    </li>
  );
}

/**
 * One field, and it is the only place in this product a credential is typed. It is `type="password"` with
 * autocomplete off so a browser does not keep a copy, and the value is dropped from state the moment the dialog
 * closes — the key's home is the vault, which the server writes before it checks anything.
 */
function ConnectDialog({ companyId, provider, name, onOpenChange }: { companyId: string; provider: AggregatorProvider; name: string; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("connectors.accounts.dialog");
  const toastError = useErrorToast();
  const connect = useConnectAggregator(companyId);
  const [apiKey, setApiKey] = useState("");

  const close = (next: boolean) => {
    if (!next) {
      setApiKey("");
      connect.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (apiKey.trim().length === 0 || connect.isPending) return;
    connect.mutate(
      { provider, apiKey: apiKey.trim() },
      {
        // The result is the whole point: a stored key that the provider refused still closes this dialog, because
        // what the operator needs next is on the card, not in here.
        onSuccess: () => close(false),
        onError: (err) => toastError(err),
      },
    );
  };

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("heading", { name })}</DialogTitle>
          <DialogDescription>{t("description", { name })}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="aggregator-key" label={t("apiKey", { name })}>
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
          <p className="text-[12px] leading-[17px] text-muted-foreground">
            <a href={API_KEY_URL[provider]} target="_blank" rel="noreferrer noopener" className="underline underline-offset-4">
              {t("where", { name })}
            </a>
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={apiKey.trim().length === 0 || connect.isPending}>
              {connect.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

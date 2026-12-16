"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { ConnectorConnectResult, ConnectorListItem, ConnectorMethod } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input } from "@hindsight-os/ui";
import { ApiClientError, fieldErrors } from "@/lib/api/client";
import { useErrorToast } from "@/lib/api/errors";
import { useConnectConnector } from "@/lib/api/connectors";
import { useToolWays } from "@/lib/api/connector-ways";
import { GoogleWorkspaceSignIn, googleOAuthClientKey } from "./google-workspace-sign-in";
import { WaysList } from "@/components/connectors/ways-list";
import { Field, fieldControlProps } from "@/components/field";
import { useCompany } from "@/components/company-context";
import { useConnectWay } from "@/components/connectors/use-connect-way";

/**
 * Connecting a service by one of its own methods: the method decides the dialog.
 *
 * `oauth` is a sign-in — one button, and the browser does the rest. `api_key` renders the fields the definition
 * declares; a secret one is a password box whose value goes to the vault and is never read back. `none` is a
 * click. Where the method has no fixed address, the operator supplies one. A service with one method skips
 * the picker.
 */
export function DirectConnectDialog({ companyId, connector, open, onOpenChange, onAuthorizationUrl, onConnected }: { companyId: string; connector: ConnectorListItem; open: boolean; onOpenChange: (open: boolean) => void; onAuthorizationUrl: (url: string) => void; onConnected: (result: ConnectorConnectResult) => void }) {
  const t = useTranslations("connectors.direct");
  const client = useQueryClient();
  const toastError = useErrorToast();
  const connect = useConnectConnector(companyId);
  const methods = connector.methods;
  const [methodKey, setMethodKey] = useState<string>(methods[0]?.key ?? "");
  const method: ConnectorMethod | undefined = methods.find((m) => m.key === methodKey) ?? methods[0];
  const [serverUrl, setServerUrl] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const serverErrors = fieldErrors(connect.error);
  // The other ways to connect the same tool, best first. The form below is the direct way, so the list leaves it out.
  const ways = useToolWays(companyId, connector.identity, { enabled: open });
  const otherWays = ways.data ? { ...ways.data, ways: ways.data.ways.filter((way) => way.kind !== "direct") } : null;
  const company = useCompany();
  const other = useConnectWay(companyId, company.slug, `/c/${company.slug}/connectors?section=browse`, { onAuthorization: () => onOpenChange(false) });
  if (!method) return null;
  const google = method.oauthClient === "google";
  const needsAddress = !method.serverUrl;
  const canSubmit = !connect.isPending && (!needsAddress || serverUrl.trim().length > 0) && method.fields.every((field) => !field.required || (values[field.key] ?? "").trim().length > 0);

  const close = (next: boolean) => {
    if (!next) {
      setValues({});
      setServerUrl("");
      connect.reset();
    }
    onOpenChange(next);
  };

  const submit = () => {
    if (!canSubmit) return;
    connect.mutate(
      { identity: connector.identity, method: method.key, ...(needsAddress ? { serverUrl: serverUrl.trim() } : {}), values },
      {
        onSuccess: (result) => {
          if (result.status === "authorization_required" && result.authorizationUrl) {
            onAuthorizationUrl(result.authorizationUrl);
            close(false);
            return;
          }
          onConnected(result);
          close(false);
        },
        onError: (err) => {
          if (google && err instanceof ApiClientError && err.code === "connector_oauth_client_required") {
            void client.invalidateQueries({ queryKey: googleOAuthClientKey(companyId) });
          }
          toastError(err);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title", { service: connector.name })}</DialogTitle>
          <DialogDescription>{google ? t("google.description", { service: connector.name }) : method.whenToUse ?? t(`how.${method.auth}`, { service: connector.name })}</DialogDescription>
        </DialogHeader>
        {!google && <p className="text-[11.5px] font-semibold text-muted-foreground">{t("suggested")}</p>}
        {methods.length > 1 && (
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("method")}>
            {methods.map(candidate => <Button key={candidate.key} type="button" role="radio" aria-checked={candidate.key === method.key} variant={candidate.key === method.key ? "default" : "outline"} size="sm" onClick={() => { setValues({}); setServerUrl(""); setMethodKey(candidate.key); }}>{candidate.label}</Button>)}
          </div>
        )}
        {google ? open && <GoogleWorkspaceSignIn companyId={companyId} connecting={connect.isPending} onSignIn={submit} /> : <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {needsAddress ? (
            <Field id="direct-server-url" label={t("address")} error={serverErrors.serverUrl} hint={t("addressHint")}>
              <Input id="direct-server-url" {...fieldControlProps("direct-server-url", { error: serverErrors.serverUrl })} type="url" value={serverUrl} placeholder={method.serverUrlPlaceholder ?? "https://"} onChange={(event) => setServerUrl(event.target.value)} />
            </Field>
          ) : (
            <p className="text-[12px] text-muted-foreground">{t("addressFixed", { url: method.serverUrl ?? "" })}</p>
          )}
          {method.fields.map((field) => (
            <Field key={field.key} id={`direct-${field.key}`} label={field.label} error={serverErrors[`values.${field.key}`]} hint={field.help}>
              <Input id={`direct-${field.key}`} {...fieldControlProps(`direct-${field.key}`, { error: serverErrors[`values.${field.key}`] })} type={field.secret || field.type === "password" ? "password" : field.type === "url" ? "url" : "text"} autoComplete="off" value={values[field.key] ?? ""} placeholder={field.placeholder} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })} />
            </Field>
          ))}
          <div className="flex justify-end">
            <Button type="submit" disabled={!canSubmit}>
              {connect.isPending ? t("connecting") : method.auth === "oauth" ? t("signIn") : t("connect")}
            </Button>
          </div>
        </form>}
        {otherWays && otherWays.ways.length > 0 ? (
          <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
            <p className="text-[11.5px] font-semibold text-muted-foreground">{t("otherWays")}</p>
            <WaysList tool={otherWays} busy={other.busy} canConnect={(way) => way.kind === "aggregator"} onConnect={(way) => other.run(otherWays, way)} />
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => close(false)}>
            {t("cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

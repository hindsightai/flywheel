"use client";

import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, Input } from "@hindsight-os/ui";
import { ConnectorOAuthClientStatus } from "@hindsight-os/shared";
import { apiFetch, fieldErrors } from "@/lib/api/client";
import { Field, fieldControlProps } from "@/components/field";

export const googleOAuthClientKey = (companyId: string) => ["company", companyId, "connector-oauth-client", "google"] as const;

export function GoogleWorkspaceSignIn({ companyId, connecting, onSignIn }: {
  companyId: string; connecting: boolean; onSignIn: () => void;
}) {
  const t = useTranslations("connectors.direct.google");
  const id = useId();
  const client = useQueryClient();
  const path = `/companies/${companyId}/connectors/oauth-clients/google`;
  const queryKey = googleOAuthClientKey(companyId);
  const registration = useQuery({ queryKey, queryFn: ({ signal }) => apiFetch(path, { schema: ConnectorOAuthClientStatus, signal }) });
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const fields = fieldErrors(error);
  if (!registration.data) {
    if (registration.isError) return <div className="flex flex-wrap items-center gap-3">
      <p role="alert" className="text-sm">{t("loadError")}</p>
      <Button type="button" size="sm" variant="outline" onClick={() => void registration.refetch()}>{t("retry")}</Button>
    </div>;
    return <p role="status" className="text-sm text-muted-foreground">{t("checking")}</p>;
  }
  const finishEditing = () => {
    setClientId("");
    setSecret("");
    setError(null);
    setEditing(false);
  };
  if (registration.data.configured && !editing) return <div className="flex flex-wrap justify-end gap-2">
    <Button type="button" variant="ghost" disabled={connecting} onClick={() => setEditing(true)}>{t("edit")}</Button>
    <Button type="button" disabled={connecting} onClick={onSignIn}>{t(connecting ? "connecting" : "signIn")}</Button>
  </div>;

  const save = async () => {
    if (saving || !clientId.trim() || !secret.trim()) return;
    setError(null);
    setSaving(true);
    try {
      const status = await apiFetch(path, { method: "PUT", schema: ConnectorOAuthClientStatus, body: { clientId: clientId.trim(), clientSecret: secret.trim() } });
      finishEditing();
      client.setQueryData(queryKey, status);
    } catch (cause) {
      setError(cause);
    } finally {
      setSaving(false);
    }
  };

  return <form onSubmit={event => { event.preventDefault(); void save(); }} className="flex flex-col gap-4">
    <section className="flex flex-col gap-1">
      <h3 className="text-sm font-semibold">{t(editing ? "replaceHeading" : "heading")}</h3>
      <p className="text-sm text-muted-foreground">{t(editing ? "replaceInstructions" : "instructions")}{" "}
        <a href="https://developers.google.com/workspace/guides/configure-mcp-servers" target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-2">{t("guide")}</a>
      </p>
    </section>
    <Field id={id + "-uri"} label={t("uri")}>
      <Input id={id + "-uri"} readOnly value={registration.data.redirectUri} onFocus={event => event.currentTarget.select()} className="font-mono text-xs" />
    </Field>
    <Field id={id + "-client"} label={t("clientId")} error={fields.clientId}>
      <Input id={id + "-client"} {...fieldControlProps(id + "-client", { error: fields.clientId })} type="text" autoComplete="off" spellCheck={false} required value={clientId} onChange={event => setClientId(event.target.value)} />
    </Field>
    <Field id={id + "-secret"} label={t("secret")} error={fields.clientSecret}>
      <Input id={id + "-secret"} {...fieldControlProps(id + "-secret", { error: fields.clientSecret })} type="password" autoComplete="new-password" required value={secret} onChange={event => setSecret(event.target.value)} />
    </Field>
    {error && !Object.keys(fields).length ? <p role="alert" className="text-sm text-danger-text">{t("saveError")}</p> : null}
    <div className="flex flex-wrap justify-end gap-2">
      {editing && <Button type="button" variant="ghost" disabled={saving} onClick={finishEditing}>{t("cancelEdit")}</Button>}
      <Button type="submit" disabled={saving || !clientId.trim() || !secret.trim()}>{t(saving ? "saving" : "save")}</Button></div>
  </form>;
}

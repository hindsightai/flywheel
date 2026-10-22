"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ApplicationKey, slugify, ToolTransport, type ToolConnectionCreate } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { fieldErrors } from "@/lib/api/client";
import { useErrorToast } from "@/lib/api/errors";
import { useSecrets } from "@/lib/api/secrets-vault";
import { createToolApplication, fetchToolApplications, useCreateToolConnection } from "@/lib/api/tool-access";
import { Field, fieldControlProps } from "@/components/field";

const NONE = "none";
type Transport = ToolConnectionCreate["transport"];
const APPLICATION_TYPE = { mcp_http: "mcp_http", local_stdio: "mcp_stdio", rest_api: "rest_api", plugin: "plugin" } as const;

/**
 * Connect a tool. Standing rule 2: nothing here is a name the operator has to invent. The application key — the
 * first half of every tool name the harness will see — is slugified from the name they already typed, and the
 * credential is picked from what is already in the vault rather than pasted here, so a token never passes
 * through this form at all.
 */
export function NewConnectionDialog({ companyId, open, onOpenChange }: { companyId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("connectors.newDialog");
  const toastError = useErrorToast();
  const create = useCreateToolConnection(companyId);
  const secrets = useSecrets(companyId);
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<Transport>("mcp_http");
  const [url, setUrl] = useState("");
  const [credentialKey, setCredentialKey] = useState<string | null>(null);

  const applicationKey = slugify(name).replace(/-/g, "_").slice(0, 40);
  const keyValid = ApplicationKey.safeParse(applicationKey).success;
  const needsUrl = transport !== "local_stdio";
  const canSubmit = keyValid && (!needsUrl || url.trim().length > 0) && !create.isPending;
  const serverFields = fieldErrors(create.error);

  const close = (next: boolean) => {
    if (!next) {
      setName("");
      setTransport("mcp_http");
      setUrl("");
      setCredentialKey(null);
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    void (async () => {
      try {
        const existing = await fetchToolApplications(companyId);
        const application = existing.find((app) => app.key === applicationKey) ?? (await createToolApplication(companyId, { key: applicationKey, name: name.trim(), description: "", type: APPLICATION_TYPE[transport], status: "active" }));
        create.mutate(
          {
            applicationId: application.id,
            name: name.trim(),
            description: "",
            transport,
            authKind: credentialKey ? "api_key" : "none",
            credentialPolicy: "shared",
            config: needsUrl ? { url: url.trim() } : {},
            credentialKeys: credentialKey ? [credentialKey] : [],
            stdioTemplateKey: null,
          },
          {
            onSuccess: (connection) => {
              toast.success(t("connected", { name: connection.name }));
              close(false);
            },
            onError: (err) => toastError(err),
          },
        );
      } catch (err) {
        toastError(err);
      }
    })();
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="connection-name" label={t("name")} hint={keyValid ? applicationKey : undefined} error={serverFields.name}>
            <Input id="connection-name" value={name} onChange={(event) => setName(event.target.value)} autoFocus maxLength={120} placeholder={t("namePlaceholder")} {...fieldControlProps("connection-name", { error: serverFields.name, hint: keyValid ? applicationKey : undefined })} />
          </Field>
          <Field id="connection-transport" label={t("transport")} error={serverFields.transport}>
            <Select
              value={transport}
              onValueChange={(value) => {
                const parsed = ToolTransport.safeParse(value);
                if (parsed.success) setTransport(parsed.data);
              }}
            >
              <SelectTrigger id="connection-transport" {...fieldControlProps("connection-transport", { error: serverFields.transport })}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ToolTransport.options.map((option) => (
                  <SelectItem key={option} value={option}>
                    {t(`transportOption.${option}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {needsUrl ? (
            <Field id="connection-url" label={t("url")} error={serverFields.config}>
              <Input id="connection-url" value={url} onChange={(event) => setUrl(event.target.value)} inputMode="url" {...fieldControlProps("connection-url", { error: serverFields.config })} />
            </Field>
          ) : null}
          <Field id="connection-credential" label={t("credentialKey")} error={serverFields.credentialKeys}>
            <Select value={credentialKey ?? NONE} onValueChange={(value) => setCredentialKey(value === NONE ? null : value)}>
              <SelectTrigger id="connection-credential" {...fieldControlProps("connection-credential", { error: serverFields.credentialKeys })}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t("noCredential")}</SelectItem>
                {(secrets.data ?? []).map((secret) => (
                  <SelectItem key={secret.key} value={secret.key}>
                    {secret.key}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {create.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

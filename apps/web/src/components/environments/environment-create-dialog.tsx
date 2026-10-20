"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  SSH_CONFIG_FIELDS,
  type Environment,
  type EnvironmentCapabilities,
  type EnvironmentConfig,
  type EnvironmentConfigField,
  type EnvironmentDriver,
  type EnvironmentProbeResult,
  type SandboxProviderKey,
} from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { fieldErrors } from "@/lib/api/client";
import { useCreateEnvironment, useProbeEnvironmentDraft } from "@/lib/api/environments";
import { useErrorToast } from "@/lib/api/errors";
import { useSecrets, useStoreSecret } from "@/lib/api/secrets-vault";
import { Field, fieldControlProps } from "@/components/field";
import { defaultConfigFor, EnvironmentConfigForm } from "@/components/environments/environment-config-form";
import { EnvironmentProbePanel } from "@/components/environments/environment-probe-panel";

/** The declaration a form is generated from: a driver's for `ssh`, a provider's own for `sandbox`, none for local. */
export function declaredFields(driver: EnvironmentDriver | undefined, provider: SandboxProviderKey | null, capabilities: EnvironmentCapabilities | undefined): EnvironmentConfigField[] {
  if (driver === "ssh") return SSH_CONFIG_FIELDS;
  if (driver !== "sandbox" || provider === null) return [];
  return capabilities?.providers.find((candidate) => candidate.key === provider)?.configFields ?? [];
}

/** `Local` plus a number, so the common case is a form the operator never types into. Never asked for, never invented. */
function suggestName(label: string, taken: string[]): string {
  if (!taken.includes(label)) return label;
  for (let n = 2; n < 100; n += 1) if (!taken.includes(`${label} ${n}`)) return `${label} ${n}`;
  return label;
}

/**
 * Three steps on one screen and not a wizard: which driver, which provider if it is a sandbox, and then the
 * provider's own form. **Nothing in this file knows a provider's name**, which is what makes P4b's six providers a
 * server change with no commit here.
 *
 * A pasted credential is stored in the vault *first*, under a key derived from the provider and the field, and
 * only the key travels in the environment body — so a value can never come to rest in a stored configuration, and
 * the same is true of the draft probe, which needs the key to resolve before it can ask anything.
 */
export function EnvironmentCreateDialog({
  companyId,
  capabilities,
  existingNames,
  open,
  onOpenChange,
  onCreated,
}: {
  companyId: string;
  capabilities: EnvironmentCapabilities | undefined;
  existingNames: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (environment: Environment) => void;
}) {
  const t = useTranslations("environments.create");
  const te = useTranslations("environments");
  const base = useId();
  const toastError = useErrorToast();
  const secrets = useSecrets(companyId);
  const store = useStoreSecret(companyId);
  const create = useCreateEnvironment(companyId);
  const probe = useProbeEnvironmentDraft(companyId);

  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [driver, setDriver] = useState<EnvironmentDriver | undefined>(undefined);
  const [provider, setProvider] = useState<SandboxProviderKey | null>(null);
  const [config, setConfig] = useState<EnvironmentConfig>({});
  const [pending, setPending] = useState<Record<string, string>>({});
  const [answer, setAnswer] = useState<EnvironmentProbeResult | null>(null);

  const secretKeys = (secrets.data ?? []).map((secret) => secret.key);
  const declarations = capabilities?.providers ?? [];
  // `local` is deliberately not offered: every company already has its own `Local` row, and the server refuses a
  // second one — so an option here would be a choice that always fails.
  const drivers = (capabilities?.drivers ?? []).filter((candidate) => candidate !== "local");
  const fields = declaredFields(driver, provider, capabilities);
  const chosenProvider = declarations.find((candidate) => candidate.key === provider);

  /** Re-seeding the form when the shape of it changes, and suggesting a name until the operator types one. */
  const reshape = (nextDriver: EnvironmentDriver | undefined, nextProvider: SandboxProviderKey | null, label: string) => {
    setDriver(nextDriver);
    setProvider(nextProvider);
    setConfig(defaultConfigFor(declaredFields(nextDriver, nextProvider, capabilities)));
    setPending({});
    setAnswer(null);
    if (!nameTouched) setName(suggestName(label, existingNames));
  };

  const serverFields = fieldErrors(create.error);

  /** A required field is satisfied by a value, and a credential by a key the vault has or a value typed just now. */
  const satisfied = (field: EnvironmentConfigField): boolean => {
    const value = config[field.key];
    if (!field.required) return true;
    if (field.kind === "secret") {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
      const key = (value as { secretKey: string }).secretKey;
      return secretKeys.includes(key) || (pending[key] ?? "").length > 0;
    }
    return value !== undefined && value !== "";
  };

  const shaped = driver !== undefined && (driver !== "sandbox" || provider !== null);
  const valid = name.trim().length > 1 && shaped && fields.every(satisfied);

  /** Everything typed into a "Paste a new one" box, stored under its derived key before anything reads it. */
  const storePending = async () => {
    for (const [key, value] of Object.entries(pending)) {
      if (value.length > 0) await store.mutateAsync({ key, value });
    }
  };

  const test = () => {
    if (!valid || driver === undefined) return;
    setAnswer(null);
    void storePending()
      .then(() => probe.mutateAsync({ name: name.trim(), driver, provider, config }))
      .then((result) => setAnswer(result))
      .catch((err: unknown) => toastError(err));
  };

  const submit = () => {
    if (!valid || driver === undefined) return;
    void storePending()
      .then(() => create.mutateAsync({ name: name.trim(), description: "", driver, provider, config, envVars: {} }))
      .then((made) => {
        toast.success(t("created", { name: made.name }));
        onCreated(made);
        onOpenChange(false);
      })
      .catch((err: unknown) => toastError(err));
  };

  const busy = create.isPending || probe.isPending || store.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-[480px] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Field id={`${base}-name`} label={t("name")} error={serverFields.name}>
            <Input
              id={`${base}-name`}
              value={name}
              onChange={(event) => {
                setNameTouched(true);
                setName(event.target.value);
              }}
              maxLength={120}
              {...fieldControlProps(`${base}-name`, { ...(serverFields.name ? { error: serverFields.name } : {}) })}
            />
          </Field>

          <Field id={`${base}-driver`} label={t("driver")}>
            <Select
              value={driver}
              onValueChange={(next) => {
                const picked = drivers.find((candidate) => candidate === next);
                reshape(picked, null, picked ? te(`driver.${picked}`) : "");
              }}
            >
              <SelectTrigger id={`${base}-driver`} aria-label={t("driver")}>
                <SelectValue placeholder={te("config.pick")} />
              </SelectTrigger>
              <SelectContent>
                {drivers.map((candidate) => (
                  <SelectItem key={candidate} value={candidate}>
                    {te(`driver.${candidate}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          {/* Only a sandbox has a provider, which is the same rule the create schema and the database state. */}
          {driver === "sandbox" ? (
            <Field id={`${base}-provider`} label={t("provider")} {...(chosenProvider ? { hint: chosenProvider.description } : {})}>
              <Select
                value={provider ?? undefined}
                onValueChange={(next) => {
                  const picked = declarations.find((candidate) => candidate.key === next);
                  reshape("sandbox", picked?.key ?? null, picked?.displayName ?? "");
                }}
              >
                <SelectTrigger id={`${base}-provider`} aria-label={t("provider")}>
                  <SelectValue placeholder={te("config.pick")} />
                </SelectTrigger>
                <SelectContent>
                  {declarations.map((candidate) => (
                    <SelectItem key={candidate.key} value={candidate.key}>
                      {candidate.displayName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}

          {fields.length > 0 ? (
            <EnvironmentConfigForm fields={fields} value={config} onChange={setConfig} secretKeys={secretKeys} onPendingSecrets={setPending} errors={serverFields} />
          ) : null}

          {answer ? <EnvironmentProbePanel result={answer} environmentName={name.trim()} /> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button variant="outline" size="sm" disabled={!valid || busy} onClick={test}>
            {probe.isPending ? te("probe.testing") : te("probe.action")}
          </Button>
          <Button variant="gradient" size="sm" disabled={!valid || busy} onClick={submit}>
            {create.isPending ? t("submitting") : t("submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

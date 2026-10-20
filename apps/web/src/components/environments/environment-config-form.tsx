"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import type { EnvironmentConfig, EnvironmentConfigField, EnvironmentConfigValue } from "@hindsight-os/shared";
import { Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Textarea } from "@hindsight-os/ui";
import { Field, fieldControlProps } from "@/components/field";

/**
 * The option that reveals a password box. It is a sentinel and not a vault key, because a vault key is an
 * environment-variable style name and can never be this.
 */
const PASTE = "__paste__";

export interface EnvironmentConfigFormProps {
  /** The provider's or the driver's own declaration. There is no per-provider React in this codebase: this is it. */
  fields: EnvironmentConfigField[];
  value: EnvironmentConfig;
  onChange: (next: EnvironmentConfig) => void;
  /** The keys the company's vault already holds. A credential field offers these; it is never a text box. */
  secretKeys: string[];
  /** Values typed into a "Paste a new one" box, by the vault key each will be stored under. */
  onPendingSecrets?: ((pending: Record<string, string>) => void) | undefined;
  /** Per-field messages a server refusal named, keyed by field key. */
  errors?: Record<string, string> | undefined;
}

/** The config a freshly chosen provider starts with: every declared default, and nothing else. */
export function defaultConfigFor(fields: EnvironmentConfigField[]): EnvironmentConfig {
  const out: EnvironmentConfig = {};
  for (const field of fields) if (field.default !== undefined) out[field.key] = field.default;
  return out;
}

const isSecretRef = (value: EnvironmentConfigValue | undefined): value is { secretKey: string } =>
  typeof value === "object" && value !== null && !Array.isArray(value) && typeof (value as { secretKey?: unknown }).secretKey === "string";

/**
 * One control per declared field, labelled by whoever declared it. The form knows about five kinds of field and
 * nothing about any provider — which is what makes a new provider a server change with no commit here.
 *
 * A credential is the one kind this file has an opinion about: it is a picker over the keys the vault already
 * holds plus a last option that reveals a password box, and what the form **emits** for it is always
 * `{ secretKey }`. A typed value goes out of band, to the caller, which stores it in the vault under a key
 * derived from the provider and the field before it posts anything — so a value can never come to rest in a
 * stored configuration, and the operator is never asked to invent a key name.
 */
export function EnvironmentConfigForm({ fields, value, onChange, secretKeys, onPendingSecrets, errors }: EnvironmentConfigFormProps) {
  const t = useTranslations("environments.config");
  const base = useId();
  const [pasting, setPasting] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<Record<string, string>>({});

  const idFor = (key: string) => `${base}-${key}`;
  const emit = (key: string, next: EnvironmentConfigValue) => onChange({ ...value, [key]: next });

  const typePending = (secretKey: string, typed: string) => {
    const next = { ...pending, [secretKey]: typed };
    setPending(next);
    onPendingSecrets?.(next);
  };

  const forgetPending = (secretKey: string) => {
    if (!(secretKey in pending)) return;
    const next = { ...pending };
    delete next[secretKey];
    setPending(next);
    onPendingSecrets?.(next);
  };

  const control = (field: EnvironmentConfigField) => {
    const id = idFor(field.key);
    const current = value[field.key];
    const described = fieldControlProps(id, { ...(errors?.[field.key] ? { error: errors[field.key] } : {}), ...(field.hint ? { hint: field.hint } : {}) });

    if (field.kind === "secret") {
      const chosen = pasting[field.key] ? PASTE : isSecretRef(current) ? current.secretKey : undefined;
      // A field that declares no derived key has nowhere to put a pasted value, so pasting is not offered for it.
      const canPaste = typeof field.derivedSecretKey === "string" && field.derivedSecretKey.length > 0;
      return (
        <Select
          value={chosen}
          onValueChange={(next) => {
            if (next === PASTE) {
              setPasting({ ...pasting, [field.key]: true });
              emit(field.key, { secretKey: field.derivedSecretKey! });
              return;
            }
            setPasting({ ...pasting, [field.key]: false });
            if (canPaste) forgetPending(field.derivedSecretKey!);
            emit(field.key, { secretKey: next });
          }}
        >
          <SelectTrigger id={id} aria-label={field.label} {...described}>
            <SelectValue placeholder={t("pick")} />
          </SelectTrigger>
          <SelectContent>
            {secretKeys.map((key) => (
              <SelectItem key={key} value={key}>
                {key}
              </SelectItem>
            ))}
            {canPaste ? <SelectItem value={PASTE}>{t("pasteNew")}</SelectItem> : null}
          </SelectContent>
        </Select>
      );
    }

    if (field.kind === "boolean") {
      return <Switch id={id} checked={current === true} onCheckedChange={(next) => emit(field.key, next)} aria-label={field.label} {...described} />;
    }

    if (field.kind === "stringList") {
      const lines = Array.isArray(current) ? current.join("\n") : "";
      return (
        <Textarea
          id={id}
          value={lines}
          rows={3}
          onChange={(event) =>
            emit(
              field.key,
              event.target.value
                .split("\n")
                .map((line) => line.trim())
                .filter((line) => line.length > 0),
            )
          }
          {...described}
        />
      );
    }

    const text = current === undefined ? (field.default === undefined ? "" : String(field.default)) : isSecretRef(current) ? "" : String(current);
    if (field.kind === "number") {
      return (
        <Input
          id={id}
          type="number"
          value={text}
          // An unparseable number stays as the operator typed it: the driver or the provider says what is wrong
          // with it in its own words, and a box that silently discards a keystroke is worse than one that does not.
          onChange={(event) => emit(field.key, event.target.value === "" ? "" : Number.isFinite(Number(event.target.value)) ? Number(event.target.value) : event.target.value)}
          {...(field.placeholder ? { placeholder: field.placeholder } : {})}
          {...described}
        />
      );
    }
    return <Input id={id} value={text} onChange={(event) => emit(field.key, event.target.value)} {...(field.placeholder ? { placeholder: field.placeholder } : {})} {...described} />;
  };

  return (
    <div className="flex flex-col gap-4">
      {fields.map((field) => {
        const id = idFor(field.key);
        const pasteId = `${id}-new`;
        const pasteLabel = t("newValue", { label: field.label });
        return (
          <div key={field.key} className="flex flex-col gap-4">
            <Field id={id} label={field.label} {...(field.hint ? { hint: field.hint } : {})} {...(errors?.[field.key] ? { error: errors[field.key] } : {})}>
              {control(field)}
            </Field>
            {field.kind === "secret" && pasting[field.key] ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={pasteId} className="text-[13px]">
                  {pasteLabel}
                </Label>
                <Input
                  id={pasteId}
                  type="password"
                  autoComplete="off"
                  value={pending[field.derivedSecretKey!] ?? ""}
                  onChange={(event) => typePending(field.derivedSecretKey!, event.target.value)}
                />
                {/* The key is derived from the provider and the field. Nobody types it, here or anywhere. */}
                <p className="font-mono text-[12px] leading-[17px] text-muted-foreground">{field.derivedSecretKey}</p>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

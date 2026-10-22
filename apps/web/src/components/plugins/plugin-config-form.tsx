"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { PluginConfigField, PluginConfigValues, PluginConfigWrite } from "@hindsight-os/shared";
import { Badge, Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@hindsight-os/ui";

type Values = PluginConfigWrite["values"];

/**
 * A plugin's config form, built from the fields its manifest declares.
 *
 * A secret field is a password box that is empty on every load. The form never has the value: it shows "Set"
 * when the vault has one, sends a new one only if something was typed, and sends null to clear. That is rule 4
 * as the operator sees it.
 */
export function PluginConfigForm({ fields, current, onSave, saving, onTest, testing }: { fields: PluginConfigField[]; current: PluginConfigValues; onSave: (values: Values) => Promise<unknown> | void; saving: boolean; onTest?: (() => Promise<{ ok: boolean; message: string | null }>) | undefined; testing?: boolean | undefined }) {
  const t = useTranslations("plugins.config");
  const [draft, setDraft] = useState<Values>({});
  const [clearing, setClearing] = useState<Set<string>>(new Set());
  if (fields.length === 0) return <p className="text-[13px] text-muted-foreground">{t("none")}</p>;
  const valueOf = (field: PluginConfigField) => (field.key in draft ? draft[field.key] : (current.values[field.key] as string | number | boolean | null | undefined) ?? field.default ?? null);
  const dirty = Object.keys(draft).length > 0 || clearing.size > 0;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        const values: Values = { ...draft };
        for (const key of clearing) values[key] = null;
        await onSave(values);
        setDraft({});
        setClearing(new Set());
        toast.success(t("saved"));
      }}
    >
      {fields.map((field) => {
        const id = `plugin-config-${field.key}`;
        return (
          <div key={field.key} className="flex flex-col gap-1">
            <label htmlFor={id} className="text-[13px] font-medium">
              {field.label}
              {field.required ? " *" : ""}
            </label>
            {field.kind === "secret" ? (
              <div className="flex flex-wrap items-center gap-2">
                <Input id={id} type="password" autoComplete="off" value={(draft[field.key] as string | undefined) ?? ""} placeholder={current.secrets[field.key]?.set ? t("secretSetPlaceholder") : t("secretPlaceholder")} onChange={(event) => setDraft({ ...draft, [field.key]: event.target.value })} className="max-w-[360px]" />
                {current.secrets[field.key]?.set ? (
                  <>
                    <Badge variant="outline" data-testid={`secret-${field.key}`}>
                      {t("secretSet")}
                    </Badge>
                    {clearing.has(field.key) ? (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setClearing(new Set([...clearing].filter((k) => k !== field.key)))}>
                        {t("keepSecret")}
                      </Button>
                    ) : (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setClearing(new Set([...clearing, field.key]))}>
                        {t("clearSecret")}
                      </Button>
                    )}
                  </>
                ) : (
                  <Badge variant="outline" data-testid={`secret-${field.key}`}>
                    {t("secretUnset")}
                  </Badge>
                )}
              </div>
            ) : field.kind === "boolean" ? (
              <Switch id={id} checked={Boolean(valueOf(field))} onCheckedChange={(checked) => setDraft({ ...draft, [field.key]: checked })} aria-label={field.label} />
            ) : field.kind === "select" ? (
              <Select value={String(valueOf(field) ?? "")} onValueChange={(value) => setDraft({ ...draft, [field.key]: value })}>
                <SelectTrigger id={id} className="max-w-[360px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {field.options.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input id={id} type={field.kind === "number" ? "number" : "text"} value={String(valueOf(field) ?? "")} onChange={(event) => setDraft({ ...draft, [field.key]: field.kind === "number" ? Number(event.target.value) : event.target.value })} className="max-w-[360px]" />
            )}
            {field.description ? <p className="text-[12px] text-muted-foreground">{field.description}</p> : null}
          </div>
        );
      })}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={saving || !dirty}>
          {t("save")}
        </Button>
        {onTest ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={testing}
            onClick={async () => {
              const result = await onTest();
              if (result.ok) toast.success(result.message ?? t("testOk"));
              else toast.error(result.message ?? t("testFailed"));
            }}
          >
            {t("test")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

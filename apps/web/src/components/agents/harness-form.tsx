"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { DetectedHarness, HarnessConfigField } from "@hindsightai/shared";
import { Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Textarea } from "@hindsightai/ui";
import { Field, fieldControlProps } from "@/components/field";

function ModelField({ field, current, disabled, onChange, harness, savedModel }: { harness?: DetectedHarness | undefined; savedModel?: unknown; field: HarnessConfigField; current: string; disabled: boolean; onChange: (value: string) => void }) {
  const t = useTranslations("agents.harness");
  const choices = harness?.modelCheck ? harness.models.map(m => ({ value: m.id, label: m.id })) : (field.options ?? []).filter(option => option.value !== "");
  const removed = current && current === savedModel && harness?.modelCheck?.source === "cli" && !!harness.modelCheck.succeededAt && !harness.modelCheck.error && !choices.some(choice => choice.value === current);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const custom = editing || Boolean(current && !choices.some(choice => choice.value === current));
  const id = "harness-model";
  return (
    <>
      {removed && <p className="text-sm text-muted-foreground">{t("previous")} · {current} <button type="button" className="text-primary underline" disabled={disabled} onClick={() => setOpen(true)}>{t("chooseModel")}</button></p>}
      <Select open={open} onOpenChange={setOpen} value={custom ? "__custom" : current ? `model:${current}` : "__default"} disabled={disabled} onValueChange={value => {
        setEditing(value === "__custom");
        if (value !== "__custom") onChange(value === "__default" ? "" : value.slice("model:".length));
      }}>
        <SelectTrigger id={id} aria-label={field.label} {...fieldControlProps(id, { hint: field.hint })}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="__default">{t("cliDefault")}</SelectItem>
          {choices.map(choice => <SelectItem key={choice.value} value={`model:${choice.value}`}>{choice.label}</SelectItem>)}
          <SelectItem value="__custom">{t("customModel")}</SelectItem>
        </SelectContent>
      </Select>
      {custom && <Input aria-label={t("modelId")} value={current} onChange={event => onChange(event.target.value)} disabled={disabled} />}
    </>
  );
}

export type HarnessConfig = Record<string, unknown>;

/** The generic form over a harness's `fields`: text, number, toggle, select, textarea, secret. */
export function HarnessForm({ fields, value, onChange, disabled, modelHarness, savedModel }: { modelHarness?: DetectedHarness; savedModel?: unknown; fields: HarnessConfigField[]; value: HarnessConfig; onChange: (next: HarnessConfig) => void; disabled: boolean }) {
  const t = useTranslations("agents.harness");
  const displayedFields: HarnessConfigField[] = modelHarness?.modelCheck && !fields.some(f => f.key === "model") ? [...fields, { key: "model", type: "select", label: t("model") }] : fields;
  const set = (key: string, v: unknown) => onChange({ ...value, [key]: v });
  return (
    <div className="flex flex-col gap-4">
      {displayedFields.map((f) => {
        const id = `harness-${f.key}`;
        const current = value[f.key] ?? f.default ?? "";
        const a11y = fieldControlProps(id, { hint: f.hint });
        return (
          <Field key={f.key} id={id} label={f.label} hint={f.hint}>
            {f.type === "toggle" ? (
              <Switch id={id} checked={current === true} onCheckedChange={(checked) => set(f.key, checked)} disabled={disabled} aria-label={f.label} {...a11y} />
            ) : f.key === "model" && (f.type === "select" || modelHarness?.modelCheck) ? (
              <ModelField harness={modelHarness} savedModel={savedModel} field={f} current={String(current)} disabled={disabled} onChange={v => set(f.key, v)} />
            ) : f.type === "select" ? (
              <Select value={String(current)} onValueChange={(v) => set(f.key, v)} disabled={disabled}>
                <SelectTrigger id={id} aria-label={f.label} {...a11y}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(f.options ?? []).map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : f.type === "textarea" ? (
              <Textarea id={id} value={String(current)} onChange={(e) => set(f.key, e.target.value)} rows={4} disabled={disabled} className="font-mono text-[12px]" {...a11y} />
            ) : (
              <Input id={id} type={f.type === "number" ? "number" : f.type === "secret" ? "password" : "text"} value={String(current)} onChange={(e) => set(f.key, f.type === "number" ? Number(e.target.value) : e.target.value)} disabled={disabled} {...a11y} />
            )}
          </Field>
        );
      })}
    </div>
  );
}

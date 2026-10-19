"use client";

import type { HarnessConfigField } from "@hindsight-os/shared";
import { Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Textarea } from "@hindsight-os/ui";
import { Field, fieldControlProps } from "@/components/field";

export type HarnessConfig = Record<string, unknown>;

/** The generic form over a harness's `fields`: text, number, toggle, select, textarea, secret. */
export function HarnessForm({ fields, value, onChange, disabled }: { fields: HarnessConfigField[]; value: HarnessConfig; onChange: (next: HarnessConfig) => void; disabled: boolean }) {
  const set = (key: string, v: unknown) => onChange({ ...value, [key]: v });
  return (
    <div className="flex flex-col gap-4">
      {fields.map((f) => {
        const id = `harness-${f.key}`;
        const current = value[f.key] ?? f.default ?? "";
        const a11y = fieldControlProps(id, { hint: f.hint });
        return (
          <Field key={f.key} id={id} label={f.label} hint={f.hint}>
            {f.type === "toggle" ? (
              <Switch id={id} checked={current === true} onCheckedChange={(checked) => set(f.key, checked)} disabled={disabled} aria-label={f.label} {...a11y} />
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

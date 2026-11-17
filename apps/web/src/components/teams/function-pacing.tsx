"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { PACING_DEFAULTS, PACING_LABELS, PacingSettings, type Agent, type BusinessFunction, type BusinessFunctionPatch, type PacingChange } from "@hindsight-os/shared";
import { Button, Input, Label, SectionLabel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { fieldErrors } from "@/lib/api/client";
import { useChangeFunctionPacing } from "@/lib/api/teams";
import { formatCount } from "@/lib/format";
import { useAgentLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { Field, fieldControlProps } from "@/components/field";

type PacingKey = keyof typeof PACING_LABELS;
const PACING_KEYS = Object.keys(PACING_LABELS) as PacingKey[];
/** The settings that are a share. The screen shows them as a percent. */
const PERCENT_KEYS: ReadonlySet<PacingKey> = new Set(["farBehindShare"]);
/** The value of "Who reads results" that means the lead. An agent id is a UUID, so it never matches. */
const THE_LEAD = "lead";

const toPercent = (share: number) => Math.round(share * 10_000) / 100;
const shown = (key: PacingKey, value: number) => (PERCENT_KEYS.has(key) ? toPercent(value) : value);

/**
 * The value a draft stands for, in the unit of the setting. Null when the draft is not a number. A percent goes back
 * to a share at the precision `toPercent` shows, so 33.3 is 0.333 and not 0.33299999999999996.
 */
function valueOf(key: PacingKey, draft: string): number | null {
  if (draft.trim() === "") return null;
  const value = Number(draft);
  if (!Number.isFinite(value)) return null;
  return PERCENT_KEYS.has(key) ? Math.round(value * 100) / 10_000 : value;
}

/** Whether a draft differs from the stored value, compared in the unit the screen shows. */
function changed(key: PacingKey, draft: string, stored: number): boolean {
  return Number(draft) !== shown(key, stored);
}

/**
 * The words for a range: the suffix of the message key and the values it takes. zod gives an open bound as an
 * infinity, so the words leave that bound out. "" names both bounds, "AtLeast" the lower, "AtMost" the upper.
 */
export function boundsMessage(min: number, max: number): { suffix: "" | "AtLeast" | "AtMost" | "Any"; values: { min?: string; max?: string } } {
  const low = Number.isFinite(min);
  const high = Number.isFinite(max);
  if (low && high) return { suffix: "", values: { min: formatCount(min), max: formatCount(max) } };
  if (low) return { suffix: "AtLeast", values: { min: formatCount(min) } };
  if (high) return { suffix: "AtMost", values: { max: formatCount(max) } };
  return { suffix: "Any", values: {} };
}

/** The bound for an input's min or max. An open bound sets none. */
export const inputBound = (value: number) => (Number.isFinite(value) ? value : undefined);

/** The range of one setting, read from its schema, in the unit the screen shows. */
function rangeOf(key: PacingKey) {
  const schema = PacingSettings.shape[key];
  const min = schema.minValue ?? Number.NEGATIVE_INFINITY;
  const max = schema.maxValue ?? Number.POSITIVE_INFINITY;
  return { min: Number.isFinite(min) ? shown(key, min) : min, max: Number.isFinite(max) ? shown(key, max) : max, whole: schema.isInt };
}

/**
 * The pacing of one function: each setting with its value and its default, and who reads results. The settings in
 * effect come from the server. Save sends only the keys the person changed. A key set back to its default sends the
 * default, so the function keeps it when the organization's value changes.
 */
export function FunctionPacing({ fn, members, leadAgentId }: { fn: BusinessFunction; members: readonly Agent[]; leadAgentId: string | null }) {
  const company = useCompany();
  const t = useTranslations("teamSettings");
  const change = useChangeFunctionPacing(company.id);
  const [drafts, setDrafts] = useState<Record<PacingKey, string>>(() => Object.fromEntries(PACING_KEYS.map((key) => [key, String(shown(key, fn.pacing[key]))])) as Record<PacingKey, string>);
  // The lead is chosen only as "The lead". A reader stored as the lead's own id reads as "The lead" too.
  const storedReader = fn.resultReaderAgentId === leadAgentId ? null : fn.resultReaderAgentId;
  // A stored reader can leave the team. The choice still names it, with a note, until the person picks another.
  const agentLabel = useAgentLabel(company.id);
  const goneReader = storedReader !== null && !members.some((agent) => agent.id === storedReader) ? storedReader : null;
  const [reader, setReader] = useState(storedReader ?? THE_LEAD);
  const headingId = `pacing-${fn.id}`;
  const serverErrors = fieldErrors(change.error);

  const pacing: PacingChange = {};
  const errors: Partial<Record<PacingKey, string>> = {};
  for (const key of PACING_KEYS) {
    const value = valueOf(key, drafts[key]);
    const range = rangeOf(key);
    if (value === null || !PacingSettings.shape[key].safeParse(value).success) {
      const { suffix, values } = boundsMessage(range.min, range.max);
      errors[key] = t(`${PERCENT_KEYS.has(key) ? "pacingPercentRange" : "pacingRange"}${suffix}`, values);
    } else if (changed(key, drafts[key], fn.pacing[key])) {
      pacing[key] = value;
    }
  }
  const readerId = reader === THE_LEAD ? null : reader;
  const body: Pick<BusinessFunctionPatch, "pacing" | "resultReaderAgentId"> = {};
  if (Object.keys(pacing).length > 0) body.pacing = pacing;
  if (readerId !== storedReader) body.resultReaderAgentId = readerId;
  const invalid = Object.keys(errors).length > 0;
  // The server checks the change again. Its words show under the field it refused, until the next save.
  for (const key of PACING_KEYS) {
    const refused = serverErrors[`pacing.${key}`];
    if (refused && !errors[key]) errors[key] = refused;
  }
  const readerError = serverErrors.resultReaderAgentId;
  const readerNotes = [goneReader && reader === goneReader ? `${headingId}-reader-gone` : null, readerError ? `${headingId}-reader-error` : null].filter((id) => id !== null);
  const dirty = invalid || Object.keys(body).length > 0;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <SectionLabel id={headingId}>{t("pacingOf", { name: fn.name })}</SectionLabel>
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex max-w-[480px] flex-col gap-1.5">
          <Label htmlFor={`${headingId}-reader`} className="text-[13px]">
            {t("resultReader")}
          </Label>
          <Select value={reader} onValueChange={setReader}>
            <SelectTrigger id={`${headingId}-reader`} aria-label={t("resultReader")} aria-describedby={readerNotes.length > 0 ? readerNotes.join(" ") : undefined} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={THE_LEAD}>{t("resultReaderLead")}</SelectItem>
              {members
                .filter((agent) => agent.id !== leadAgentId)
                .map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {agent.name}
                  </SelectItem>
                ))}
              {goneReader ? <SelectItem value={goneReader}>{agentLabel({ id: goneReader }) ?? t("resultReaderGoneName")}</SelectItem> : null}
            </SelectContent>
          </Select>
          {goneReader && reader === goneReader ? (
            <p id={`${headingId}-reader-gone`} className="text-[12px] text-warning-text">
              {t("resultReaderGone")}
            </p>
          ) : null}
          {readerError ? (
            <p id={`${headingId}-reader-error`} role="alert" className="text-[12px] text-danger-text">
              {readerError}
            </p>
          ) : null}
          <p className="text-[12px] text-muted-foreground">{t("resultReaderHint")}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {PACING_KEYS.map((key) => {
            const id = `${headingId}-${key}`;
            const range = rangeOf(key);
            const value = formatCount(shown(key, PACING_DEFAULTS[key]));
            const hint = t(PERCENT_KEYS.has(key) ? "pacingDefaultPercent" : "pacingDefault", { value });
            return (
              <Field key={key} id={id} label={t(`pacing.${key}`)} hint={hint} error={errors[key]}>
                <Input
                  id={id}
                  type="number"
                  inputMode={range.whole ? "numeric" : "decimal"}
                  min={inputBound(range.min)}
                  max={inputBound(range.max)}
                  step={PERCENT_KEYS.has(key) ? "any" : 1}
                  value={drafts[key]}
                  onChange={(e) => setDrafts((current) => ({ ...current, [key]: e.target.value }))}
                  {...fieldControlProps(id, { error: errors[key], hint })}
                />
              </Field>
            );
          })}
        </div>
        {dirty ? (
          <div className="flex justify-end">
            <Button
              disabled={invalid || change.isPending}
              onClick={() => change.mutate({ functionId: fn.id, change: body }, { onSuccess: () => toast.success(t("pacingSaved", { name: fn.name })) })}
            >
              {t("pacingSave")}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}


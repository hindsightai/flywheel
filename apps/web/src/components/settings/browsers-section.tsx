"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Company } from "@hindsight-os/shared";
import { Button, Card, CardContent, CardHeader, CardTitle, Input } from "@hindsight-os/ui";
import { fieldErrors } from "@/lib/api/client";
import { usePatchCompany } from "@/lib/api/companies";
import { Field, fieldControlProps } from "@/components/field";

/** The schema's own bounds, so the field refuses what the server would. */
const MAX_OPEN_CEILING = 50;

/**
 * The company's cap on open self-hosted browsers (P4b D5): one number, saved through the company patch with the
 * rest of the settings carried along, because the settings JSON is one field on the row. Zero means no
 * self-hosted browsers at all. The page keys this on the current value, so a save resets the draft.
 */
export function BrowsersSection({ company }: { company: Company }) {
  const t = useTranslations("settings.browsers");
  const patch = usePatchCompany(company.id);
  const current = company.settings.browsers.maxOpen;
  const [draft, setDraft] = useState(String(current));
  const errors = fieldErrors(patch.error);

  const value = Number(draft.trim());
  const valid = draft.trim() !== "" && Number.isInteger(value) && value >= 0 && value <= MAX_OPEN_CEILING;
  const dirty = valid && value !== current;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!dirty || patch.isPending) return;
    patch.mutate({ settings: { ...company.settings, browsers: { ...company.settings.browsers, maxOpen: value } } }, { onSuccess: () => toast.success(t("saved")) });
  };

  return (
    <Card>
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("heading")}</CardTitle>
      </CardHeader>
      <CardContent className="p-[21px] pt-4">
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="settings-browsers-max-open" label={t("maxOpen")} hint={t("maxOpenHint")} error={errors["settings.browsers.maxOpen"]}>
            <Input
              id="settings-browsers-max-open"
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_OPEN_CEILING}
              step={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="max-w-[120px] tabular-nums"
              {...fieldControlProps("settings-browsers-max-open", { error: errors["settings.browsers.maxOpen"], hint: t("maxOpenHint") })}
            />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" variant="gradient" disabled={!dirty || patch.isPending}>
              {patch.isPending ? t("saving") : t("save")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

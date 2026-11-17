"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { OrganizationPacing, PACING_DEFAULTS, type Company, type CompanyPatch } from "@hindsight-os/shared";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Textarea } from "@hindsight-os/ui";
import { fieldErrors } from "@/lib/api/client";
import { usePatchCompany } from "@/lib/api/companies";
import { formatCount } from "@/lib/format";
import { Disclosure } from "@/components/disclosure";
import { Field, fieldControlProps } from "@/components/field";
import { boundsMessage, inputBound } from "@/components/teams/function-pacing";

/** The page keys this on name, description and pacing, so a save resets the drafts. Slug and task key are immutable (spec §5) and shown read-only. */
export function CompanyForm({ company }: { company: Company }) {
  const t = useTranslations("settings.company");
  const patch = usePatchCompany(company.id);
  const [name, setName] = useState(company.name);
  const [description, setDescription] = useState(company.description);
  const [approvals, setApprovals] = useState(String(company.pacing.cleanApprovalsBeforeOffer));
  const errors = fieldErrors(patch.error);
  // A rule with no function reads this setting. The range comes from the schema of the setting.
  const approvalsSchema = OrganizationPacing.shape.cleanApprovalsBeforeOffer;
  const approvalsRange = { min: approvalsSchema.minValue ?? Number.NEGATIVE_INFINITY, max: approvalsSchema.maxValue ?? Number.POSITIVE_INFINITY };
  const approvalsWords = boundsMessage(approvalsRange.min, approvalsRange.max);
  const approvalsValue = approvals.trim() === "" ? Number.NaN : Number(approvals);
  const approvalsError = approvalsSchema.safeParse(approvalsValue).success ? undefined : t(`cleanApprovalsBeforeOfferRange${approvalsWords.suffix}`, approvalsWords.values);
  const approvalsHint = t("cleanApprovalsBeforeOfferHint", { value: formatCount(PACING_DEFAULTS.cleanApprovalsBeforeOffer) });

  const changes: CompanyPatch = {};
  if (name.trim() !== company.name) changes.name = name.trim();
  if (description !== company.description) changes.description = description;
  if (!approvalsError && approvalsValue !== company.pacing.cleanApprovalsBeforeOffer) changes.pacing = { cleanApprovalsBeforeOffer: approvalsValue };
  const dirty = Object.keys(changes).length > 0 && name.trim().length > 0 && !approvalsError;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!dirty || patch.isPending) return;
    patch.mutate(changes, { onSuccess: () => toast.success(t("saved")) });
  };

  return (
    <Card>
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("heading")}</CardTitle>
      </CardHeader>
      <CardContent className="p-[21px] pt-4">
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="settings-name" label={t("name")} error={errors.name}>
            <Input id="settings-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} {...fieldControlProps("settings-name", { error: errors.name })} />
          </Field>
          <Field id="settings-description" label={t("description")} error={errors.description}>
            <Textarea id="settings-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={2000} {...fieldControlProps("settings-description", { error: errors.description })} />
          </Field>
          <Field id="settings-clean-approvals" label={t("cleanApprovalsBeforeOffer")} hint={approvalsHint} error={approvalsError ?? errors["pacing.cleanApprovalsBeforeOffer"]}>
            <Input
              id="settings-clean-approvals"
              type="number"
              inputMode="numeric"
              min={inputBound(approvalsRange.min)}
              max={inputBound(approvalsRange.max)}
              step={1}
              value={approvals}
              onChange={(e) => setApprovals(e.target.value)}
              className="max-w-[160px]"
              {...fieldControlProps("settings-clean-approvals", { error: approvalsError, hint: approvalsHint })}
            />
          </Field>
          <Disclosure label={t("advanced")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="settings-slug" label={t("slug")}>
                <Input id="settings-slug" value={company.slug} readOnly className="font-mono text-muted-foreground" />
              </Field>
              <Field id="settings-task-key" label={t("taskKey")}>
                <Input id="settings-task-key" value={company.taskKey} readOnly className="font-mono text-muted-foreground" />
              </Field>
            </div>
          </Disclosure>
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

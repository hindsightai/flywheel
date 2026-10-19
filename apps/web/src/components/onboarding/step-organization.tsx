"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { deriveTaskKey, Slug, slugify, TaskKey, type Company } from "@hindsight-os/shared";
import { Button, Card, CardContent, Input } from "@hindsight-os/ui";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { useCreateCompany } from "@/lib/api/companies";
import { Field, fieldControlProps } from "@/components/field";

/**
 * The one answer onboarding needs. The slug (`slugify(name)`) and the task key (`deriveTaskKey(slug)`) are derived
 * silently, exactly as /companies/new does; the description, mission and disposition are not asked for at all.
 * When `existing` is set (a reload came back to the wizard) the company is already created and Continue just advances.
 */
export function StepOrganization({ existing, onCreated }: { existing: Company | null; onCreated: (company: Company) => void }) {
  const t = useTranslations("onboarding.organization");
  const tc = useTranslations("companies.create");
  const create = useCreateCompany();
  const [name, setName] = useState(existing?.name ?? "");

  const slug = slugify(name);
  const taskKey = deriveTaskKey(slug);
  const derivedValid = Slug.safeParse(slug).success && TaskKey.safeParse(taskKey).success;
  const canSubmit = name.trim().length > 0 && derivedValid && !create.isPending;

  // Both derived values come from the name, so a server error on either of them is reported under Name.
  const serverFields = fieldErrors(create.error);
  const conflictField = isApiError(create.error, "conflict") && typeof create.error.details?.field === "string" ? create.error.details.field : null;
  const nameError =
    serverFields.name ??
    serverFields.slug ??
    serverFields.taskKey ??
    (conflictField === "slug" || conflictField === "name" ? tc("nameTaken") : undefined) ??
    (name.trim() && !derivedValid ? tc("nameTooShort") : undefined);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    if (existing) return onCreated(existing);
    create.mutate({ name: name.trim(), slug, taskKey }, { onSuccess: onCreated });
  };

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 text-center">
        <h2 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{t("heading")}</h2>
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("hint")}</p>
      </div>
      <Card>
        <CardContent className="p-[21px]">
          <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
            <Field id="onboarding-name" label={t("name")} error={nameError}>
              <Input id="onboarding-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus required maxLength={120} {...fieldControlProps("onboarding-name", { error: nameError })} />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" variant="gradient" disabled={!canSubmit}>
                {create.isPending ? t("creating") : t("continue")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}

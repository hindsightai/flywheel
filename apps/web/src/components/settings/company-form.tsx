"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Company, CompanyPatch } from "@hindsight-os/shared";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Textarea } from "@hindsight-os/ui";
import { fieldErrors } from "@/lib/api/client";
import { usePatchCompany } from "@/lib/api/companies";
import { Disclosure } from "@/components/disclosure";
import { Field, fieldControlProps } from "@/components/field";

/** The page keys this on name and description, so a save resets the drafts. Slug and task key are immutable (spec §5) and shown read-only. */
export function CompanyForm({ company }: { company: Company }) {
  const t = useTranslations("settings.company");
  const patch = usePatchCompany(company.id);
  const [name, setName] = useState(company.name);
  const [description, setDescription] = useState(company.description);
  const errors = fieldErrors(patch.error);

  const changes: CompanyPatch = {};
  if (name.trim() !== company.name) changes.name = name.trim();
  if (description !== company.description) changes.description = description;
  const dirty = Object.keys(changes).length > 0 && name.trim().length > 0;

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

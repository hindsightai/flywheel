"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { deriveTaskKey, Slug, slugify, TaskKey } from "@hindsight-os/shared";
import { Button, Card, CardContent, Input, Textarea } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { useCreateCompany } from "@/lib/api/companies";
import { rememberLastCompany } from "@/lib/last-company";
import { Disclosure } from "@/components/disclosure";
import { Field, fieldControlProps } from "@/components/field";

/**
 * /companies/new asks for a name, like Paperclip; the description folds behind More. The slug (`slugify(name)`) and the
 * task key (`deriveTaskKey(slug)`) are derived silently and sent with the POST; the mission and the disposition live in Settings.
 * Because both derived values come from the name, a server error on either of them is reported under Name.
 */
export function CreateCompanyForm() {
  const t = useTranslations("companies.create");
  const router = useRouter();
  const create = useCreateCompany();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  const slug = slugify(name);
  const taskKey = deriveTaskKey(slug);
  const derivedValid = Slug.safeParse(slug).success && TaskKey.safeParse(taskKey).success;
  const canSubmit = name.trim().length > 0 && derivedValid && !create.isPending;

  // Server errors: validation_failed carries fields; a conflict names the field in details.field. The slug is unique
  // per company and derived from the name, so a duplicate slug reads as a duplicate name.
  const serverFields = fieldErrors(create.error);
  const conflictField = isApiError(create.error, "conflict") && typeof create.error.details?.field === "string" ? create.error.details.field : null;
  const nameError =
    serverFields.name ??
    serverFields.slug ??
    serverFields.taskKey ??
    (conflictField === "slug" || conflictField === "name" ? t("nameTaken") : undefined) ??
    // A one-character name derives a one-character slug, which the server rejects; say what is missing.
    (name.trim() && !derivedValid ? t("nameTooShort") : undefined);
  const descriptionError = serverFields.description;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { name: name.trim(), slug, taskKey, description },
      {
        onSuccess: (created) => {
          rememberLastCompany(created.slug);
          toast.success(t("created", { name: created.name }));
          router.push(`/c/${created.slug}/overview`);
        },
      },
    );
  };

  return (
    <Card>
      <CardContent className="p-[21px]">
        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          <Field id="company-name" label={t("name")} error={nameError}>
            <Input id="company-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus required maxLength={120} {...fieldControlProps("company-name", { error: nameError })} />
          </Field>
          <Disclosure label={t("more")} forceOpen={descriptionError !== undefined}>
            <Field id="company-description" label={t("description")} error={descriptionError}>
              <Textarea id="company-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={2000} {...fieldControlProps("company-description", { error: descriptionError })} />
            </Field>
          </Disclosure>
          <div className="flex justify-end">
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {create.isPending ? t("submitting") : t("submit")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

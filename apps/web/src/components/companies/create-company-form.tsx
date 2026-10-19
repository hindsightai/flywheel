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
import { Field, fieldControlProps } from "@/components/field";

/**
 * Spec §8 /companies/new: name, slug derived with slugify and editable, description, mission,
 * and the derived task key shown and overridable (spec §5). Drafts are null while they follow
 * their source and become strings once the operator edits them.
 */
export function CreateCompanyForm() {
  const t = useTranslations("companies.create");
  const router = useRouter();
  const create = useCreateCompany();
  const [name, setName] = useState("");
  const [slugDraft, setSlugDraft] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [mission, setMission] = useState("");

  const slug = slugDraft ?? slugify(name);
  const taskKey = keyDraft ?? deriveTaskKey(slug);
  const slugValid = Slug.safeParse(slug).success;
  const keyValid = TaskKey.safeParse(taskKey).success;
  const canSubmit = name.trim().length > 0 && slugValid && keyValid && !create.isPending;

  // Server errors: validation_failed carries fields; a conflict names the field in details.field.
  const serverFields = fieldErrors(create.error);
  const conflictField = isApiError(create.error, "conflict") && typeof create.error.details?.field === "string" ? create.error.details.field : null;
  const errorFor = (field: string): string | undefined => serverFields[field] ?? (conflictField === field && create.error ? create.error.message : undefined);
  const nameError = errorFor("name");
  // A one-character name derives a one-character slug; say what is missing rather than quoting the whole rule.
  const slugError = errorFor("slug") ?? (slug && !slugValid ? (slug.length < 2 ? t("slugTooShort") : t("slugInvalid")) : undefined);
  const slugHint = t("slugHint", { slug: slug || "…" });
  const keyError = errorFor("taskKey") ?? (!keyValid ? t("taskKeyInvalid") : undefined);
  const keyHint = t("taskKeyHint", { key: taskKey });
  const descriptionError = errorFor("description");
  const missionError = errorFor("mission");
  const missionHint = t("missionHint");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { name: name.trim(), slug, taskKey, description, mission },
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
          <div className="grid gap-5 sm:grid-cols-[1fr_160px]">
            <Field id="company-slug" label={t("slug")} hint={slugHint} error={slugError}>
              <Input id="company-slug" value={slug} onChange={(e) => setSlugDraft(e.target.value)} className="font-mono" maxLength={64} {...fieldControlProps("company-slug", { error: slugError, hint: slugHint })} />
            </Field>
            <Field id="company-task-key" label={t("taskKey")} hint={keyHint} error={keyError}>
              <Input id="company-task-key" value={taskKey} onChange={(e) => setKeyDraft(e.target.value.toUpperCase())} className="font-mono uppercase" maxLength={6} {...fieldControlProps("company-task-key", { error: keyError, hint: keyHint })} />
            </Field>
          </div>
          <Field id="company-description" label={t("description")} error={descriptionError}>
            <Textarea id="company-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={2000} {...fieldControlProps("company-description", { error: descriptionError })} />
          </Field>
          <Field id="company-mission" label={t("mission")} hint={missionHint} error={missionError}>
            <Textarea id="company-mission" value={mission} onChange={(e) => setMission(e.target.value)} rows={4} {...fieldControlProps("company-mission", { error: missionError, hint: missionHint })} />
          </Field>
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

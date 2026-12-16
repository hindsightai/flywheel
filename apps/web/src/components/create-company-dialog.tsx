"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Slug, slugify } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useCreateCompany } from "@/lib/api/companies";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { rememberLastCompany } from "@/lib/last-company";
import { Field, fieldControlProps } from "@/components/field";

/**
 * Creating a company: a name, the slug it derives, and the create.
 *
 * P2 decision 4. P1 deleted the only path to a new company, and the gate needs one.
 *
 * A dialog rather than the wizard it replaces. The wizard hired agents and set a harness. A person who wants a
 * second company wants neither.
 *
 * The slug is on the form because it is in every URL for this company. It is editable because the derived slug
 * is sometimes wrong.
 */
export function CreateCompanyDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("companies.create");
  const router = useRouter();
  const create = useCreateCompany();
  const [name, setName] = useState("");
  const [slugDraft, setSlugDraft] = useState<string | null>(null);

  const [startWith, setStartWith] = useState("catalog");

  const slug = slugDraft ?? slugify(name);
  const slugValid = Slug.safeParse(slug).success;
  const canSubmit = name.trim().length > 0 && slugValid && !create.isPending;
  const serverFields = fieldErrors(create.error);
  const taken = isApiError(create.error, "conflict") ? create.error.message : undefined;
  const slugError = serverFields.slug ?? taken ?? (slug && !slugValid ? t("slugInvalid") : undefined);

  const close = (next: boolean) => {
    if (!next) {
      setName("");
      setStartWith("catalog");
      setSlugDraft(null);
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { name: name.trim(), slug },
      {
        onSuccess: (created) => {
          // The person is taken to the company they just made, and the shell opens there next time.
          rememberLastCompany(created.slug);
          close(false);
          router.push(startWith === "import" ? `/c/${created.slug}/settings/import` : `/c/${created.slug}`);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="company-name" label={t("name")} error={serverFields.name}>
            <Input
              id="company-name"
              value={name}
              onChange={(event) => {
                if (create.isError) create.reset();
                setName(event.target.value);
              }}
              autoFocus
              maxLength={120}
              {...fieldControlProps("company-name", { error: serverFields.name })}
            />
          </Field>
          <Field id="company-slug" label={t("slug")} hint={t("slugHint")} error={slugError}>
            <Input
              id="company-slug"
              value={slug}
              onChange={(event) => {
                if (create.isError) create.reset();
                setSlugDraft(event.target.value);
              }}
              className="font-mono"
              maxLength={64}
              {...fieldControlProps("company-slug", { error: slugError, hint: t("slugHint") })}
            />
          </Field>
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="mb-2 font-medium">{t("startWith")}</legend>
            {(["catalog", "import"] as const).map((choice) => (
              <label key={choice} className="flex items-center gap-2">
                <input type="radio" name="startWith" value={choice} checked={startWith === choice} onChange={() => setStartWith(choice)} />
                {t(choice)}
              </label>
            ))}
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {create.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

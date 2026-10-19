"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Slug, slugify, type DocumentDetail, type DocumentOwnerKind } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Textarea } from "@hindsight-os/ui";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { useCreateDocument } from "@/lib/api/documents";
import { Field } from "@/components/field";

/** Spec §5: the key is derived from the title with `slugify` (overridable) and immutable after creation; the create makes revision 1. */
export function NewDocumentDialog({
  open,
  onOpenChange,
  companyId,
  ownerKind,
  ownerId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  ownerKind: DocumentOwnerKind;
  ownerId: string;
  onCreated: (created: DocumentDetail) => void;
}) {
  const t = useTranslations("documents.newDialog");
  const create = useCreateDocument(companyId);
  const [title, setTitle] = useState("");
  const [keyDraft, setKeyDraft] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const key = keyDraft ?? slugify(title);
  const keyValid = Slug.safeParse(key).success;
  const canSubmit = title.trim().length > 0 && keyValid && !create.isPending;
  const serverFields = fieldErrors(create.error);
  const conflict = isApiError(create.error, "conflict") ? create.error.message : undefined;

  const close = (next: boolean) => {
    if (!next) {
      setTitle("");
      setKeyDraft(null);
      setBody("");
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    create.mutate(
      { ownerKind, ownerId, title: title.trim(), key, body },
      {
        onSuccess: (created) => {
          toast.success(t("created", { title: created.title }));
          onCreated(created);
          close(false);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Field id="document-title" label={t("title")} error={serverFields.title}>
            <Input id="document-title" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus maxLength={200} />
          </Field>
          <Field id="document-key" label={t("key")} error={serverFields.key ?? conflict ?? (key && !keyValid ? t("keyInvalid") : undefined)}>
            <Input id="document-key" value={key} onChange={(event) => setKeyDraft(event.target.value)} className="font-mono" maxLength={64} />
          </Field>
          <Field id="document-new-body" label={t("body")} error={serverFields.body}>
            <Textarea id="document-new-body" value={body} onChange={(event) => setBody(event.target.value)} rows={10} className="font-mono text-[12px]" />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="outline" disabled={!canSubmit}>
              {create.isPending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

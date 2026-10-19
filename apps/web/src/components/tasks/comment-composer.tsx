"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, Label, Textarea } from "@hindsight-os/ui";
import { useCreateComment } from "@/lib/api/tasks";

/** The thread's composer; its button is the task page's one gradient action. */
export function CommentComposer({ companyId, taskId }: { companyId: string; taskId: string }) {
  const t = useTranslations("task");
  const create = useCreateComment(companyId, taskId);
  const [body, setBody] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = body.trim();
    if (!trimmed || create.isPending) return;
    create.mutate({ body: trimmed }, { onSuccess: () => setBody("") });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-[16px] border border-border bg-card p-[21px]">
      <Label htmlFor="comment-body" className="sr-only">
        {t("composerLabel")}
      </Label>
      <Textarea id="comment-body" value={body} onChange={(event) => setBody(event.target.value)} placeholder={t("composerPlaceholder")} rows={3} />
      <div className="flex justify-end">
        <Button type="submit" variant="gradient" disabled={!body.trim() || create.isPending}>
          {create.isPending ? t("commenting") : t("comment")}
        </Button>
      </div>
    </form>
  );
}

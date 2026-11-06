"use client";

import { useState, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { TaskDetail } from "@hindsight-os/shared";
import { Button, IconButton, Input } from "@hindsight-os/ui";
import { usePatchTask } from "@/lib/api/tasks";

/**
 * The page title with an inline editor (PATCH { title }).
 *
 * `shown` is the title in words for a task that exists only for a held request. The editor still edits the stored title.
 */
export function TaskTitle({ task, companyId, shown }: { task: TaskDetail; companyId: string; shown?: string | undefined }) {
  const t = useTranslations("task");
  const patch = usePatchTask(companyId, task.id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.title);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const title = draft.trim();
    if (!title || title === task.title) {
      setEditing(false);
      return;
    }
    patch.mutate(
      { title },
      {
        onSuccess: () => {
          toast.success(t("titleSaved"));
          setEditing(false);
        },
      },
    );
  };

  if (!editing) {
    return (
      <div className="flex items-center gap-2">
        <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{shown ?? task.title}</h1>
        <IconButton
          aria-label={t("editTitle")}
          onClick={() => {
            setDraft(task.title);
            setEditing(true);
          }}
        >
          <Pencil />
        </IconButton>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="flex items-center gap-2">
      <Input aria-label={t("editTitle")} value={draft} onChange={(event) => setDraft(event.target.value)} autoFocus maxLength={200} className="max-w-xl text-[16px] font-semibold" />
      <Button type="submit" variant="outline" size="sm" disabled={patch.isPending}>
        {t("saveTitle")}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
        {t("cancel")}
      </Button>
    </form>
  );
}

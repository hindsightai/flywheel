"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, Label, Textarea } from "@hindsight-os/ui";
import { Markdown } from "@/components/markdown";

/** A markdown string shown rendered, with Edit → textarea → Save. Used for the task description, the project summary, and the goal description. */
export function MarkdownField({
  id,
  label,
  value,
  emptyLabel,
  isPending,
  onSave,
}: {
  id: string;
  label: string;
  value: string;
  emptyLabel: string;
  isPending: boolean;
  /** Call `done` when the save succeeded to leave edit mode. */
  onSave: (next: string, done: () => void) => void;
}) {
  const t = useTranslations("task");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  return (
    <section className="flex flex-col gap-3 rounded-[16px] border border-border bg-card p-[21px]">
      <div className="flex items-center justify-between">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{label}</h2>
        {!editing ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft(value);
              setEditing(true);
            }}
          >
            <Pencil />
            {t("edit")}
          </Button>
        ) : null}
      </div>
      {editing ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSave(draft, () => setEditing(false));
          }}
          className="flex flex-col gap-3"
        >
          <Label htmlFor={id} className="sr-only">
            {label}
          </Label>
          <Textarea id={id} value={draft} onChange={(event) => setDraft(event.target.value)} rows={10} autoFocus className="font-mono text-[12px]" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="outline" disabled={isPending || draft === value}>
              {isPending ? t("saving") : t("save")}
            </Button>
          </div>
        </form>
      ) : value ? (
        <Markdown>{value}</Markdown>
      ) : (
        <p className="text-[13px] leading-[19px] text-muted-foreground">{emptyLabel}</p>
      )}
    </section>
  );
}

"use client";

import { useState } from "react";
import { Tag } from "lucide-react";
import { useTranslations } from "next-intl";
import { LABEL_COLORS, type Label, type LabelColor } from "@hindsight-os/shared";
import { Badge, Button, Checkbox, Input, Popover, PopoverContent, PopoverTrigger, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, type BadgeProps } from "@hindsight-os/ui";
import { useCreateLabel, useLabels, useSetTaskLabels } from "@/lib/api/attachments";

/** The design system's own tones, so a label survives the theme switch a stored hex value would ignore. */
const TONE: Record<LabelColor, BadgeProps["variant"]> = {
  neutral: "neutral",
  info: "info",
  success: "success",
  warning: "warning",
  danger: "destructive",
  primary: "info",
};

/**
 * A task's labels, and the one control that changes them.
 *
 * The picker sends the whole set rather than one change at a time, which is what the API takes: a
 * multi-select that fired an add and a remove per click would make two requests disagree about what the
 * final set is.
 */
export function TaskLabels({ companyId, taskId, labels }: { companyId: string; taskId: string; labels: Label[] }) {
  const t = useTranslations("labels");
  const all = useLabels(companyId);
  const set = useSetTaskLabels(companyId, taskId);
  const create = useCreateLabel(companyId);
  const [name, setName] = useState("");
  const [color, setColor] = useState<LabelColor>("neutral");
  const chosen = new Set(labels.map((label) => label.id));

  const toggle = (labelId: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(labelId);
    else next.delete(labelId);
    set.mutate([...next]);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {labels.map((label) => (
        <Badge key={label.id} variant={TONE[label.color]}>
          {label.name}
        </Badge>
      ))}
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" className="h-6 gap-1 px-1.5 text-[12px]">
            <Tag className="size-3" />
            {labels.length === 0 ? t("add") : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[260px]">
          <ul className="flex max-h-[220px] flex-col gap-1 overflow-y-auto">
            {(all.data?.items ?? []).map((label) => (
              <li key={label.id} className="flex items-center gap-2">
                <Checkbox id={`label-${label.id}`} checked={chosen.has(label.id)} onCheckedChange={(value) => toggle(label.id, value === true)} disabled={set.isPending} />
                <label htmlFor={`label-${label.id}`} className="flex-1 text-[13px] text-foreground">
                  {label.name}
                </label>
                <Badge variant={TONE[label.color]}>{label.color}</Badge>
              </li>
            ))}
          </ul>
          <form
            className="mt-3 flex items-end gap-2 border-t border-border pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim() || create.isPending) return;
              create.mutate(
                { name: name.trim(), color },
                {
                  onSuccess: (label) => {
                    setName("");
                    // Made and applied in one act: nobody creates a label in order to not use it.
                    set.mutate([...chosen, label.id]);
                  },
                },
              );
            }}
          >
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("newPlaceholder")} maxLength={60} aria-label={t("newLabel")} className="h-8" />
            <Select value={color} onValueChange={(value) => setColor(value as LabelColor)}>
              <SelectTrigger className="h-8 w-[104px]" aria-label={t("colour")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LABEL_COLORS.map((candidate) => (
                  <SelectItem key={candidate} value={candidate}>
                    {t(`color.${candidate}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="submit" variant="outline" size="sm" className="h-8" disabled={!name.trim() || create.isPending}>
              {t("create")}
            </Button>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}

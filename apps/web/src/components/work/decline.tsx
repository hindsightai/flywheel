"use client";

import { useState } from "react";
import type { useTranslations } from "next-intl";
import type { CaseAnswerInput } from "@hindsight-os/shared";
import { Button, Textarea } from "@hindsight-os/ui";

/** What a work item screen sends to the answer route. */
export type Send = (body: CaseAnswerInput) => void;
export type T = ReturnType<typeof useTranslations<"workItem">>;

/**
 * The person will not do it. The team carries on and says what it could not do.
 *
 * `initialWhy` is the note the person typed on the job before they chose to skip it. It fills the reason the
 * first time the box opens, so the words are not lost.
 */
export function Decline({ send, pending, t, initialWhy = "" }: { send: Send; pending: boolean; t: T; initialWhy?: string }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState("");
  const show = () => {
    if (why === "") setWhy(initialWhy);
    setOpen(true);
  };
  if (!open) {
    return (
      <Button variant="ghost" className="w-fit text-muted-foreground" onClick={show}>
        {t("carryOnWithoutIt")}
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
      <p className="text-[13px] text-foreground">{t("carryOnDetail")}</p>
      <label htmlFor="work-item-decline" className="text-[12px] text-muted-foreground">
        {t("whyOptional")}
      </label>
      <Textarea id="work-item-decline" rows={2} value={why} onChange={(event) => setWhy(event.target.value)} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => setOpen(false)}>
          {t("keepIt")}
        </Button>
        <Button variant="default" disabled={pending} onClick={() => send({ declined: true, ...(why.trim() ? { note: why.trim() } : {}) })}>
          {t("skipIt")}
        </Button>
      </div>
    </div>
  );
}

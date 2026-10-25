"use client";

import { PauseCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useResumeAgent } from "@/lib/api/agents";

/**
 * Why the Boss's words went nowhere.
 *
 * Her conversation is a task, and a comment on it wakes her — unless she is paused, in which case the wake is
 * refused and the message sits in the thread looking delivered. The Boss hit that three times in one evening, in
 * three companies, for three different reasons, and the product never once said so. This is the sentence it owed
 * him: she is paused, this is why, and here is the button that undoes it.
 *
 * Rendered above the composer rather than inside the transcript, because it is about what will happen to the next
 * thing he types, not about anything that was said.
 */
export function PausedNotice({ companyId, chief }: { companyId: string; chief: Agent }) {
  const t = useTranslations("chief.paused");
  const resume = useResumeAgent(companyId, chief.id);
  // `budget` and `supervisor` are not the operator's doing, so they get their own sentence; a null reason on a
  // paused agent is possible on old rows and reads as the plain one.
  const reason = chief.pauseReason === "budget" || chief.pauseReason === "supervisor" ? chief.pauseReason : "manual";

  return (
    <div
      data-testid="chief-paused"
      data-reason={reason}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5"
    >
      <PauseCircle aria-hidden className="size-4 shrink-0 text-warning" />
      <p className="min-w-0 flex-1 text-[13px] leading-[19px] text-foreground">
        <span className="font-medium">{t("title", { name: chief.name })}</span> <span className="text-muted-foreground">{t(reason)}</span>
      </p>
      <Button size="sm" onClick={() => resume.mutate()} disabled={resume.isPending}>
        {resume.isPending ? t("waking") : t("wake")}
      </Button>
    </div>
  );
}

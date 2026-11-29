"use client";

import { useTranslations } from "next-intl";
import type { SortedNote } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";
import { ReasonCard } from "@/components/changes/reason-card";
import { useCompany } from "@/components/company-context";
import { Disclosure } from "@/components/disclosure";
import { companyHref } from "@/components/nav-items";
import { TaskStatusBadge } from "@/components/task-status-badge";

/**
 * What happened to a comment that is a note of the person, in 1 line under the comment: the note stayed on this task,
 * or it went to the team lead, with the lead's task and its status. The fold under the line shows the card of the
 * note. The card loads when the person opens the fold.
 */
export function NoteOutcome({ note }: { note: SortedNote }) {
  const company = useCompany();
  const t = useTranslations("reasonCard.note");
  return (
    <div data-testid="note-outcome" className="flex min-w-0 flex-col gap-2 border-t border-border/60 pt-2.5">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-[17px] text-muted-foreground">
        {note.leadTask ? (
          <>
            {t("toLead")}
            <Link href={companyHref(company.slug, `tasks/${note.leadTask.identifier}`)} className="font-mono text-primary underline-offset-4 hover:underline">
              {note.leadTask.identifier}
            </Link>
            <TaskStatusBadge status={note.leadTask.status} />
          </>
        ) : (
          t("stayed")
        )}
      </p>
      <Disclosure label={t("show")} className="gap-3">
        <ReasonCard query={{ noteSourceId: `comment:${note.commentId}` }} embedded quoted={false} />
      </Disclosure>
    </div>
  );
}

"use client";

import { useTranslations } from "next-intl";
import type { Approval } from "@hindsight-os/shared";
import { SectionLabel } from "@hindsight-os/ui";

export interface TeamBoardProps {
  /** The open `org_proposal` approval; its subject carries the hires. */
  approval: Approval;
  companyId: string;
}

/** The team proposal under the transcript. P10a Task 13 fills in the hires and the approve/decline pair; for now, the title. */
export function TeamBoard(props: TeamBoardProps) {
  const t = useTranslations("chief");
  return (
    <section aria-labelledby="team-board" data-testid="team-board" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <SectionLabel id="team-board">{t("teamBoard")}</SectionLabel>
      <h2 className="text-[15px] font-medium leading-[21px] text-foreground">{props.approval.title}</h2>
    </section>
  );
}

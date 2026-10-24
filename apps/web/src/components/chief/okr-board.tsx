"use client";

import { useTranslations } from "next-intl";
import type { GoalDetail } from "@hindsight-os/shared";
import { SectionLabel } from "@hindsight-os/ui";

export interface OkrBoardProps {
  /** The draft goal with its key results. */
  goal: GoalDetail;
  /** True from `team_pending` on: the board stops asking "That's right, Chief". */
  agreed: boolean;
  companyId: string;
}

/** The OKR board under the transcript. P10a Task 13 fills in the key results and the agree button; for now, the objective. */
export function OkrBoard(props: OkrBoardProps) {
  const t = useTranslations("chief");
  return (
    <section aria-labelledby="okr-board" data-testid="okr-board" data-agreed={props.agreed} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <SectionLabel id="okr-board">{t("okrBoard")}</SectionLabel>
      <h2 className="text-[15px] font-medium leading-[21px] text-foreground">{props.goal.title}</h2>
    </section>
  );
}

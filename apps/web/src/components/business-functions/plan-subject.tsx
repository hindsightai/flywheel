"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { ApprovalSubject } from "@hindsight-os/shared";
import { Card } from "@hindsight-os/ui";
import { useRevisions } from "@/lib/api/documents";
import { useCompany } from "@/components/company-context";
import { PlanChangesView } from "@/components/business-functions/plan-changes";
import { Markdown } from "@/components/markdown";

type PlanSubjectData = Extract<ApprovalSubject, { kind: "plan" }>;

/**
 * Task 9.5: the plan a request asks the person to accept, in full.
 *
 * Accepting it starts the work, so the card shows the whole plan with no height cap. The team's reason for the
 * revision comes first. A revision of an earlier plan also shows what changed, heading by heading. The decision
 * bar at the foot of the window holds the buttons.
 */
export function PlanSubject({ subject }: { subject: PlanSubjectData }) {
  const t = useTranslations("plan");
  const company = useCompany();
  const [view, setView] = useState<"plan" | "changes">("plan");
  const changes = subject.previousBody !== null && view === "changes";
  // The reason is stored on the revision. The plan page reads it from the same place.
  const revisions = useRevisions(company.id, subject.documentId);
  const revision = revisions.data?.find((row) => row.revisionNumber === subject.revisionNumber);
  const tab = (name: "plan" | "changes", label: string) => (
    <button
      type="button"
      aria-pressed={view === name}
      onClick={() => setView(name)}
      className="whitespace-nowrap rounded-md px-2 py-1 text-[12px] font-medium text-muted-foreground hover:text-foreground aria-[pressed=true]:bg-accent aria-[pressed=true]:text-foreground"
    >
      {label}
    </button>
  );

  return (
    <Card className="flex flex-col gap-3 p-[17px]" data-testid="plan-subject">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-foreground">{t("subjectTitle", { n: subject.revisionNumber })}</h3>
        {subject.previousBody !== null ? (
          <div className="flex flex-wrap gap-1" role="group" aria-label={t("subjectViews")}>
            {tab("plan", t("viewPlan"))}
            {tab("changes", t("viewChanges", { n: subject.revisionNumber - 1 }))}
          </div>
        ) : null}
      </div>
      {revision ? (
        <p data-testid="plan-subject-reason" className="rounded-md bg-muted/60 px-3 py-2 text-[12.5px] leading-[18px] text-foreground">
          {revision.summary ? t("whyItChanged", { reason: revision.summary }) : t("noReason")}
        </p>
      ) : null}
      {changes ? <PlanChangesView testId="plan-subject-diff" body={subject.body} previous={subject.previousBody!} /> : <Markdown>{subject.body}</Markdown>}
    </Card>
  );
}

"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import type { ApprovalSubject } from "@hindsightai/shared";
import { useRevisions } from "@/lib/api/documents";
import { planSections } from "@/lib/plan-sections";
import { useCompany } from "@/components/company-context";
import { PlanChangesView } from "@/components/business-functions/plan-changes";
import { Markdown } from "@/components/markdown";

type PlanSubjectData = Extract<ApprovalSubject, { kind: "plan" }>;

/**
 * Task 9.5: the plan a request asks the person to accept, in full.
 *
 * Accepting it starts the work, so the card shows the whole plan with no height cap. The header names the act.
 * A sticky index of the headings stays in view while the person reads. The decision bar at the foot of the window
 * holds the buttons.
 *
 * The card compares the plan with the revision that the person last decided on. Before the first decision it
 * compares with nothing: the header gives no revision number, the lead's note stands as the lead wrote it, and no
 * view shows changes, also when the lead wrote the plan several times before it asked. After a decision the card
 * gives the lead's reason for each revision since then, and what changed, heading by heading.
 */
export function PlanSubject({ subject, act = null, tests, inReader = false }: { inReader?: boolean; subject: PlanSubjectData; act?: string | null | undefined; tests?: boolean | undefined }) {
  const t = useTranslations("plan");
  const company = useCompany();
  const [view, setView] = useState<"plan" | "changes">("plan");
  const decidedOn = subject.previousRevisionNumber;
  const previous = decidedOn === null ? null : subject.previousBody;
  // The reason is stored on the revision. The plan page reads it from the same place.
  const revisions = useRevisions(company.id, subject.documentId, { enabled: !inReader || decidedOn !== null });
  const revision = revisions.data?.find((row) => row.revisionNumber === subject.revisionNumber);
  // The lead can give 1 reason for 2 revisions. The card gives each reason 1 time, the oldest first.
  const since = (revisions.data ?? []).filter((row) => decidedOn !== null && row.revisionNumber > decidedOn && row.revisionNumber <= subject.revisionNumber).sort((a, b) => a.revisionNumber - b.revisionNumber);
  const reasons = [...new Set(since.map((row) => row.summary?.trim() ?? "").filter(Boolean))];
  const changeReason = reasons.length > 0 ? t("whyItChanged", { reason: reasons.join(" ") }) : t("noReason");
  const reason = !revision ? null : decidedOn === null ? revision.summary : changeReason;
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

  // The reader already supplies a title and decision controls. Keep comparison
  // and revision reasons for a plan the reader has previously decided on.
  if (inReader && decidedOn === null) return <div data-testid="plan-subject" className="grid min-w-0 gap-5">
    <PlanBody body={subject.body} reading />
    {tests && <p className="text-sm text-muted-foreground">{t("teamTests")}</p>}
  </div>;

  return (
    // No card of its own: the panel or the request card around it is the surface, and a card in a card is noise.
    <div className="flex min-w-0 flex-col gap-3" data-testid="plan-subject">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="text-[13px] font-semibold text-foreground">{decidedOn === null ? t("subjectTitleFirst") : t("subjectTitle", { n: subject.revisionNumber })}</h3>
          {tests === undefined ? null : (
            <p data-testid="plan-subject-tests" className="text-[12px] leading-[17px] text-muted-foreground">
              {tests ? t("teamTests") : t("teamDoesNotTest")}
            </p>
          )}
          {act ? (
            <p data-testid="approval-act" className="text-[12px] leading-[17px] text-muted-foreground">
              {act}
            </p>
          ) : null}
        </div>
        {previous !== null ? (
          <div className="flex flex-wrap gap-1" role="group" aria-label={t("subjectViews")}>
            {tab("plan", t("viewPlan"))}
            {tab("changes", t("viewChanges", { n: decidedOn! }))}
          </div>
        ) : null}
      </div>
      {reason ? (
        <p data-testid="plan-subject-reason" className="rounded-md bg-muted/60 px-3 py-2 text-[12.5px] leading-[18px] text-foreground">
          {reason}
        </p>
      ) : null}
      {previous !== null && view === "changes" ? <PlanChangesView testId="plan-subject-diff" body={subject.body} previous={previous} /> : <PlanBody body={subject.body} />}
    </div>
  );
}

/**
 * The plan under its headings, with a compact index of them that sticks under the page header. The body's own
 * `# Plan` title is not drawn, because the card already names the plan.
 */
function PlanBody({ body, reading = false }: { body: string; reading?: boolean }) {
  const t = useTranslations("plan");
  const base = `plan-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const sections = planSections(body);
  const headed = sections.map((section, index) => ({ ...section, id: `${base}-${index}` }));
  const named = headed.filter((section) => section.heading !== null);
  return (
    <div className={reading ? "flex flex-col gap-6 [&_h4]:text-lg [&_p]:text-base [&_p]:leading-7 [&_li]:text-base [&_li]:leading-7" : "flex flex-col gap-4"}>
      {named.length >= (reading ? 5 : 3) ? (
        <nav aria-label={t("headingsIndex")} className="sticky top-[var(--plan-header-offset,3rem)] z-10 border-y border-border bg-card py-1.5">
          {/* The fade at the right edge says the row scrolls when the headings do not fit. */}
          <ul className="flex gap-1 overflow-x-auto whitespace-nowrap [mask-image:linear-gradient(to_right,black_88%,transparent)] [scrollbar-width:none]">
            {named.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`} className="block rounded-md px-2 py-1 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground">
                  {section.heading}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {headed.map((section) => (
        <section key={section.id} className="flex flex-col gap-2">
          {section.heading !== null ? (
            <h4 id={section.id} className="scroll-mt-[calc(var(--plan-header-offset,3rem)+4rem)] text-[13px] font-semibold text-foreground">
              {section.heading}
            </h4>
          ) : null}
          {section.text ? <Markdown>{section.text}</Markdown> : null}
        </section>
      ))}
    </div>
  );
}

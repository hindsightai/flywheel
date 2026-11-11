"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import type { ApprovalSubject } from "@hindsight-os/shared";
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
 * The team's reason for the revision comes next, and a sticky index of the headings stays in view while the
 * person reads. A revision of an earlier plan also shows what changed, heading by heading. The decision
 * bar at the foot of the window holds the buttons.
 */
export function PlanSubject({ subject, act = null, tests }: { subject: PlanSubjectData; act?: string | null | undefined; tests?: boolean | undefined }) {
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
    // No card of its own: the panel or the request card around it is the surface, and a card in a card is noise.
    <div className="flex min-w-0 flex-col gap-3" data-testid="plan-subject">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="text-[13px] font-semibold text-foreground">{t("subjectTitle", { n: subject.revisionNumber })}</h3>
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
      {/* The strategy comes first: the plan carries it out, and the person accepts the two together. */}
      {subject.strategy ? (
        <section data-testid="plan-subject-strategy" className="flex flex-col gap-2 border-b border-border pb-4">
          <h3 className="text-[13px] font-semibold text-foreground">{subject.strategy.title}</h3>
          {/* The section names the strategy, so its own top heading is not drawn twice. */}
          <Markdown>{subject.strategy.body.replace(/^\s*# [^\n]*\n/, "")}</Markdown>
        </section>
      ) : null}
      {changes ? <PlanChangesView testId="plan-subject-diff" body={subject.body} previous={subject.previousBody!} /> : <PlanBody body={subject.body} />}
    </div>
  );
}

/**
 * The plan under its headings, with a compact index of them that sticks under the page header. The body's own
 * `# Plan` title is not drawn, because the card already names the plan.
 */
function PlanBody({ body }: { body: string }) {
  const t = useTranslations("plan");
  const base = `plan-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const sections = planSections(body);
  const headed = sections.map((section, index) => ({ ...section, id: `${base}-${index}` }));
  const named = headed.filter((section) => section.heading !== null);
  return (
    <div className="flex flex-col gap-4">
      {named.length >= 3 ? (
        <nav aria-label={t("headingsIndex")} className="sticky top-12 z-10 border-y border-border bg-card/95 py-1.5 backdrop-blur">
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
            <h4 id={section.id} className="scroll-mt-28 text-[13px] font-semibold text-foreground">
              {section.heading}
            </h4>
          ) : null}
          {section.text ? <Markdown>{section.text}</Markdown> : null}
        </section>
      ))}
    </div>
  );
}

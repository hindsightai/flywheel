"use client";

import { useTranslations } from "next-intl";
import type { InboxDecision } from "@hindsight-os/shared";
import { DecisionRow } from "@/components/inbox/decision-row";

/** Key a decision by what it is about: an approval, an interaction, an incident, or a quarantined artifact. */
const keyOf = (decision: InboxDecision): string =>
  decision.kind === "approval" ? `approval-${decision.approval.id}` : decision.kind === "question" ? `question-${decision.interaction.id}` : decision.kind === "budget_incident" ? `incident-${decision.incident.id}` : `promotion-${decision.promotion.kind}-${decision.promotion.id}`;

/**
 * Everything waiting on one answer, in the order the server sent it — oldest first, because the thing that has waited
 * longest is the thing to answer next. The web never re-sorts.
 */
export function DecisionList({ decisions, companyId, slug }: { decisions: InboxDecision[]; companyId: string; slug: string }) {
  const t = useTranslations("decisions");
  if (decisions.length === 0) return null;
  return (
    <section aria-labelledby="inbox-decisions" className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h2 id="inbox-decisions" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
          {t("heading")}
        </h2>
        <span className="text-[11px] tabular-nums text-muted-foreground">{decisions.length}</span>
      </div>
      <ul className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
        {decisions.map((decision) => (
          <DecisionRow key={keyOf(decision)} decision={decision} companyId={companyId} slug={slug} />
        ))}
      </ul>
    </section>
  );
}

"use client";

import { useTranslations } from "next-intl";
import type { BudgetIncident } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useResolveBudgetIncident } from "@/lib/api/budgets";
import { renderDecisionSentence } from "@/lib/decisions";
import { formatMoney } from "@/lib/format";

/**
 * One open budget incident, with the same sentence, the same two buttons, and the same request the decisions inbox
 * sends — the operator must not meet two different ways to answer one question. There is nothing to type: the amount
 * on the raise button is the server's own proposal, so setting a new limit is a confirmation, not a calculation.
 */
export function BudgetIncidentCard({ incident, companyId }: { incident: BudgetIncident; companyId: string }) {
  const t = useTranslations("budgets");
  const resolve = useResolveBudgetIncident(companyId);
  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-danger/20 bg-danger/5 p-4">
      <p className="text-[13px] leading-[19px] text-foreground">{renderDecisionSentence({ sentence: "budget_incident", params: { scope: incident.scopeName, window: incident.windowKind } })}</p>
      <p className="text-[12px] text-muted-foreground">{t("amounts", { limit: formatMoney(incident.amountLimitCents), observed: formatMoney(incident.amountObservedCents) })}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={resolve.isPending} onClick={() => resolve.mutate({ incidentId: incident.id, body: { action: "keep_paused" } })}>
          {t("keepPaused")}
        </Button>
        <Button size="sm" variant="outline" disabled={resolve.isPending} onClick={() => resolve.mutate({ incidentId: incident.id, body: { action: "raise_budget_and_resume", amountCents: incident.suggestedAmountCents } })}>
          {t("raiseTo", { amount: formatMoney(incident.suggestedAmountCents) })}
        </Button>
      </div>
    </div>
  );
}

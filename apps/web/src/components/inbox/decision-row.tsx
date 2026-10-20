"use client";

import { useTranslations } from "next-intl";
import type { InboxAction, InboxDecision } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useApproveApproval, useRejectApproval } from "@/lib/api/approvals";
import { useResolveBudgetIncident } from "@/lib/api/budgets";
import { useDecidePromotion } from "@/lib/api/trust";
import { renderDecisionSentence } from "@/lib/decisions";
import { formatMoney } from "@/lib/format";
import { ApprovalSubject } from "@/components/approvals/approval-subject";

/**
 * One decision, one row: the sentence, the thing it is about, and at most two buttons. The buttons are `default` and
 * `outline` and never `gradient` — the inbox renders one row per decision, and a gradient on each would be N primary
 * actions on one view.
 */
export function DecisionRow({ decision, companyId, slug }: { decision: InboxDecision; companyId: string; slug: string }) {
  const t = useTranslations("decisions");
  const tb = useTranslations("budgets");
  const approve = useApproveApproval(companyId);
  const reject = useRejectApproval(companyId);
  const resolveIncident = useResolveBudgetIncident(companyId);
  const decidePromotion = useDecidePromotion(companyId);
  const pending = approve.isPending || reject.isPending || resolveIncident.isPending || decidePromotion.isPending;

  // The decision's own kind chooses both what is rendered and where each button posts, so the two cannot disagree —
  // a hire is shown as a hire and answered at the agent door, which activates the agent as well as closing the row.
  const run = (action: InboxAction) => {
    if (decision.kind === "approval" && action === "approve") return approve.mutate(decision.approval);
    if (decision.kind === "approval" && action === "decline") return reject.mutate(decision.approval);
    if (decision.kind === "budget_incident" && action === "keep_paused") return resolveIncident.mutate({ incidentId: decision.incident.id, body: { action: "keep_paused" } });
    if (decision.kind === "budget_incident" && action === "raise_budget")
      return resolveIncident.mutate({ incidentId: decision.incident.id, body: { action: "raise_budget_and_resume", amountCents: decision.incident.suggestedAmountCents } });
    if (decision.kind === "promotion") return decidePromotion.mutate({ id: decision.promotion.id, kind: decision.promotion.kind, action: action === "publish" ? "publish" : "keep_hidden" });
  };

  // Where the decision lands: the task an answer unblocks, or the tasks an approval is holding up.
  const tasks = decision.kind === "approval" ? decision.tasks : decision.kind === "budget_incident" ? [] : decision.task ? [decision.task] : [];
  const answerAt = decision.kind === "question" ? decision.task : null;

  return (
    <li className="flex flex-col gap-3 border-b border-border/40 px-[21px] py-4 last:border-b-0">
      <p className="text-[13px] leading-[19px] text-foreground">{renderDecisionSentence(decision)}</p>

      {decision.kind === "approval" ? <ApprovalSubject approval={decision.approval} compact /> : null}
      {decision.kind === "budget_incident" ? (
        <p className="text-[12px] text-muted-foreground">{tb("amounts", { limit: formatMoney(decision.incident.amountLimitCents), observed: formatMoney(decision.incident.amountObservedCents) })}</p>
      ) : null}
      {decision.kind === "promotion" ? <p className="text-[13px] leading-[19px] text-foreground">{decision.promotion.title}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        {tasks.map((summary) => (
          <Link key={summary.id} href={`/c/${slug}/tasks/${summary.identifier}`} className="font-mono text-[12px] text-muted-foreground hover:underline">
            {summary.identifier}
          </Link>
        ))}
        <div className="flex-1" />
        {decision.actions.map((action, index) =>
          // The answer to a question lives on its card, on the task: a second form here would be a second answer surface.
          action === "answer" && answerAt ? (
            <Button key={action} variant="outline" size="sm" asChild>
              <Link href={`/c/${slug}/tasks/${answerAt.identifier}`}>{t(`action.${action}`)}</Link>
            </Button>
          ) : (
            <Button key={action} variant={index === 0 ? "default" : "outline"} size="sm" disabled={pending} onClick={() => run(action)}>
              {/* The budget card names the amount on its raise button; the inbox says the same words for the same request. */}
              {decision.kind === "budget_incident" && action === "raise_budget" ? tb("raiseTo", { amount: formatMoney(decision.incident.suggestedAmountCents) }) : t(`action.${action}`)}
            </Button>
          ),
        )}
      </div>
    </li>
  );
}

"use client";

import { displayedApprovalAttempt } from "@/lib/approval-act";

import { useLocale, useTranslations } from "next-intl";
import type { TaskInteraction } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { useAcceptInteraction, useRequestChange } from "@/lib/api/interactions";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useRules } from "@/lib/api/rules";
import type { RequestedDocument } from "@/lib/requested-documents";
import { DecisionBar } from "@/components/review/decision-bar";
import { DecidedBar, useAfterDecision } from "@/components/teams/use-after-decision";
import { KeptNotice } from "@/components/tasks/task-requests";

/**
 * What accepting a plan starts, in one or two sentences: the revision, the agents the team lead hires next, and
 * whether each hire comes back to the person. The first plan that the person decides on gives no revision.
 *
 * The agents are the list the lead gave the server with the plan. A hire waits for the person only when a rule of
 * theirs holds `hire_agent`; the server holds no hire on its own. Until the rules load, the sentence is the revision.
 */
function usePlanDetail(requested: RequestedDocument, companyId: string): string | null {
  const t = useTranslations("review.planDetail");
  const locale = useLocale();
  const subject = requested.subject?.kind === "plan" ? requested.subject : null;
  const rules = useRules(companyId, subject?.businessFunctionId ?? null, subject !== null);
  if (!subject) return null;
  const revision = subject.previousRevisionNumber === null ? null : t("revision", { n: subject.revisionNumber });
  if (!rules.data) return revision;
  const names = subject.hires.map((hire) => hire.name);
  const held = rules.data.items.some((rule) => rule.act === "hire_agent" && rule.status === "active" && rule.retiredAt === null);
  const hires = names.length > 0 ? t("hires", { roles: new Intl.ListFormat(locale, { type: "conjunction" }).format(names) }) : t("noHires");
  return [revision, hires, held ? t("eachHireAsks") : t("noRuleAsks")].filter(Boolean).join(" ");
}

/** The id of the bar's approve button. The task page's skip link moves the focus to it. */
export const DECISION_APPROVE_ID = "decision-approve";

/**
 * The one answer surface of a request to read a document, such as a plan. The person reads the document in the
 * documents panel, and this bar holds the foot of the window. The thread draws no form for this request.
 */
export function DocumentDecisionBar({
  requested,
  companyId,
  slug,
  businessFunctionId,
  reading,
  onRead,
  onDecided,
  gone = null,
  onDismiss,
}: {
  requested: RequestedDocument;
  companyId: string;
  slug: string;
  businessFunctionId: string | null;
  reading: boolean;
  onRead: () => void;
  /** The person approved the request or asked for a change. The page keeps the bar, which now says what they did. */
  onDecided: () => void;
  /** The request as it is now, when it stopped waiting while the bar showed it and the person did not answer it here. */
  gone?: TaskInteraction | null;
  /** The person dismissed the notice of a request that stopped waiting. */
  onDismiss?: () => void;
}) {
  const t = useTranslations("review");
  const ti = useTranslations("interactions");
  const errorMessage = useApiErrorMessage();
  const accept = useAcceptInteraction(companyId);
  const change = useRequestChange(companyId);
  const { decided, after } = useAfterDecision(companyId, slug, businessFunctionId);
  const said = (confirmation: string) => {
    onDecided();
    after(requested.request.id, confirmation);
  };
  const detail = usePlanDetail(requested, companyId);
  const { request } = requested;
  const shown = displayedApprovalAttempt(request);
  const isPlan = requested.subject?.kind === "plan";
  const failed = accept.error ?? change.error;
  if (decided) return <DecidedBar decided={decided} />;
  return (
    <DecisionBar
      title={request.title}
      detail={detail ?? undefined}
      approveLabel={isPlan ? t("acceptThePlan") : t("approve")}
      approveId={DECISION_APPROVE_ID}
      busy={accept.isPending || change.isPending}
      closed={gone ? <KeptNotice gone={gone} companyId={companyId} onDismiss={() => onDismiss?.()} /> : undefined}
      onApprove={() => accept.mutate({ interactionId: request.id, body: shown }, { onSuccess: () => said(t("approvedToast", { title: request.title })) })}
      onAskForAChange={(note) => change.mutate({ interactionId: request.id, body: { ...shown, note } }, { onSuccess: () => said(t("changeToast", { title: request.title })) })}
    >
      {/* The bar names its own failure, beside the buttons the person pressed. The toast can pass unseen. */}
      {failed && !accept.isPending && !change.isPending ? (
        <p role="alert" className="text-[12px] leading-[17px] text-danger-text">
          {errorMessage(failed)}
        </p>
      ) : null}
      {reading ? null : (
        <Button variant="link" size="sm" className="h-auto p-0" onClick={onRead}>
          {ti("readTheDocument")}
        </Button>
      )}
    </DecisionBar>
  );
}

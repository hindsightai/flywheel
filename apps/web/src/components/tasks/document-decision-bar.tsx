"use client";

import { useLocale, useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useAcceptInteraction, useRequestChange } from "@/lib/api/interactions";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useRules } from "@/lib/api/rules";
import { rolesInPlan } from "@/lib/plan-hires";
import type { RequestedDocument } from "@/lib/requested-documents";
import { useAgentLabel } from "@/components/actor-chip";
import { DecisionBar } from "@/components/review/decision-bar";
import { DecidedBar, useAfterDecision } from "@/components/teams/use-after-decision";

/**
 * What accepting a plan starts, in one or two sentences: the revision, the roles the team lead hires next, and
 * whether each hire comes back to the person.
 *
 * The roles come from "Agents to hire" in the plan, or "The team" in an older plan, less the lead who wrote it. A hire waits for the person only when a
 * rule of theirs holds `hire_agent`; the server holds no hire on its own. Null until the rules load.
 */
function usePlanDetail(requested: RequestedDocument, companyId: string): string | null {
  const t = useTranslations("review.planDetail");
  const locale = useLocale();
  const agentLabel = useAgentLabel(companyId);
  const subject = requested.subject?.kind === "plan" ? requested.subject : null;
  const rules = useRules(companyId, subject?.businessFunctionId ?? null, subject !== null);
  if (!subject) return null;
  const revision = t("revision", { n: subject.revisionNumber });
  if (!rules.data) return revision;
  const lead = requested.request.requestedByAgentId ? agentLabel({ id: requested.request.requestedByAgentId })?.toLowerCase() : undefined;
  const roles = rolesInPlan(subject.body).filter((role) => role.toLowerCase() !== lead);
  const held = rules.data.items.some((rule) => rule.act === "hire_agent" && rule.status === "active" && rule.retiredAt === null);
  const hires = roles.length > 0 ? t("hires", { roles: new Intl.ListFormat(locale, { type: "conjunction" }).format(roles) }) : t("hiresTheTeam");
  return `${revision} ${hires} ${held ? t("eachHireAsks") : t("noRuleAsks")}`;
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
}: {
  requested: RequestedDocument;
  companyId: string;
  slug: string;
  businessFunctionId: string | null;
  reading: boolean;
  onRead: () => void;
}) {
  const t = useTranslations("review");
  const ti = useTranslations("interactions");
  const errorMessage = useApiErrorMessage();
  const accept = useAcceptInteraction(companyId);
  const change = useRequestChange(companyId);
  const { decided, after } = useAfterDecision(companyId, slug, businessFunctionId);
  const detail = usePlanDetail(requested, companyId);
  const { request } = requested;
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
      onApprove={() => accept.mutate({ interactionId: request.id, body: {} }, { onSuccess: () => after(request.id, t("approvedToast", { title: request.title })) })}
      onAskForAChange={(note) => change.mutate({ interactionId: request.id, body: { note } }, { onSuccess: () => after(request.id, t("changeToast", { title: request.title })) })}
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

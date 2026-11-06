"use client";

import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useAcceptInteraction, useRequestChange } from "@/lib/api/interactions";
import type { RequestedDocument } from "@/lib/requested-documents";
import { DecisionBar } from "@/components/review/decision-bar";
import { useAfterDecision } from "@/components/teams/use-after-decision";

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
  const accept = useAcceptInteraction(companyId);
  const change = useRequestChange(companyId);
  const after = useAfterDecision(companyId, slug, businessFunctionId);
  const { request } = requested;
  return (
    <DecisionBar
      title={request.title}
      approveLabel={t("approve")}
      busy={accept.isPending || change.isPending}
      onApprove={() => accept.mutate({ interactionId: request.id, body: {} }, { onSuccess: () => after(request.id, t("approvedToast", { title: request.title })) })}
      onAskForAChange={(note) => change.mutate({ interactionId: request.id, body: { note } }, { onSuccess: () => after(request.id, t("changeToast", { title: request.title })) })}
    >
      {reading ? null : (
        <Button variant="link" size="sm" className="h-auto p-0" onClick={onRead}>
          {ti("readTheDocument")}
        </Button>
      )}
    </DecisionBar>
  );
}

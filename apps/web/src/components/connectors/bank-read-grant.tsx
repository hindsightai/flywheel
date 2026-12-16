"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { CustomMcpDraftResult, CustomMcpProbeResult, CustomMcpSaveResult, type AccessRequest } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { apiFetch } from "@/lib/api/client";
import { useApiErrorMessage } from "@/lib/api/errors";
import { useCan } from "@/lib/api/me";
import { useDeclineAccessRequest } from "@/lib/api/access-requests";

export function BankReadGrant({ companyId, request }: { companyId: string; request: AccessRequest }) {
  const t = useTranslations("connectors.customMcp");
  const cache = useQueryClient();
  const showError = useApiErrorMessage();
  const canBind = useCan(companyId, "secrets:write");
  const canConnect = useCan(companyId, "connections:configure");
  const decline = useDeclineAccessRequest(companyId);
  const [researchQuestion, setResearchQuestion] = useState("");
  const grant = useMutation({ mutationFn: async () => {
    const bank = request.target!.resourceId;
    const hint = request.bankSetup!;
    const base = `/companies/${companyId}/connectors/custom-mcp/drafts`;
    const { draftId } = await apiFetch(base, { method: "POST", schema: CustomMcpDraftResult, body: {
      url: hint.endpoint, bank: { id: bank, protocol: "rest" }, accessRequest: { requestId: request.id, expectedAttemptId: request.expectedAttemptId },
    } });
    const path = base + "/" + draftId;
    try {
      const check = await apiFetch(path + "/probe", { method: "POST", schema: CustomMcpProbeResult, body: {
        credential: { kind: "saved_bearer", key: hint.secretKey },
      } });
      if (check.status !== "discovered") throw new Error(t("grantCheckFailed"));
      await apiFetch(path + "/save", { method: "POST", schema: CustomMcpSaveResult, body: {
        name: bank, operations: ["recall"], confirmShared: true, requestingTeamId: request.teamId,
        ...(researchQuestion.trim() && { researchQuestion: researchQuestion.trim() }),
      } });
    } finally { await apiFetch(path, { method: "DELETE" }).catch(() => undefined); }
  }, onSuccess: () => cache.invalidateQueries({ queryKey: ["company", companyId] }) });
  const busy = grant.isPending || grant.isSuccess || decline.isPending;
  return <div className="grid gap-2">
    <label className="grid gap-1 text-sm">{t("grantQuestion")}<input className="rounded border bg-background p-2" maxLength={1500}
      value={researchQuestion} onChange={event => setResearchQuestion(event.target.value)} /></label>
    <div className="flex gap-2"><Button disabled={busy || !canConnect || !canBind} onClick={() => grant.mutate()}>{t("grantRead")}</Button>
      <Button variant="outline" disabled={busy} onClick={() => decline.mutate({ id: request.id, expectedAttemptId: request.expectedAttemptId })}>{t("grantDecline")}</Button></div>
    {(grant.error || decline.error) && <p role="alert">{grant.error instanceof Error && grant.error.message === t("grantCheckFailed") ?
      grant.error.message : showError(grant.error ?? decline.error)}</p>}
  </div>;
}
